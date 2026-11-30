use crate::{ai_chat, cats, config, credentials, shortcuts};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{self, Read},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, WebviewWindow};

const LIMIT: usize = 16 * 1024 * 1024;
const PENDING: &str = "config-import-pending.json";
const JOURNAL: &str = "config-import-journal.json";
const PREVIOUS: &str = "config-before-import.json";
const FILES: &[&str] = &[
    "settings.json",
    "shortcuts.json",
    "cats.json",
    "ai-chat.json",
    "mood.json",
];

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Backup {
    format: String,
    version: u32,
    app_version: String,
    exported_at: u64,
    settings: config::AppSettings,
    shortcuts: Option<shortcuts::Config>,
    cats: Option<Vec<cats::CatSkinConfig>>,
    ai: Option<ai_chat::Settings>,
    mood: Option<MoodPreferences>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct MoodPreferences {
    pranks_enabled: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct WebDav {
    url: String,
    username: String,
}

#[derive(Default)]
pub(crate) struct State {
    preview: Mutex<Option<Backup>>,
    busy: AtomicBool,
}

struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}
fn lock(state: &State) -> Result<Busy<'_>, String> {
    state
        .busy
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Relaxed)
        .map(|_| Busy(&state.busy))
        .map_err(|_| "配置操作正在进行，请稍候。".into())
}
fn authorize(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "menu" {
        Ok(())
    } else {
        Err("请在系统设置中操作配置备份。".into())
    }
}
fn read_limited(path: &Path, limit: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > limit {
        return Err("配置文件过大。".into());
    }
    Ok(bytes)
}
fn read_optional(dir: &Path, name: &str) -> Result<Option<Value>, String> {
    match fs::File::open(dir.join(name)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法读取 {name}：{e}")),
        Ok(_) => serde_json::from_slice(&read_limited(&dir.join(name), LIMIT)?)
            .map(Some)
            .map_err(|e| format!("{name} 格式无效：{e}")),
    }
}
fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::create_dir_all(path.parent().ok_or("配置目录不存在")?).map_err(|e| e.to_string())?;
    let temporary = path.with_extension(format!("{}.import.tmp", std::process::id()));
    let result = fs::write(&temporary, bytes).and_then(|_| fs::rename(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result.map_err(|e| format!("无法写入配置：{e}"))
}

fn validate(mut backup: Backup) -> Result<Backup, String> {
    if backup.format != "kurocat-config" || backup.version != 1 {
        return Err("不是受支持的 KuroCat 配置备份。".into());
    }
    let s = &mut backup.settings;
    if !s.scale.is_finite()
        || !(0.20..=1.50).contains(&s.scale)
        || s.mcp_port == 0
        || s.obs_port == 0
        || s.cat_breed.len() > 80
        || s.cat_breed != cats::sanitize_cat_id(&s.cat_breed)
        || s.keyboard_layout != config::normalize_keyboard_layout(&s.keyboard_layout)
        || s.keyboard_orientation != config::normalize_keyboard_orientation(&s.keyboard_orientation)
        || s.render_mode != config::normalize_render_mode(&s.render_mode)
        || s.collar_color != config::normalize_collar_color(&s.collar_color)
        || s.headphone_mode != config::normalize_headphone_mode(&s.headphone_mode)
        || s.tail_key_mode != config::normalize_tail_key_mode(&s.tail_key_mode)
        || s.tail_key_ids != config::normalize_tail_key_ids(&s.tail_key_ids)
    {
        return Err("外观或系统设置无效。".into());
    }
    backup.shortcuts = backup
        .shortcuts
        .map(shortcuts::Config::migrate)
        .transpose()?;
    if let Some(cats) = &backup.cats {
        let mut ids = HashSet::new();
        if cats.len() > 256 {
            return Err("自定义角色过多。".into());
        }
        for cat in cats {
            if cat.id.is_empty()
                || cat.id.len() > 80
                || cat.id != cats::sanitize_cat_id(&cat.id)
                || !ids.insert(&cat.id)
                || cat.name.len() > 240
                || cat.spots.len() > 256
                || cat.spots.iter().any(|s| {
                    ![s.x, s.y, s.rx, s.ry, s.rotation, s.opacity]
                        .iter()
                        .all(|n| n.is_finite())
                        || s.rx < 0.
                        || s.ry < 0.
                })
            {
                return Err("自定义角色数据无效。".into());
            }
        }
    }
    if let Some(ai) = &backup.ai {
        ai.validate()?;
    }
    // Coordinates and OS startup settings belong to this computer, not the backup.
    s.x = None;
    s.y = None;
    s.windows_display_id = None;
    s.autostart = false;
    Ok(backup)
}
fn decode(bytes: &[u8]) -> Result<Backup, String> {
    if bytes.len() > LIMIT {
        return Err("配置备份不能超过 16 MB。".into());
    }
    validate(serde_json::from_slice(bytes).map_err(|e| format!("配置备份格式无效：{e}"))?)
}
fn collect(dir: &Path, settings: config::AppSettings) -> Result<Backup, String> {
    let ai = read_optional(dir, "ai-chat.json")?
        .map(|v| {
            serde_json::from_value(v.get("settings").cloned().ok_or("AI 设置缺失")?)
                .map_err(|e| e.to_string())
        })
        .transpose()?;
    let mood = read_optional(dir, "mood.json")?.map(|v| {
        let enabled = v
            .get("pranks_enabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        MoodPreferences {
            pranks_enabled: enabled,
        }
    });
    let backup = Backup {
        format: "kurocat-config".into(),
        version: 1,
        app_version: env!("CARGO_PKG_VERSION").into(),
        exported_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        settings,
        shortcuts: Some(
            serde_json::from_value(
                read_optional(dir, "shortcuts.json")?.unwrap_or(json!({"version":1,"items":[]})),
            )
            .map_err(|e| e.to_string())?,
        ),
        cats: Some(
            serde_json::from_value(read_optional(dir, "cats.json")?.unwrap_or(json!([])))
                .map_err(|e| e.to_string())?,
        ),
        ai: Some(ai.unwrap_or_default()),
        mood: Some(mood.unwrap_or(MoodPreferences {
            pranks_enabled: false,
        })),
    };
    let backup = validate(backup)?;
    if serde_json::to_vec(&backup)
        .map_err(|e| e.to_string())?
        .len()
        > LIMIT
    {
        return Err("配置备份不能超过 16 MB。".into());
    }
    Ok(backup)
}

fn updates(dir: &Path, backup: Backup) -> Result<BTreeMap<String, Vec<u8>>, String> {
    let local: config::AppSettings = read_optional(dir, "settings.json")?
        .map(serde_json::from_value)
        .transpose()
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    let mut settings = backup.settings;
    settings.x = local.x;
    settings.y = local.y;
    settings.windows_display_id = local.windows_display_id;
    settings.autostart = local.autostart;
    settings.mcp_port = local.mcp_port;
    settings.obs_port = local.obs_port;
    let mut files = BTreeMap::new();
    files.insert("settings.json".into(), json!(settings));
    if let Some(shortcuts) = backup.shortcuts {
        files.insert("shortcuts.json".into(), json!(shortcuts));
    }
    if let Some(cats) = backup.cats {
        files.insert("cats.json".into(), json!(cats));
    }
    if let Some(ai) = backup.ai {
        let mut local = read_optional(dir, "ai-chat.json")?.unwrap_or(json!({}));
        local
            .as_object_mut()
            .ok_or("本机 AI 配置无效，请先修复 ai-chat.json")?
            .insert("settings".into(), json!(ai));
        files.insert("ai-chat.json".into(), local);
    }
    if let Some(mood) = backup.mood {
        let mut local = read_optional(dir, "mood.json")?.unwrap_or(json!({}));
        local
            .as_object_mut()
            .ok_or("本机心情配置无效，请先修复 mood.json")?
            .insert("pranks_enabled".into(), json!(mood.pranks_enabled));
        files.insert("mood.json".into(), local);
    }
    files
        .into_iter()
        .map(|(name, v)| {
            Ok((
                name,
                serde_json::to_vec_pretty(&v).map_err(|e| e.to_string())?,
            ))
        })
        .collect()
}

type Originals = BTreeMap<String, Option<Vec<u8>>>;
fn rollback(dir: &Path, originals: &Originals) -> Result<(), String> {
    if originals.len() > FILES.len() || originals.keys().any(|n| !FILES.contains(&n.as_str())) {
        return Err("恢复日志无效，原配置备份已保留。".into());
    }
    for (name, data) in originals {
        if let Some(data) = data {
            atomic_write(&dir.join(name), data)?;
        } else if let Err(e) = fs::remove_file(dir.join(name)) {
            if e.kind() != io::ErrorKind::NotFound {
                return Err(e.to_string());
            }
        }
    }
    Ok(())
}
fn remove_if_exists(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
pub(crate) fn apply_pending(dir: &Path) -> Result<(), String> {
    if dir.join(JOURNAL).exists() {
        let originals: Originals =
            serde_json::from_slice(&read_limited(&dir.join(JOURNAL), LIMIT * 8)?)
                .map_err(|e| e.to_string())?;
        rollback(dir, &originals)?;
        remove_if_exists(&dir.join(PENDING))?;
        remove_if_exists(&dir.join(JOURNAL))?;
        return Err("上次配置恢复未完成，已还原旧配置。请重新启动 KuroCat。".into());
    }
    if !dir.join(PENDING).exists() {
        return Ok(());
    }
    let result = (|| {
        let backup = decode(&read_limited(&dir.join(PENDING), LIMIT)?)?;
        let files = updates(dir, backup)?;
        let originals: Originals = files
            .keys()
            .map(|name| {
                let path = dir.join(name);
                let data = match fs::read(&path) {
                    Ok(bytes) => Some(bytes),
                    Err(e) if e.kind() == io::ErrorKind::NotFound => None,
                    Err(e) => return Err(e.to_string()),
                };
                Ok((name.clone(), data))
            })
            .collect::<Result<_, String>>()?;
        let bytes = serde_json::to_vec(&originals).map_err(|e| e.to_string())?;
        if bytes.len() > LIMIT * 8 {
            return Err("本机配置过大，无法安全备份。".into());
        }
        atomic_write(&dir.join(PREVIOUS), &bytes)?;
        atomic_write(&dir.join(JOURNAL), &bytes)?;
        for (name, bytes) in files {
            if let Err(error) = atomic_write(&dir.join(name), &bytes) {
                rollback(dir, &originals).map_err(|e| {
                    format!("{error}；自动还原失败：{e}。请保留配置目录并重试启动。")
                })?;
                remove_if_exists(&dir.join(JOURNAL))?;
                return Err(format!("恢复失败，已还原旧配置：{error}"));
            }
        }
        remove_if_exists(&dir.join(PENDING))?;
        remove_if_exists(&dir.join(JOURNAL))?;
        Ok(())
    })();
    if !dir.join(JOURNAL).exists() {
        remove_if_exists(&dir.join(PENDING))?;
    }
    result
}

fn preview(state: &State, backup: Backup) -> Value {
    let mut sections = vec!["外观与系统设置"];
    if backup.shortcuts.is_some() {
        sections.push("快捷场景与快捷键");
    }
    if backup.cats.is_some() {
        sections.push("自定义角色");
    }
    if backup.ai.is_some() {
        sections.push("AI 连接设置");
    }
    if backup.mood.is_some() {
        sections.push("心情偏好");
    }
    let summary = json!({"exportedAt": backup.exported_at, "appVersion": backup.app_version, "sections": sections});
    *state.preview.lock().unwrap() = Some(backup);
    summary
}
async fn pick(
    window: &WebviewWindow,
    app: &AppHandle,
    save: bool,
) -> Result<Option<String>, String> {
    let state = app.state::<shortcuts::State>();
    if state.dialog.swap(true, Ordering::SeqCst) {
        return Err("文件选择器已打开。".into());
    }
    let owner = window
        .hwnd()
        .map(|h| h.0 as isize)
        .map_err(|e| e.to_string());
    let result = match owner {
        Ok(owner) => tauri::async_runtime::spawn_blocking(move || {
            shortcuts::native::config_file(owner, save)
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r),
        Err(e) => Err(e),
    };
    state.dialog.store(false, Ordering::SeqCst);
    let _ = window.set_focus();
    result
}
#[tauri::command]
pub(crate) async fn export_config(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Option<String>, String> {
    authorize(&window)?;
    let state = app.state::<State>();
    let _busy = lock(&state)?;
    let Some(path) = pick(&window, &app, true).await? else {
        return Ok(None);
    };
    if let (Ok(parent), Ok(config_dir)) = (
        fs::canonicalize(Path::new(&path).parent().ok_or("导出目录无效")?),
        fs::canonicalize(config::app_data_dir()),
    ) {
        if parent.starts_with(config_dir) {
            return Err("请导出到桌面或其他目录，避免覆盖应用内部配置。".into());
        }
    }
    let backup = collect(
        &config::app_data_dir(),
        app.state::<crate::AppState>()
            .settings
            .lock()
            .unwrap()
            .clone(),
    )?;
    atomic_write(
        Path::new(&path),
        &serde_json::to_vec_pretty(&backup).map_err(|e| e.to_string())?,
    )?;
    Ok(Some(path))
}
#[tauri::command]
pub(crate) async fn preview_config_file(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Option<Value>, String> {
    authorize(&window)?;
    let state = app.state::<State>();
    let _busy = lock(&state)?;
    *state.preview.lock().unwrap() = None;
    let Some(path) = pick(&window, &app, false).await? else {
        return Ok(None);
    };
    Ok(Some(preview(
        &state,
        decode(&read_limited(Path::new(&path), LIMIT)?)?,
    )))
}
#[tauri::command]
pub(crate) fn restore_config(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    authorize(&window)?;
    let state = app.state::<State>();
    let _busy = lock(&state)?;
    let mut pending = state.preview.lock().unwrap();
    let backup = pending.as_ref().ok_or("请先选择或下载配置备份。")?;
    updates(&config::app_data_dir(), backup.clone())?;
    atomic_write(
        &config::app_data_dir().join(PENDING),
        &serde_json::to_vec(backup).map_err(|e| e.to_string())?,
    )?;
    let start = std::env::current_exe().and_then(|exe| {
        std::process::Command::new(exe)
            .args([
                "--wait-pid",
                &std::process::id().to_string(),
                "--restore-config",
            ])
            .creation_flags(0x08000000)
            .spawn()
    });
    if let Err(e) = start {
        remove_if_exists(&config::app_data_dir().join(PENDING))?;
        return Err(format!("无法重启应用：{e}"));
    }
    *pending = None;
    app.exit(0);
    Ok(())
}

fn valid_webdav(mut settings: WebDav) -> Result<WebDav, String> {
    let mut url = tauri::Url::parse(settings.url.trim())
        .map_err(|_| "请输入 WebDAV 配置文件的完整 HTTPS 地址。")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.host_str().is_none()
        || !(url.scheme() == "https" || url.scheme() == "http" && local)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.query().is_some()
        || settings.url.len() > 1600
        || settings.username.len() > 256
        || settings.username.chars().any(char::is_control)
        || settings.username.contains(':')
    {
        return Err("请使用不含账号、查询参数的 HTTPS WebDAV 地址；本机服务可使用 HTTP。".into());
    }
    if !url.path().to_ascii_lowercase().ends_with(".json") {
        let path = format!("{}/", url.path().trim_end_matches('/'));
        url.set_path(&path);
        let filename = if path.trim_end_matches('/').ends_with("/kurocat") {
            "kurocat-config.json"
        } else {
            "kurocat/kurocat-config.json"
        };
        url = url.join(filename).map_err(|e| e.to_string())?;
    }
    settings.url = url.to_string();
    Ok(settings)
}
fn webdav_target(settings: &WebDav) -> String {
    format!("KuroCat WebDAV: {} | {}", settings.url, settings.username)
}
fn load_webdav() -> Result<WebDav, String> {
    match read_optional(&config::app_data_dir(), "webdav.json")? {
        Some(v) => serde_json::from_value(v).map_err(|e| e.to_string()),
        None => Ok(WebDav::default()),
    }
}
#[tauri::command]
pub(crate) fn get_webdav(window: WebviewWindow) -> Result<Value, String> {
    authorize(&window)?;
    let settings = load_webdav()?;
    Ok(
        json!({"hasPassword": credentials::read(&webdav_target(&settings)).is_some(), "settings": settings}),
    )
}
#[tauri::command]
pub(crate) fn save_webdav(
    window: WebviewWindow,
    app: AppHandle,
    settings: WebDav,
    password: Option<String>,
) -> Result<(), String> {
    authorize(&window)?;
    let state = app.state::<State>();
    let _busy = lock(&state)?;
    let settings = valid_webdav(settings)?;
    let target = webdav_target(&settings);
    let previous = credentials::read(&target);
    if let Some(password) = &password {
        credentials::write(&target, password)?;
    }
    if let Err(e) = atomic_write(
        &config::app_data_dir().join("webdav.json"),
        &serde_json::to_vec(&settings).map_err(|e| e.to_string())?,
    ) {
        if password.is_some() {
            credentials::write(&target, previous.as_deref().unwrap_or(""))?;
        }
        return Err(e);
    }
    Ok(())
}
fn request(
    method: &str,
    settings: &WebDav,
    password: &str,
    url: &str,
    body: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let mut response = Vec::new();
    crate::updater::winhttp_client::webdav_stream(
        method,
        url,
        &settings.username,
        password,
        body,
        |chunk| {
            if response.len() + chunk.len() > LIMIT {
                return Err("WebDAV 响应超过 16 MB。".into());
            }
            response.extend_from_slice(chunk);
            Ok(())
        },
    )?;
    Ok(response)
}

fn diagnostic(error: String) -> String {
    let reason = if error.contains("HTTP 401") {
        "认证失败，请检查账号和应用密码"
    } else if error.contains("HTTP 403") {
        "服务器拒绝访问，请检查目录读写权限"
    } else if error.contains("HTTP 404") {
        "地址或文件不存在，请检查 WebDAV 服务地址"
    } else if error.contains("HTTP 405") {
        "服务器不支持此 WebDAV 操作，请检查是否填成了网页地址"
    } else if error.contains("HTTP 409") {
        "远端目录尚未就绪，请检查目录权限"
    } else if error.contains("HTTP 507") {
        "远端存储空间不足"
    } else if error.contains("HTTP 301")
        || error.contains("HTTP 302")
        || error.contains("HTTP 307")
        || error.contains("HTTP 308")
    {
        "服务器要求跳转，请填写最终 WebDAV 地址"
    } else if error.contains("12002") {
        "连接超时，请检查服务器或代理"
    } else if error.contains("12007") {
        "无法解析服务器域名"
    } else if error.contains("12029") {
        "无法连接服务器，请检查地址、端口或代理"
    } else if error.contains("12175") {
        "HTTPS 证书验证失败，请检查服务器证书"
    } else {
        "请求失败"
    };
    format!("WebDAV {reason}（{error}）")
}

fn ensure_directory(settings: &WebDav, password: &str) -> Result<(), String> {
    let mut directory = tauri::Url::parse(&settings.url)
        .map_err(|e| e.to_string())?
        .join(".")
        .map_err(|e| e.to_string())?;
    let mut missing = Vec::new();
    loop {
        match request("PROPFIND", settings, password, directory.as_str(), None) {
            Ok(_) => break,
            Err(error) if error.contains("HTTP 404") || error.contains("HTTP 409") => {
                if directory.path() == "/" || missing.len() >= 32 {
                    return Err("找不到可用的 WebDAV 根目录，请检查服务地址。".into());
                }
                missing.push(directory.clone());
                directory = directory.join("..").map_err(|e| e.to_string())?;
            }
            Err(error) => return Err(diagnostic(error)),
        }
    }
    for directory in missing.into_iter().rev() {
        match request("MKCOL", settings, password, directory.as_str(), None) {
            Ok(_) => {}
            Err(error) if error.contains("HTTP 405") => {
                request("PROPFIND", settings, password, directory.as_str(), None)
                    .map_err(diagnostic)?;
            }
            Err(error) => return Err(diagnostic(error)),
        }
    }
    Ok(())
}

fn check_connection(settings: &WebDav, password: &str) -> Result<String, String> {
    ensure_directory(settings, password)?;
    let name = format!(
        ".kurocat-test-{}-{}.json",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    let url = tauri::Url::parse(&settings.url)
        .map_err(|e| e.to_string())?
        .join(&name)
        .map_err(|e| e.to_string())?;
    let body = br#"{"kurocat":"connection-test"}"#;
    if let Err(error) = request("PUT", settings, password, url.as_str(), Some(body)) {
        let _ = request("DELETE", settings, password, url.as_str(), None);
        return Err(diagnostic(error));
    }
    let result = request("GET", settings, password, url.as_str(), None)
        .map_err(diagnostic)
        .and_then(|received| {
            if received == body {
                Ok(())
            } else {
                Err("服务器返回的内容与测试文件不一致，请检查 WebDAV 地址。".into())
            }
        });
    let cleanup = request("DELETE", settings, password, url.as_str(), None);
    let cleanup = match cleanup {
        Err(error) if error.contains("HTTP 404") => Ok(vec![]),
        other => other,
    };
    if let Err(error) = result {
        return Err(if cleanup.is_err() {
            format!("{error}；测试文件清理未成功：{name}")
        } else {
            error
        });
    }
    cleanup.map_err(|error| {
        format!(
            "读写已通过，但测试文件 {name} 清理失败：{}",
            diagnostic(error)
        )
    })?;
    Ok("连接正常，认证、目录、上传、下载和测试文件清理均已通过。".into())
}

#[tauri::command]
pub(crate) async fn test_webdav(window: WebviewWindow, app: AppHandle) -> Result<Value, String> {
    authorize(&window)?;
    let state = app.state::<State>();
    let _busy = lock(&state)?;
    let settings = valid_webdav(load_webdav()?)?;
    let password = credentials::read(&webdav_target(&settings)).unwrap_or_default();
    let destination = settings.url.clone();
    let message =
        tauri::async_runtime::spawn_blocking(move || check_connection(&settings, &password))
            .await
            .map_err(|e| e.to_string())??;
    Ok(json!({"message":message,"url":destination}))
}

fn transfer(method: &str, settings: &WebDav, body: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let password = credentials::read(&webdav_target(settings)).unwrap_or_default();
    if method == "PUT" {
        ensure_directory(settings, &password)?;
    }
    request(method, settings, &password, &settings.url, body).map_err(diagnostic)
}
#[tauri::command]
pub(crate) async fn webdav_upload(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    authorize(&window)?;
    let state = app.state::<State>();
    let _busy = lock(&state)?;
    let settings = valid_webdav(load_webdav()?)?;
    let backup = collect(
        &config::app_data_dir(),
        app.state::<crate::AppState>()
            .settings
            .lock()
            .unwrap()
            .clone(),
    )?;
    let body = serde_json::to_vec_pretty(&backup).map_err(|e| e.to_string())?;
    if body.len() > LIMIT {
        return Err("配置备份不能超过 16 MB。".into());
    }
    tauri::async_runtime::spawn_blocking(move || transfer("PUT", &settings, Some(&body)))
        .await
        .map_err(|e| e.to_string())??;
    Ok(())
}
#[tauri::command]
pub(crate) async fn webdav_download(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Value, String> {
    authorize(&window)?;
    let state = app.state::<State>();
    let _busy = lock(&state)?;
    *state.preview.lock().unwrap() = None;
    let settings = valid_webdav(load_webdav()?)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || transfer("GET", &settings, None))
        .await
        .map_err(|e| e.to_string())??;
    Ok(preview(&state, decode(&bytes)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Temp(std::path::PathBuf);
    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "kurocat-backup-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn write(&self, name: &str, data: Value) {
            fs::write(self.0.join(name), serde_json::to_vec(&data).unwrap()).unwrap();
        }
        fn read(&self, name: &str) -> Value {
            serde_json::from_slice(&fs::read(self.0.join(name)).unwrap()).unwrap()
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn round_trip_excludes_secrets_and_preserves_local_state() {
        let source = Temp::new();
        source.write("ai-chat.json", json!({"settings": {"endpoint":"https://example.com/v1/chat/completions","model":"test","proactive":true,"apiKey":"SECRET"}, "history":[{"role":"user","content":"PRIVATE"}]}));
        source.write(
            "mood.json",
            json!({"score":1,"quiet_until":123,"pranks_enabled":true}),
        );
        source.write(
            "webdav.json",
            json!({"url":"PRIVATE-DAV","password":"PRIVATE-PASSWORD"}),
        );
        source.write(
            "shortcuts.json",
            json!({"version":1,"items":[{"id":"item","name":"项目","path":"D:\\project"}]}),
        );
        let settings = config::AppSettings {
            x: Some(999),
            y: Some(888),
            autostart: true,
            scale: 0.8,
            ..Default::default()
        };
        let backup = collect(&source.0, settings).unwrap();
        let bytes = serde_json::to_vec(&backup).unwrap();
        let text = String::from_utf8(bytes.clone()).unwrap();
        for secret in ["SECRET", "PRIVATE", "apiKey", "quiet_until"] {
            assert!(!text.contains(secret));
        }
        assert!(backup.settings.x.is_none());
        let target = Temp::new();
        let local = config::AppSettings {
            x: Some(12),
            y: Some(34),
            autostart: true,
            mcp_port: 30000,
            ..Default::default()
        };
        target.write("settings.json", json!(local));
        target.write(
            "ai-chat.json",
            json!({"settings":{},"history":[{"role":"user","content":"keep me"}]}),
        );
        target.write(
            "mood.json",
            json!({"score":82,"quiet_until":567,"pranks_enabled":false}),
        );
        fs::write(target.0.join(PENDING), &bytes).unwrap();
        apply_pending(&target.0).unwrap();
        let restored = target.read("settings.json");
        assert_eq!(restored["scale"], 0.8);
        assert_eq!(restored["x"], 12);
        assert_eq!(restored["autostart"], true);
        assert_eq!(restored["mcpPort"], 30000);
        assert_eq!(
            target.read("ai-chat.json")["history"][0]["content"],
            "keep me"
        );
        assert_eq!(target.read("ai-chat.json")["settings"]["model"], "test");
        assert_eq!(target.read("mood.json")["score"], 82);
        assert_eq!(target.read("mood.json")["quiet_until"], 567);
        assert_eq!(target.read("mood.json")["pranks_enabled"], true);
        assert_eq!(
            target.read("shortcuts.json")["scenes"][0]["items"][0]["path"],
            "D:\\project"
        );
        assert!(!target.0.join(PENDING).exists());
        assert!(!target.0.join(JOURNAL).exists());
        assert!(target.0.join(PREVIOUS).exists());
        apply_pending(&target.0).unwrap();
    }

    #[test]
    fn invalid_backups_never_modify_local_settings() {
        let dir = Temp::new();
        dir.write("settings.json", json!(config::AppSettings::default()));
        let backup = json!(collect(&dir.0, config::AppSettings::default()).unwrap());
        for invalid in [
            json!({"format":"other","version":1}),
            {
                let mut v = backup.clone();
                v["version"] = json!(99);
                v
            },
            {
                let mut v = backup.clone();
                v["settings"]["scale"] = json!(500);
                v
            },
            {
                let mut v = backup.clone();
                v["shortcuts"] = json!({"version":2,"scenes":[],"active_scene":"no"});
                v
            },
            {
                let mut v = backup.clone();
                v["../../other-file"] = json!("malicious");
                v
            },
            {
                let mut v = backup.clone();
                v["ai"] = json!({"endpoint":"http://evil.example/chat/completions","model":"test"});
                v
            },
        ] {
            dir.write(PENDING, invalid);
            let before = fs::read(dir.0.join("settings.json")).unwrap();
            assert!(apply_pending(&dir.0).is_err());
            assert_eq!(fs::read(dir.0.join("settings.json")).unwrap(), before);
            assert!(!dir.0.join(JOURNAL).exists());
        }
        assert!(decode(&vec![b' '; LIMIT + 1]).is_err());
    }

    #[test]
    fn exporting_defaults_restores_empty_sections_instead_of_leaving_old_items() {
        let source = Temp::new();
        let backup = collect(&source.0, config::AppSettings::default()).unwrap();
        assert!(backup.shortcuts.is_some());
        assert!(backup.cats.as_ref().unwrap().is_empty());
        assert!(backup.ai.is_some());
        assert!(!backup.mood.as_ref().unwrap().pranks_enabled);
        let target = Temp::new();
        target.write("cats.json", json!([{"old":"cat"}]));
        target.write(
            "ai-chat.json",
            json!({"settings":{"model":"old"},"history":[]}),
        );
        target.write(PENDING, json!(backup));
        apply_pending(&target.0).unwrap();
        assert_eq!(target.read("cats.json"), json!([]));
        assert_eq!(target.read("ai-chat.json")["settings"]["model"], "");
    }

    #[test]
    fn interrupted_restore_rolls_back_before_loading_settings() {
        let dir = Temp::new();
        let original = serde_json::to_vec(&config::AppSettings::default()).unwrap();
        let originals: Originals = BTreeMap::from([
            ("settings.json".into(), Some(original.clone())),
            ("cats.json".into(), None),
        ]);
        dir.write(JOURNAL, json!(originals));
        dir.write(PENDING, json!({"unused":true}));
        dir.write("settings.json", json!({"partial":"write"}));
        dir.write("cats.json", json!([]));
        assert!(apply_pending(&dir.0).unwrap_err().contains("已还原"));
        assert_eq!(fs::read(dir.0.join("settings.json")).unwrap(), original);
        assert!(!dir.0.join("cats.json").exists());
        assert!(!dir.0.join(PENDING).exists());
        assert!(!dir.0.join(JOURNAL).exists());
        let bad: Originals = BTreeMap::from([("../escape".into(), Some(vec![]))]);
        assert!(rollback(&dir.0, &bad).is_err());
    }

    #[test]
    fn webdav_addresses_require_https_file_urls() {
        for url in [
            "https://dav.example.com/a/config.json",
            "http://127.0.0.1:1234/config.json",
        ] {
            assert!(valid_webdav(WebDav {
                url: url.into(),
                username: "user".into()
            })
            .is_ok());
        }
        for url in [
            "http://dav.example.com/a.json",
            "file:///tmp/x",
            "https://user:secret@dav.example.com/a.json",
            "https://dav.example.com/a.json?secret=x",
            "https://dav.example.com/a.json#x",
        ] {
            assert!(valid_webdav(WebDav {
                url: url.into(),
                username: "user".into()
            })
            .is_err());
        }
        assert!(valid_webdav(WebDav {
            url: "https://dav.example.com/a.json".into(),
            username: "x\r\nAuthorization: bad".into()
        })
        .is_err());
    }

    #[test]
    fn webdav_directory_addresses_resolve_to_the_managed_backup_file() {
        for (address, expected) in [
            (
                "https://dav.example.com/dav",
                "https://dav.example.com/dav/kurocat/kurocat-config.json",
            ),
            (
                "https://dav.example.com/dav/",
                "https://dav.example.com/dav/kurocat/kurocat-config.json",
            ),
            (
                "https://dav.example.com/dav/kurocat/",
                "https://dav.example.com/dav/kurocat/kurocat-config.json",
            ),
            (
                "https://dav.example.com/custom.json",
                "https://dav.example.com/custom.json",
            ),
        ] {
            assert_eq!(
                valid_webdav(WebDav {
                    url: address.into(),
                    username: "user".into()
                })
                .unwrap()
                .url,
                expected
            );
        }
        assert!(diagnostic("服务器返回 HTTP 401".into()).contains("认证失败"));
        assert!(diagnostic("服务器返回 HTTP 403".into()).contains("读写权限"));
        assert!(diagnostic("错误码 12002".into()).contains("超时"));
    }

    #[test]
    fn webdav_probe_creates_directory_checks_content_and_always_cleans_up() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            time::{Duration, Instant},
        };
        for failure in ["", "read", "cleanup", "content"] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.set_nonblocking(true).unwrap();
            let settings = valid_webdav(WebDav {
                url: format!("http://{}/dav/", listener.local_addr().unwrap()),
                username: "user".into(),
            })
            .unwrap();
            let failure = failure.to_owned();
            let expected_failure = failure.clone();
            let server = std::thread::spawn(move || {
                let mut uploaded = Vec::new();
                for (method, code) in [
                    ("PROPFIND", 404),
                    ("PROPFIND", 207),
                    ("MKCOL", 201),
                    ("PUT", 201),
                    ("GET", if failure == "read" { 403 } else { 200 }),
                    ("DELETE", if failure == "cleanup" { 403 } else { 204 }),
                ] {
                    let started = Instant::now();
                    let mut socket = loop {
                        if let Ok((socket, _)) = listener.accept() {
                            break socket;
                        }
                        assert!(
                            started.elapsed() < Duration::from_secs(10),
                            "Expected {method}"
                        );
                        std::thread::sleep(Duration::from_millis(5));
                    };
                    socket
                        .set_read_timeout(Some(Duration::from_secs(5)))
                        .unwrap();
                    let mut reader = BufReader::new(&mut socket);
                    let mut first = String::new();
                    reader.read_line(&mut first).unwrap();
                    assert!(first.starts_with(method), "{first}");
                    assert!(
                        !first.contains("kurocat-config.json"),
                        "Probe must not touch the user's backup"
                    );
                    let mut length = 0;
                    let mut authorization = false;
                    let mut depth = false;
                    loop {
                        let mut line = String::new();
                        assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                        if line == "\r\n" {
                            break;
                        }
                        if let Some((key, value)) = line.split_once(':') {
                            if key.eq_ignore_ascii_case("content-length") {
                                length = value.trim().parse::<usize>().unwrap();
                            }
                            if key.eq_ignore_ascii_case("authorization") {
                                authorization = value.trim() == "Basic dXNlcjpwYXNz";
                            }
                            if key.eq_ignore_ascii_case("depth") {
                                depth = value.trim() == "0";
                            }
                        }
                    }
                    assert!(authorization);
                    if method == "PROPFIND" {
                        assert!(depth);
                    }
                    let mut body = vec![0; length];
                    reader.read_exact(&mut body).unwrap();
                    if method == "PUT" {
                        uploaded = body;
                        assert!(first.contains("/.kurocat-test-"));
                    }
                    let response = if method == "GET" && code == 200 {
                        if failure == "content" {
                            b"different".as_slice()
                        } else {
                            uploaded.as_slice()
                        }
                    } else {
                        b""
                    };
                    write!(
                        socket,
                        "HTTP/1.1 {code} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        response.len()
                    )
                    .unwrap();
                    socket.write_all(response).unwrap();
                }
            });
            let result = check_connection(&settings, "pass");
            server.join().unwrap();
            match expected_failure.as_str() {
                "" => assert!(result.unwrap().contains("连接正常")),
                "read" => assert!(result.unwrap_err().contains("读写权限")),
                "cleanup" => assert!(result.unwrap_err().contains("清理失败")),
                "content" => assert!(result.unwrap_err().contains("不一致")),
                _ => unreachable!(),
            }
        }
    }

    #[test]
    fn webdav_native_http_put_get_auth_and_errors() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            time::Duration,
        };
        fn server(
            status: &str,
            response: &'static [u8],
        ) -> (String, std::thread::JoinHandle<(String, Vec<u8>)>) {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.set_nonblocking(true).unwrap();
            let address = format!("http://{}/config.json", listener.local_addr().unwrap());
            let status = status.to_string();
            let handle = std::thread::spawn(move || {
                let start = std::time::Instant::now();
                let mut socket = loop {
                    if let Ok((socket, _)) = listener.accept() {
                        break socket;
                    }
                    assert!(
                        start.elapsed() < Duration::from_secs(10),
                        "no client connected"
                    );
                    std::thread::sleep(Duration::from_millis(10));
                };
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut headers = String::new();
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    headers.push_str(&line);
                    if line == "\r\n" {
                        break;
                    }
                }
                let length = headers
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|v| v.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                write!(socket, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\nLocation: http://127.0.0.1:1/should-not-follow\r\n\r\n", response.len()).unwrap();
                socket.write_all(response).unwrap();
                (headers, body)
            });
            (address, handle)
        }
        for method in ["PUT", "GET"] {
            let (url, handle) = server("200 OK", b"{\"ok\":true}");
            let mut response = Vec::new();
            crate::updater::winhttp_client::webdav_stream(
                method,
                &url,
                "user",
                "pass",
                if method == "PUT" {
                    Some(b"configuration")
                } else {
                    None
                },
                |chunk| {
                    response.extend_from_slice(chunk);
                    Ok(())
                },
            )
            .unwrap();
            let (headers, body) = handle.join().unwrap();
            assert!(headers.starts_with(method));
            assert!(headers
                .to_ascii_lowercase()
                .contains("authorization: basic dxnlcjpwyxnz"));
            assert_eq!(
                body,
                if method == "PUT" {
                    b"configuration".as_slice()
                } else {
                    b""
                }
            );
            assert_eq!(response, b"{\"ok\":true}");
        }
        for status in ["401 Unauthorized", "404 Not Found", "302 Found"] {
            let (url, handle) = server(status, b"");
            let error = crate::updater::winhttp_client::webdav_stream(
                "GET",
                &url,
                "user",
                "pass",
                None,
                |_| Ok(()),
            )
            .unwrap_err();
            assert!(error.contains(&status[..3]), "{error}");
            handle.join().unwrap();
        }
    }
}
