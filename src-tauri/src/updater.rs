use crate::aggregator::StateAggregator;
use crate::config::{load_app_config, refresh_config_cache};
use crate::logging::{log_info, log_warn};
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::{Error, Update, UpdaterExt};

// Manual installation and the scheduled check may race at startup.
static INSTALLING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: String,
    pub date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub phase: String,
}

fn github_updater_token() -> Option<String> {
    if let Ok(token) = std::env::var("DEVA_LIGHT_UPDATER_TOKEN") {
        let token = token.trim().to_string();
        if !token.is_empty() {
            return Some(token);
        }
    }

    option_env!("DEVA_LIGHT_UPDATER_TOKEN")
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .map(str::to_string)
}

fn build_updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, String> {
    let mut builder = app
        .updater_builder()
        .timeout(Duration::from_secs(16))
        .configure_client(|client| client.connect_timeout(Duration::from_secs(8)));

    // Scope the override to this check and its download. Clearing it restores
    // system discovery without mutating the environment of child processes.
    if let Some(proxy) = load_app_config().proxy_url.filter(|v| !v.trim().is_empty()) {
        let url = tauri::Url::parse(proxy.trim())
            .ok()
            .filter(|url| matches!(url.scheme(), "http" | "https") && url.host().is_some())
            .ok_or("请在「关于 → 网络代理」填写有效的 HTTP 或 HTTPS 代理地址。")?;
        builder = builder.proxy(url);
    }

    if let Some(token) = github_updater_token() {
        builder = builder
            .header("Authorization", format!("Bearer {token}"))
            .map_err(|error| error.to_string())?;
        builder = builder
            .header("X-GitHub-Api-Version", "2022-11-28")
            .map_err(|error| error.to_string())?;
    }

    builder.build().map_err(|error| error.to_string())
}

fn update_error(error: Error) -> String {
    let message = match error {
        Error::Reqwest(ref e) if e.is_timeout() => {
            "连接 GitHub 超时，请检查网络或「关于」中的代理设置后重试。".to_string()
        }
        Error::Reqwest(_) | Error::Network(_) => {
            "访问 GitHub 更新服务失败，请检查网络或「关于」中的代理设置后重试。".to_string()
        }
        Error::ReleaseNotFound | Error::Serialization(_) => {
            "无法读取 GitHub 更新清单 latest.json，请稍后重试。".to_string()
        }
        Error::Minisign(_) | Error::SignatureUtf8(_) | Error::Base64(_) => {
            "更新签名校验失败，已停止安装。".to_string()
        }
        _ => error.to_string(),
    };
    log_warn("updater", &message);
    message
}

async fn latest(app: &AppHandle) -> Result<Option<Update>, String> {
    let updater = build_updater(app)?;
    let result = match updater.check().await {
        Err(Error::Reqwest(_) | Error::ReleaseNotFound) => {
            log_info("updater", "retrying GitHub manifest request");
            tokio::time::sleep(Duration::from_millis(650)).await;
            updater.check().await
        }
        other => other,
    };
    let mut update = result.map_err(update_error)?;
    if let Some(item) = &mut update {
        item.timeout = Some(Duration::from_secs(180));
    }
    Ok(update)
}

pub async fn check_for_update(app: &AppHandle) -> Result<Option<UpdateInfo>, String> {
    let current_version = app.package_info().version.to_string();

    Ok(latest(app).await?.map(|update| UpdateInfo {
        version: update.version,
        current_version,
        notes: update.body.unwrap_or_default(),
        date: update.date.map(|value| value.to_string()),
    }))
}

pub async fn download_and_install(app: &AppHandle) -> Result<(), String> {
    let _guard = INSTALLING.try_lock().map_err(|_| "已有更新正在安装")?;
    log_info("updater", "starting download and install");
    let Some(update) = latest(app).await? else {
        return Err("当前已是最新版本".to_string());
    };

    install_update(app, update, false).await
}

async fn install_update(app: &AppHandle, update: Update, silent: bool) -> Result<(), String> {
    log_info(
        "updater",
        format!(
            "downloading update {} (current {})",
            update.version,
            app.package_info().version
        ),
    );

    let app_handle = app.clone();
    let downloaded = Arc::new(AtomicU64::new(0));
    let counter = Arc::clone(&downloaded);

    let bytes = update
        .download(
            move |chunk_length, content_length| {
                let total =
                    counter.fetch_add(chunk_length as u64, Ordering::Relaxed) + chunk_length as u64;
                let _ = app_handle.emit(
                    "update-download-progress",
                    UpdateProgress {
                        downloaded: total,
                        total: content_length,
                        phase: "downloading".to_string(),
                    },
                );
            },
            || {},
        )
        .await
        .map_err(update_error)?;

    if silent && !can_auto_install(app) {
        log_info("updater", "installation deferred after download");
        let _ = app.emit(
            "update-download-progress",
            UpdateProgress {
                downloaded: 0,
                total: None,
                phase: "deferred".into(),
            },
        );
        return Ok(());
    }
    let _ = app.emit(
        "update-download-progress",
        UpdateProgress {
            downloaded: downloaded.load(Ordering::Relaxed),
            total: None,
            phase: "installing".into(),
        },
    );
    update.install(bytes).map_err(update_error)?;
    log_info("updater", "download/install finished, restarting app");
    app.restart();
}

fn can_auto_install(app: &AppHandle) -> bool {
    idle_for_install(
        load_app_config().auto_update_enabled,
        &app.state::<Arc<StateAggregator>>(),
    )
}

fn idle_for_install(enabled: bool, aggregator: &StateAggregator) -> bool {
    enabled && !aggregator.has_active_lights()
}

async fn try_silent_update(app: &AppHandle) -> Result<(), String> {
    if !can_auto_install(app) {
        return Ok(());
    }
    let Some(update) = latest(app).await? else {
        return Ok(());
    };
    let Ok(_guard) = INSTALLING.try_lock() else {
        return Ok(());
    };
    if !can_auto_install(app) {
        return Ok(());
    }
    let _ = app
        .notification()
        .builder()
        .title("Deva Light")
        .body(format!("正在下载 v{}…", update.version))
        .show();
    install_update(app, update, true).await
}

pub fn spawn_auto_update_service(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(6)).await;

        loop {
            refresh_config_cache();
            let mut delay = 30 * 60;
            if load_app_config().auto_update_enabled {
                if let Err(error) = try_silent_update(&handle).await {
                    log_warn("updater", format!("silent update failed: {error}"));
                    delay = 5 * 60;
                } else if !can_auto_install(&handle) {
                    delay = 60;
                }
            }
            tokio::time::sleep(Duration::from_secs(delay)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silent_install_waits_for_idle_and_respects_disable() {
        use crate::types::{Status, Tool};
        let aggregator = StateAggregator::new();
        assert!(!idle_for_install(false, &aggregator));
        assert!(idle_for_install(true, &aggregator));
        aggregator.add_session(
            "task".into(),
            Tool::Codex,
            std::path::Path::new("."),
            Status::Working,
        );
        assert!(!idle_for_install(true, &aggregator));
        aggregator.update_session_status("task", Status::Waiting);
        assert!(!idle_for_install(true, &aggregator));
        aggregator.remove_session("task");
        assert!(idle_for_install(true, &aggregator));
    }

    #[test]
    fn friendly_errors_distinguish_manifest_and_transport() {
        assert!(update_error(Error::ReleaseNotFound).contains("latest.json"));
        let message = update_error(Error::Network("connection failed".into()));
        assert!(message.contains("代理"));
        assert!(!message.contains("connection failed"));
    }
}
