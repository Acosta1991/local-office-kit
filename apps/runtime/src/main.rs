//! Local Office Kit runtime.
//!
//! A single binary that:
//!   • serves the built frontend from `web/`
//!   • proxies `/api/llm/*` to a loopback-only llama.cpp subprocess
//!   • exposes a sandboxed `/api/fs/*` for tools to save and load documents
//!
//! The binary is designed to be copied to an office laptop (including from a
//! USB stick) and run without admin rights. All paths in `config.toml` are
//! resolved relative to the binary's own folder so the whole thing is
//! self-contained.

use anyhow::Result;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::process::{Child, Command};
use tower_http::{cors::CorsLayer, services::ServeDir, trace::TraceLayer};
use tracing::{error, info, warn};

mod config;
use config::Config;

#[derive(Clone)]
struct AppState {
    config: Arc<Config>,
    http: reqwest::Client,
    llm_internal_url: String,
    data_dir: PathBuf,
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."));

    let config = Config::load(&exe_dir)?;
    info!("Loaded config from {}", config.source.display());
    info!("Runtime root: {}", config.root.display());

    // Make sure the data directory exists before any tool tries to save.
    if let Err(e) = std::fs::create_dir_all(config.data_dir()) {
        warn!("Could not create data dir {:?}: {}", config.data_dir(), e);
    }

    // Attempt to spawn the llama-server subprocess. Missing binary/model is
    // not fatal — the runtime keeps serving the frontend and /api/llm returns
    // 503 with a helpful hint.
    let mut llm_child = spawn_llm_backend(&config).await;

    let llm_internal_url = format!("http://127.0.0.1:{}", config.llm.internal_port);
    let data_dir = config.data_dir();
    let web_dir = config.web_dir();
    let bind_host = config.server.host.clone();
    let bind_port = config.server.port;

    let state = AppState {
        http: reqwest::Client::new(),
        llm_internal_url,
        data_dir,
        config: Arc::new(config),
    };

    // Serve the built frontend. If `web/` doesn't exist yet (e.g. first run
    // before `pnpm build`) the route still works — it just 404s on /.
    let serve_web = ServeDir::new(&web_dir).append_index_html_on_directories(true);
    if !web_dir.exists() {
        warn!(
            "web directory {} does not exist — run `pnpm build` first",
            web_dir.display()
        );
    }

    let api = Router::new()
        .route("/health", get(health))
        .route("/llm/v1/chat/completions", post(llm_proxy))
        .route("/fs/list", get(fs_list))
        .route("/fs/load", get(fs_load))
        .route("/fs/save", post(fs_save))
        .with_state(state);

    let app = Router::new()
        .nest("/api", api)
        .fallback_service(serve_web)
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());

    let addr: SocketAddr = format!("{bind_host}:{bind_port}").parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let url = format!("http://{addr}");
    info!("Local Office Kit runtime listening on {url}");
    info!("Open in browser: {url}");

    // Best-effort auto-open — failure is logged but not fatal.
    if let Err(e) = webbrowser::open(&url) {
        warn!("Failed to auto-open browser: {e}");
    }

    tokio::select! {
        res = axum::serve(listener, app) => {
            if let Err(e) = res {
                error!("Server error: {e}");
            }
        }
        _ = tokio::signal::ctrl_c() => {
            info!("Shutdown signal received");
        }
    }

    if let Some(mut child) = llm_child.take() {
        info!("Stopping llama-server...");
        let _ = child.kill().await;
    }

    info!("Goodbye.");
    Ok(())
}

