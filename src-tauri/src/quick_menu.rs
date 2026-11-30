use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};

fn authorize(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "quick-menu" { Ok(()) } else { Err("请从桌宠快捷菜单操作。".into()) }
}

pub(crate) fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("quick-menu") { let _ = window.hide(); }
    let settings_focused = app.get_webview_window("menu").is_some_and(|w| w.is_focused().unwrap_or(false));
    app.state::<crate::AppState>().menu_open.store(settings_focused, std::sync::atomic::Ordering::Relaxed);
}

#[tauri::command]
pub(crate) fn close_quick_menu(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    authorize(&window)?;
    close(&app);
    Ok(())
}

#[tauri::command]
pub(crate) fn get_quick_menu(window: WebviewWindow, app: AppHandle) -> Result<serde_json::Value, String> {
    authorize(&window)?;
    Ok(serde_json::json!({"quiet": crate::mood::quiet(&app), "scenes": crate::shortcuts::scene_choices(&app)}))
}

#[tauri::command]
pub(crate) async fn open_quick_menu(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    if window.label() != "main" { return Err("请在桌宠上打开快捷菜单。".into()); }
    if crate::win_needs_win7_ulw() { return crate::open_context_menu(app).await; }
    crate::shortcuts::close(&app);
    let quick = if let Some(window) = app.get_webview_window("quick-menu") { window } else {
        let window = tauri::WebviewWindowBuilder::new(&app, "quick-menu", tauri::WebviewUrl::App("quick-menu.html".into()))
            .title("KuroCat 快捷菜单").inner_size(284.0, 394.0)
            .decorations(false).resizable(false).transparent(true).shadow(false)
            .always_on_top(true).skip_taskbar(true).visible(false)
            .additional_browser_args("--autoplay-policy=no-user-gesture-required")
            .build().map_err(|e| e.to_string())?;
        let handle = app.clone();
        window.on_window_event(move |event| match event {
            tauri::WindowEvent::Focused(false) => close(&handle),
            tauri::WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); close(&handle); },
            _ => {},
        });
        window
    };
    if let Some((pet, work, scale)) = crate::current_pet_rect_and_monitor(&app) {
        let size = ((284.0 * scale) as i32, (394.0 * scale) as i32);
        let (x, y) = crate::compute_side_menu_pos(pet, work, size, (8.0 * scale) as i32, (8.0 * scale) as i32);
        quick.set_position(PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
    }
    quick.show().map_err(|e| e.to_string())?;
    quick.set_focus().map_err(|e| e.to_string())?;
    app.state::<crate::AppState>().menu_open.store(true, std::sync::atomic::Ordering::Relaxed);
    use tauri::Emitter;
    let _ = quick.emit("kuro-quick-open", ());
    Ok(())
}

#[tauri::command]
pub(crate) async fn quick_menu_action(window: WebviewWindow, app: AppHandle, action: String, scene_id: Option<String>) -> Result<(), String> {
    authorize(&window)?;
    let main = app.get_webview_window("main").ok_or("桌宠窗口不可用")?;
    match action.as_str() {
        "chat" => crate::ai_chat::open_ai_menu(main, app.clone()).await?,
        "feeding" => crate::feeding::open_feeding(main, app.clone()).await?,
        "settings" => { crate::open_context_menu(app.clone()).await?; },
        "quiet" => crate::mood::set_quiet(&app, !crate::mood::quiet(&app))?,
        "scene" => crate::shortcuts::edit_scene(app.clone(), "activate".into(), scene_id.ok_or("请选择快捷场景")?, None, None)?,
        "quit" => crate::quit_app(app.clone()),
        _ => return Err("未知快捷操作。".into()),
    }
    close(&app);
    Ok(())
}
