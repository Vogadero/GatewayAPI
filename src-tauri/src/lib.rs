//! CC Gateway Lite 桌面壳库入口（Tauri 2）。
//! 托盘：打开面板 / 退出。网关本体仍为 Node/Next 服务。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/**
 * 启动 Tauri 应用（由 main 调用）。
 * @sideEffect 创建窗口与系统托盘
 */
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .setup(|app| {
      #[cfg(desktop)]
      {
        use tauri::menu::{Menu, MenuItem};
        use tauri::tray::TrayIconBuilder;
        use tauri::Manager;

        let open_i = MenuItem::with_id(app, "open", "打开面板", true, None::<&str>)?;
        let quit_i = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&open_i, &quit_i])?;

        let mut tray = TrayIconBuilder::with_id("main")
          .menu(&menu)
          .tooltip("CC Gateway Lite")
          .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => app.exit(0),
            "open" => {
              if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
              }
            }
            _ => {}
          });

        // 使用打包进二进制的默认窗口图标作为托盘图标
        if let Some(icon) = app.default_window_icon() {
          tray = tray.icon(icon.clone());
        }

        let _tray = tray.build(app)?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