async fn health() -> impl IntoResponse {
    Json(serde_json::json!({
        "status": "ok",
        "name": "local-office-kit-runtime",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

async fn llm_proxy(
    State(state): State<AppState>,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let target = format!("{}/v1/chat/completions", state.llm_internal_url);
    match state.http.post(&target).json(&body).send().await {
        Ok(resp) => {
            let status = resp.status();
            match resp.bytes().await {
                Ok(bytes) => {
                    let mut builder = Response::builder().status(status);
                    builder = builder.header("content-type", "application/json");
                    builder
                        .body(axum::body::Body::from(bytes))
                        .unwrap_or_else(|_| {
                            (StatusCode::INTERNAL_SERVER_ERROR, "response build failed")
                                .into_response()
                        })
                }
                Err(e) => (
                    StatusCode::BAD_GATEWAY,
                    Json(serde_json::json!({ "error": e.to_string() })),
                )
                    .into_response(),
            }
        }
        Err(e) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({
                "error": "LLM backend not reachable",
                "detail": e.to_string(),
                "hint": "Ensure llama-server is running or configure [llm] in config.toml",
            })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
struct FsListQuery {
    dir: Option<String>,
}

async fn fs_list(State(state): State<AppState>, Query(q): Query<FsListQuery>) -> Response {
    let base = state.data_dir.clone();
    let target = match q.dir {
        Some(d) => match safe_join(&base, &d) {
            Ok(p) => p,
            Err(e) => return bad_request(&e),
        },
        None => base,
    };

    if !target.exists() {
        return Json(serde_json::json!({ "files": [] })).into_response();
    }

    let mut files = Vec::new();
    let mut entries = match tokio::fs::read_dir(&target).await {
        Ok(e) => e,
        Err(e) => return internal_error(&e.to_string()),
    };
    loop {
        match entries.next_entry().await {
            Ok(Some(entry)) => {
                if let Ok(ft) = entry.file_type().await {
                    if ft.is_file() {
                        if let Ok(name) = entry.file_name().into_string() {
                            files.push(name);
                        }
                    }
                }
            }
            Ok(None) => break,
            Err(e) => return internal_error(&e.to_string()),
        }
    }

    Json(serde_json::json!({ "files": files })).into_response()
}

#[derive(Deserialize)]
struct FsLoadQuery {
    path: String,
}

async fn fs_load(State(state): State<AppState>, Query(q): Query<FsLoadQuery>) -> Response {
    let target = match safe_join(&state.data_dir, &q.path) {
        Ok(p) => p,
        Err(e) => return bad_request(&e),
    };
    match tokio::fs::read_to_string(&target).await {
        Ok(content) => {
            Json(serde_json::json!({ "path": q.path, "content": content })).into_response()
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "not found" })),
        )
            .into_response(),
        Err(e) => internal_error(&e.to_string()),
    }
}

#[derive(Deserialize)]
struct FsSaveBody {
    path: String,
    content: String,
}

async fn fs_save(State(state): State<AppState>, Json(body): Json<FsSaveBody>) -> Response {
    let target = match safe_join(&state.data_dir, &body.path) {
        Ok(p) => p,
        Err(e) => return bad_request(&e),
    };
    if let Some(parent) = target.parent() {
        if let Err(e) = tokio::fs::create_dir_all(parent).await {
            return internal_error(&e.to_string());
        }
    }
    match tokio::fs::write(&target, body.content.as_bytes()).await {
        Ok(()) => Json(serde_json::json!({ "ok": true, "path": body.path })).into_response(),
        Err(e) => internal_error(&e.to_string()),
    }
}

fn bad_request(msg: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}

fn internal_error(msg: &str) -> Response {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}

/// Safely join a user-provided relative path under `base`, rejecting any
/// component that would escape the sandbox (absolute paths, `..`, drive
/// prefixes, root dirs).
fn safe_join(base: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err("absolute paths are not allowed".into());
    }
    let mut result = base.to_path_buf();
    for component in rel_path.components() {
        use std::path::Component;
        match component {
            Component::Normal(c) => result.push(c),
            Component::CurDir => continue,
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("path traversal is not allowed".into());
            }
        }
    }
    Ok(result)
}

/// Try to spawn `llama-server` as a loopback-only subprocess. Returns `None`
/// (not an error) if the binary or model file is missing — the runtime keeps
/// running and the chat endpoint reports the situation to the user.
async fn spawn_llm_backend(config: &Config) -> Option<Child> {
    let binary = config.llm_binary();
    let model = config.model_path();

    if !binary.exists() {
        warn!(
            "LLM backend binary not found at {} — /api/llm will return 503",
            binary.display()
        );
        warn!("  Download llama.cpp's llama-server and drop it there.");
        return None;
    }
    if !model.exists() {
        warn!(
            "Model file not found at {} — /api/llm will return 503",
            model.display()
        );
        warn!("  Download a GGUF model (e.g. qwen2.5-3b-instruct-q4_k_m.gguf) and drop it there.");
        return None;
    }

    let threads = if config.llm.threads == 0 {
        std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
    } else {
        config.llm.threads
    };

    info!(
        "Starting llama-server (model {}, port {}, ctx {}, threads {})",
        model.display(),
        config.llm.internal_port,
        config.llm.context_size,
        threads
    );

    let mut cmd = Command::new(&binary);
    cmd.arg("-m")
        .arg(&model)
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(config.llm.internal_port.to_string())
        .arg("-c")
        .arg(config.llm.context_size.to_string())
        .arg("-t")
        .arg(threads.to_string())
        // --jinja activates the model's built-in chat template, which is
        // required for OpenAI-compatible function/tool calling on Qwen and
        // similar models. Without it the server uses a fallback template
        // that drops the `tools` array silently.
        .arg("--jinja")
        .kill_on_drop(true);

    match cmd.spawn() {
        Ok(child) => {
            info!("llama-server spawned (pid {:?})", child.id());
            // Small delay so early requests don't race the server startup.
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            Some(child)
        }
        Err(e) => {
            error!("Failed to spawn llama-server: {e}");
            None
        }
    }
}
