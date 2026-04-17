#!/usr/bin/env bash
#
# Package Local Office Kit into a distributable zip.
#
# The resulting zip contains everything a non-technical user needs:
#   1. The compiled runtime binary (LocalOfficeKit)
#   2. llama-server (pre-built for the target OS)
#   3. The built web frontend
#   4. A config file
#   5. A start script that downloads the model on first run and launches
#
# Usage:
#   scripts/package.sh              # auto-detect OS, build everything
#   scripts/package.sh --skip-build # use existing build artifacts
#
# Output: dist/LocalOfficeKit-<os-arch>.zip

set -euo pipefail
trap 'ec=$?; echo ""; echo "✗ packaging failed (exit $ec) at line ${LINENO}" >&2' ERR

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
  esac
done

# ── Detect target ───────────────────────────────────────────────────
uname_s=$(uname -s)
uname_m=$(uname -m)
case "${uname_s}-${uname_m}" in
  Darwin-arm64)  TARGET="mac-arm64" ;;
  Darwin-x86_64) TARGET="mac-x64" ;;
  Linux-x86_64)  TARGET="linux-x64" ;;
  *) echo "✗ unsupported: ${uname_s}-${uname_m}" >&2; exit 1 ;;
esac
echo "→ target: ${TARGET}"

# ── Build if needed ─────────────────────────────────────────────────
if [[ "$SKIP_BUILD" == "0" ]]; then
  echo "→ building frontend..."
  pnpm build

  echo "→ building runtime (release)..."
  export PATH="$HOME/.cargo/bin:$PATH"
  cargo build --release --manifest-path apps/runtime/Cargo.toml
fi

# ── Verify artifacts exist ──────────────────────────────────────────
RUNTIME_BIN="apps/runtime/target/release/LocalOfficeKit"
LLAMA_BIN="bin/${TARGET}/llama-server"

[[ -f "$RUNTIME_BIN" ]] || { echo "✗ runtime binary not found: $RUNTIME_BIN" >&2; exit 1; }
[[ -d "web" ]]           || { echo "✗ web/ not found — run pnpm build first" >&2; exit 1; }
[[ -f "$LLAMA_BIN" ]]    || { echo "✗ llama-server not found: $LLAMA_BIN — run scripts/fetch-llm-backend.sh first" >&2; exit 1; }

# ── Assemble staging directory ──────────────────────────────────────
STAGE="dist/staging/LocalOfficeKit"
rm -rf "$STAGE"
mkdir -p "$STAGE/bin/${TARGET}" "$STAGE/web" "$STAGE/models"

# Runtime binary
cp "$RUNTIME_BIN" "$STAGE/"
chmod +x "$STAGE/LocalOfficeKit"

# llama-server + supporting libs
cp -R "bin/${TARGET}/." "$STAGE/bin/${TARGET}/"
chmod +x "$STAGE/bin/${TARGET}/llama-server" 2>/dev/null || true

# Web frontend
cp -R web/. "$STAGE/web/"

# Config
cp config.toml.example "$STAGE/config.toml"

# Marker file for project root detection
cp config.toml.example "$STAGE/config.toml.example"

# ── Start scripts ───────────────────────────────────────────────────
cat > "$STAGE/start.sh" << 'STARTSH'
#!/usr/bin/env bash
#
# Start Local Office Kit.
# On first run, downloads the AI model (~5 GB) — this only happens once.
#
set -euo pipefail
cd "$(dirname "$0")"

MODEL="models/gemma-4-e4b-it-q4_k_m.gguf"
MODEL_URL="https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf"

if [[ ! -f "$MODEL" ]]; then
  echo ""
  echo "╔══════════════════════════════════════════════════════════╗"
  echo "║  First run — downloading AI model (~5 GB).              ║"
  echo "║  This only happens once. Please wait...                 ║"
  echo "╚══════════════════════════════════════════════════════════╝"
  echo ""
  mkdir -p models
  curl -fL --progress-bar -o "$MODEL" "$MODEL_URL"
  echo ""
  echo "✓ Model downloaded."
fi

echo "→ Starting Local Office Kit..."
echo "  Open http://127.0.0.1:51820 in your browser."
echo ""
./LocalOfficeKit
STARTSH
chmod +x "$STAGE/start.sh"

cat > "$STAGE/start.bat" << 'STARTBAT'
@echo off
cd /d "%~dp0"

set MODEL=models\gemma-4-e4b-it-q4_k_m.gguf
set MODEL_URL=https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf

if not exist "%MODEL%" (
  echo.
  echo ========================================================
  echo   First run - downloading AI model (~5 GB).
  echo   This only happens once. Please wait...
  echo ========================================================
  echo.
  if not exist models mkdir models
  curl -fL -o "%MODEL%" "%MODEL_URL%"
  echo.
  echo Model downloaded.
)

echo Starting Local Office Kit...
echo Open http://127.0.0.1:51820 in your browser.
echo.
LocalOfficeKit.exe
pause
STARTBAT

# ── Create zip ──────────────────────────────────────────────────────
mkdir -p dist
ZIP_NAME="LocalOfficeKit-${TARGET}.zip"
(cd dist/staging && zip -r "../${ZIP_NAME}" LocalOfficeKit/)
rm -rf dist/staging

ZIP_SIZE=$(du -h "dist/${ZIP_NAME}" | cut -f1)
echo ""
echo "╔══════════════════════════════════════════════════════════╗"
echo "  ✓ Package ready: dist/${ZIP_NAME} (${ZIP_SIZE})"
echo "╚══════════════════════════════════════════════════════════╝"
echo ""
echo "To use: unzip, run start.sh (Mac/Linux) or start.bat (Windows)."
echo "The AI model (~5 GB) downloads automatically on first launch."
