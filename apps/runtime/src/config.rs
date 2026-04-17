//! Runtime configuration — loaded from `config.toml` next to the binary.
//!
//! Every path is interpreted relative to `Config::root`, which is:
//!   • the directory containing `config.toml`, if a config file is found; or
//!   • the project root detected during `cargo run` (for dev); or
//!   • the binary's own directory as a last resort.
//!
//! Defaults are chosen so the runtime can start with **no config file at all**
//! — the user only needs to drop a `llama-server` binary and a GGUF model in
//! the expected locations.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    #[serde(default)]
    pub server: ServerConfig,

    #[serde(default)]
    pub llm: LlmConfig,

    #[serde(default)]
    pub paths: PathsConfig,

    #[serde(skip, default = "default_root")]
    pub root: PathBuf,

    #[serde(skip, default = "default_source")]
    pub source: PathBuf,
}

fn default_root() -> PathBuf {
    PathBuf::from(".")
}
fn default_source() -> PathBuf {
    PathBuf::from("<defaults>")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    pub host: String,
    pub port: u16,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".into(),
            port: 51820,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmConfig {
    /// Optional — if `None`, `default_llm_binary()` picks the right path for
    /// the current OS/arch.
    #[serde(default)]
    pub binary: Option<String>,
    pub model: String,
    pub internal_port: u16,
    pub context_size: u32,
    pub threads: usize,
}

impl Default for LlmConfig {
    fn default() -> Self {
        Self {
            binary: None,
            model: "models/gemma-4-e4b-it-q4_k_m.gguf".into(),
            internal_port: 51821,
            context_size: 8192,
            threads: 0,
        }
    }
}

fn default_llm_binary() -> &'static str {
    if cfg!(target_os = "windows") {
        "bin/win-x64/llama-server.exe"
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "bin/mac-arm64/llama-server"
        } else {
            "bin/mac-x64/llama-server"
        }
    } else {
        "bin/linux-x64/llama-server"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PathsConfig {
    pub data_dir: String,
    pub web_dir: String,
}

impl Default for PathsConfig {
    fn default() -> Self {
        Self {
            data_dir: "data".into(),
            web_dir: "web".into(),
        }
    }
}

impl Config {
    pub fn load(exe_dir: &Path) -> Result<Self> {
        // 1. config.toml next to the binary wins.
        // 2. Otherwise, during `cargo run`, the project root has one.
        // 3. Otherwise fall back to defaults anchored at the detected root.
        let candidates = [
            exe_dir.join("config.toml"),
            std::env::current_dir()
                .ok()
                .map(|p| p.join("config.toml"))
                .unwrap_or_else(|| PathBuf::from("config.toml")),
        ];

        for candidate in &candidates {
            if candidate.exists() {
                let text = std::fs::read_to_string(candidate)
                    .with_context(|| format!("reading {}", candidate.display()))?;
                let mut cfg: Config = toml::from_str(&text)
                    .with_context(|| format!("parsing {}", candidate.display()))?;
                cfg.root = candidate
                    .parent()
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| exe_dir.to_path_buf());
                cfg.source = candidate.clone();
                return Ok(cfg);
            }
        }

        // No config file — use defaults anchored at the best-guess project root.
        let root = find_project_root(exe_dir).unwrap_or_else(|| exe_dir.to_path_buf());
        Ok(Config {
            server: ServerConfig::default(),
            llm: LlmConfig::default(),
            paths: PathsConfig::default(),
            root,
            source: PathBuf::from("<defaults>"),
        })
    }

    pub fn data_dir(&self) -> PathBuf {
        self.root.join(&self.paths.data_dir)
    }

    pub fn web_dir(&self) -> PathBuf {
        self.root.join(&self.paths.web_dir)
    }

    pub fn llm_binary(&self) -> PathBuf {
        let rel = self
            .llm
            .binary
            .as_deref()
            .unwrap_or_else(|| default_llm_binary());
        self.root.join(rel)
    }

    pub fn model_path(&self) -> PathBuf {
        self.root.join(&self.llm.model)
    }
}

/// When running via `cargo run`, the executable lives in `target/debug/` which
/// is not where `config.toml.example`, `web/`, etc. live. Walk up a few levels
/// looking for `config.toml.example` as a repo marker.
fn find_project_root(start: &Path) -> Option<PathBuf> {
    let mut current = start.to_path_buf();
    for _ in 0..6 {
        if current.join("config.toml.example").exists() {
            return Some(current);
        }
        if !current.pop() {
            break;
        }
    }
    None
}
