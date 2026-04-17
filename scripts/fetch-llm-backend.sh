#!/usr/bin/env bash
#
# Download llama.cpp's llama-server binary and a GGUF model into the paths
# the runtime expects:
#
#   bin/<os-arch>/llama-server
#   models/<model>.gguf
#
# Usage:
#   scripts/fetch-llm-backend.sh                  # auto-detect OS/arch, Qwen 3B
#   scripts/fetch-llm-backend.sh mac-arm64        # force a target
#   MODEL=gemma4 scripts/fetch-llm-backend.sh     # download Gemma 4 E4B instead
#
# Environment overrides:
#   MODEL=gemma4|qwen3b       # select model (default: qwen3b)
#   LLAMA_CPP_ASSET_URL=...   # skip auto-detection, use this release asset
#   MODEL_URL=...             # override the GGUF download URL
#   SKIP_MODEL=1              # only fetch the llama-server binary
#   SKIP_BINARY=1             # only fetch the model
#
# Designed for macOS and Linux. Windows users: run under Git Bash or WSL, or
# fetch the assets manually from the llama.cpp releases page and drop them
# under bin\win-x64\ and models\ .

set -euo pipefail

# Loud failure: never exit silently again.
trap 'ec=$?; echo "" >&2; echo "✗ script aborted (exit $ec) at line ${LINENO}: ${BASH_COMMAND}" >&2' ERR

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

detect_target() {
  local uname_s uname_m
  uname_s=$(uname -s)
  uname_m=$(uname -m)
  case "${uname_s}-${uname_m}" in
    Darwin-arm64)  echo "mac-arm64" ;;
    Darwin-x86_64) echo "mac-x64" ;;
    Linux-x86_64)  echo "linux-x64" ;;
    *)
      echo "unsupported host: ${uname_s}-${uname_m}" >&2
      echo "pass a target explicitly: $0 <mac-arm64|mac-x64|linux-x64>" >&2
      return 1
      ;;
  esac
}

TARGET="${1:-$(detect_target)}"
echo "→ target: ${TARGET}"

# -----------------------------------------------------------------------------
# 1. llama-server binary
# -----------------------------------------------------------------------------
LLAMA_DIR="bin/${TARGET}"
mkdir -p "${LLAMA_DIR}"

fetch_llama_server() {
  if [[ -x "${LLAMA_DIR}/llama-server" ]] || [[ -x "${LLAMA_DIR}/llama-server.exe" ]]; then
    echo "✓ llama-server already present in ${LLAMA_DIR}"
    return 0
  fi

  local asset_url="${LLAMA_CPP_ASSET_URL:-}"
  if [[ -z "${asset_url}" ]]; then
    echo "→ querying latest llama.cpp release..."
    local release_json
    release_json=$(curl -fSL -s https://api.github.com/repos/ggml-org/llama.cpp/releases/latest)

    local tag
    tag=$(printf '%s' "${release_json}" | grep -m1 '"tag_name"' \
      | sed -E 's/.*"tag_name"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/' || true)
    if [[ -z "${tag}" ]]; then
      echo "✗ could not parse tag_name from GitHub API response" >&2
      return 1
    fi
    echo "  latest tag: ${tag}"

    # Recent llama.cpp releases ship prebuilt binaries as .tar.gz archives.
    # For mac-arm64 there are two variants: the plain one and a -kleidiai
    # build optimized for Apple Silicon. We pick the plain one by default
    # (more portable); users can override via LLAMA_CPP_ASSET_URL.
    local pattern
    case "${TARGET}" in
      mac-arm64) pattern='llama-.*-bin-macos-arm64\.tar\.gz' ;;
      mac-x64)   pattern='llama-.*-bin-macos-x64\.tar\.gz' ;;
      linux-x64) pattern='llama-.*-bin-ubuntu-x64\.tar\.gz' ;;
      *) echo "no asset pattern for ${TARGET}" >&2; return 1 ;;
    esac

    # `|| true` so a failing pipeline (e.g. grep no-match) doesn't nuke the
    # whole script before we can print a helpful diagnostic.
    asset_url=$(printf '%s' "${release_json}" \
      | grep -Eo '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]+"' \
      | sed -E 's/.*"([^"]+)".*/\1/' \
      | grep -E "${pattern}" \
      | grep -v kleidiai \
      | head -n1 || true)

    if [[ -z "${asset_url}" ]]; then
      echo "✗ no release asset matched /${pattern}/ (excluding kleidiai) in ${tag}" >&2
      echo "  Browse https://github.com/ggml-org/llama.cpp/releases/tag/${tag} and set" >&2
      echo "  LLAMA_CPP_ASSET_URL to the correct .tar.gz or .zip URL." >&2
      return 1
    fi
  fi

  echo "→ downloading ${asset_url}"
  local tmp_archive
  tmp_archive=$(mktemp -t llama-cpp-XXXXXX)
  curl -fL --progress-bar -o "${tmp_archive}" "${asset_url}"

  local tmp_dir
  tmp_dir=$(mktemp -d -t llama-cpp-XXXXXX)

  case "${asset_url}" in
    *.tar.gz|*.tgz)
      tar -xzf "${tmp_archive}" -C "${tmp_dir}"
      ;;
    *.zip)
      unzip -q "${tmp_archive}" -d "${tmp_dir}"
      ;;
    *)
      echo "✗ unknown archive type: ${asset_url}" >&2
      rm -rf "${tmp_archive}" "${tmp_dir}"
      return 1
      ;;
  esac

  # The archives ship binaries under `build/bin/` (or similar). Find
  # llama-server and copy the entire containing directory so the accompanying
  # ggml libs come along.
  local bin_src
  bin_src=$(find "${tmp_dir}" -type f \( -name 'llama-server' -o -name 'llama-server.exe' \) -print -quit || true)
  if [[ -z "${bin_src}" ]]; then
    echo "✗ llama-server not found inside the archive" >&2
    echo "  extracted tree:" >&2
    find "${tmp_dir}" -maxdepth 3 -print >&2 || true
    rm -rf "${tmp_archive}" "${tmp_dir}"
    return 1
  fi
  local bin_src_dir
  bin_src_dir=$(dirname "${bin_src}")
  echo "  copying ${bin_src_dir}/* → ${LLAMA_DIR}/"
  cp -R "${bin_src_dir}/." "${LLAMA_DIR}/"
  chmod +x "${LLAMA_DIR}/llama-server" 2>/dev/null || true

  rm -rf "${tmp_archive}" "${tmp_dir}"
  echo "✓ llama-server installed in ${LLAMA_DIR}"
}

