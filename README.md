# Local Office Kit

Privacy-first office tools powered by a local AI that runs entirely on your computer. No cloud, no accounts, no data leaves your machine.

## First tool: Gantt Chart

A ThinkCell-style Gantt chart editor with an AI assistant that speaks your language:

- **Chat + Canvas** -- describe what you need in natural language, the AI creates and modifies the chart
- **Full editing** -- drag bars, resize, reorder tasks, add milestones, vertical lines, groups
- **Export** -- PNG, editable PowerPoint (.pptx)
- **Bilingual** -- works in English and Spanish
- **100% local** -- runs Gemma 4 E4B on your machine via llama.cpp

## Quick Start (for users)

1. Download the latest zip from [Releases](../../releases)
2. Unzip anywhere on your computer
3. Run `start.sh` (Mac/Linux) or `start.bat` (Windows)
4. On first launch, the AI model (~5 GB) downloads automatically
5. Open `http://127.0.0.1:51820` in your browser

**Requirements:** 8 GB RAM, ~6 GB disk space. macOS (Apple Silicon or Intel), Linux, or Windows.

## Development Setup

```bash
# 1. Clone
git clone https://github.com/Acosta1991/local-office-kit.git
cd local-office-kit

# 2. Install dependencies
pnpm install

# 3. Download llama-server + AI model (~5 GB)
scripts/fetch-llm-backend.sh

# 4. Start the Rust runtime (serves frontend + proxies to LLM)
cargo run --manifest-path apps/runtime/Cargo.toml

# 5. In another terminal, start the frontend dev server (with hot reload)
pnpm dev
```

Open `http://127.0.0.1:51820` (runtime) or `http://localhost:5173` (Vite dev server).

## Project Structure

```
apps/
  runtime/          Rust + Axum server (single binary)
  shell/            React + Vite frontend shell
packages/
  llm-client/       OpenAI-compatible LLM client
  chat-canvas/      Shared chat-left + canvas-right layout
  file-bridge/      Save/load via /api/fs
tools/
  gantt/            Gantt chart tool (first tool)
scripts/
  fetch-llm-backend.sh   Download llama-server + model
  auto-qa.ts             Agent accuracy test suite
  package.sh             Build distributable zip
bin/                     llama-server binaries (per OS)
models/                  GGUF model files (gitignored)
```

## Choosing a Model

| Model | Size | RAM | Quality | Speed |
|-------|------|-----|---------|-------|
| **Gemma 4 E4B** (default) | ~5 GB | 8 GB | 98.8% accuracy | ~9s/turn |
| Qwen2.5-3B (lightweight) | ~1.9 GB | 4 GB | 95% accuracy | ~3s/turn |

Switch models:
```bash
# Download alternative
MODEL=qwen3b scripts/fetch-llm-backend.sh

# Update config.toml
[llm]
model = "models/qwen2.5-3b-instruct-q4_k_m.gguf"
```

## Packaging

```bash
scripts/package.sh
# Output: dist/LocalOfficeKit-mac-arm64.zip
```

## License

Apache 2.0