if [[ "${SKIP_BINARY:-0}" != "1" ]]; then
  fetch_llama_server
else
  echo "↷ SKIP_BINARY=1, skipping llama-server download"
fi

# -----------------------------------------------------------------------------
# 2. GGUF model download
# -----------------------------------------------------------------------------
#
# Supported models (set via MODEL env var):
#   gemma4   — Gemma-4-E4B-it Q4_K_M        (~5.0 GB)  [default]
#   qwen3b   — Qwen2.5-3B-Instruct Q4_K_M  (~1.9 GB)  [lightweight]
#
# Example:
#   MODEL=gemma4 scripts/fetch-llm-backend.sh
#
MODEL_DIR="models"
MODEL_CHOICE="${MODEL:-gemma4}"

case "${MODEL_CHOICE}" in
  qwen3b|qwen)
    MODEL_FILE="qwen2.5-3b-instruct-q4_k_m.gguf"
    MODEL_URL_DEFAULT="https://huggingface.co/bartowski/Qwen2.5-3B-Instruct-GGUF/resolve/main/Qwen2.5-3B-Instruct-Q4_K_M.gguf?download=true"
    MODEL_SIZE="~1.9 GB"
    ;;
  gemma4|gemma4-e4b|gemma)
    MODEL_FILE="gemma-4-e4b-it-q4_k_m.gguf"
    MODEL_URL_DEFAULT="https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf?download=true"
    MODEL_SIZE="~5.3 GB"
    ;;
  *)
    echo "✗ unknown MODEL=${MODEL_CHOICE}. Supported: qwen3b, gemma4" >&2
    exit 1
    ;;
esac
MODEL_URL="${MODEL_URL:-${MODEL_URL_DEFAULT}}"

mkdir -p "${MODEL_DIR}"

fetch_model() {
  if [[ -f "${MODEL_DIR}/${MODEL_FILE}" ]]; then
    echo "✓ model already present at ${MODEL_DIR}/${MODEL_FILE}"
    return 0
  fi
  echo "→ downloading ${MODEL_FILE} (${MODEL_SIZE})..."
  curl -fL --progress-bar -o "${MODEL_DIR}/${MODEL_FILE}" "${MODEL_URL}"
  echo "✓ model saved to ${MODEL_DIR}/${MODEL_FILE}"
}

if [[ "${SKIP_MODEL:-0}" != "1" ]]; then
  fetch_model
else
  echo "↷ SKIP_MODEL=1, skipping model download"
fi

echo ""
echo "Done. Model: ${MODEL_FILE}"
echo ""
echo "To use this model, update config.toml:"
echo "  [llm]"
echo "  model = \"models/${MODEL_FILE}\""
echo ""
echo "Then run:"
echo "  cargo run --manifest-path apps/runtime/Cargo.toml"
