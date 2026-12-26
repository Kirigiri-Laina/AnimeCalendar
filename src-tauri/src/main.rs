#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bangumi;
mod catalog;
mod covers;
mod database;
mod vault;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

fn main() {
    let client = reqwest::Client::builder()
        .user_agent(concat!(
            "Kirigiri-Laina/BangumiTimetable/",
            env!("CARGO_PKG_VERSION"),
            " (https://github.com/Kirigiri-Laina/BangumiTimetable)"
        ))
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(8))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .expect("Could not initialize HTTPS");
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .setup(|app| {
            let root = app.path().app_local_data_dir()?.join("offline");
            app.manage(database::Storage::new(root));
            Ok(())
        })
        .manage(client)
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            bangumi::request,
            catalog::load_public,
            catalog::update_public,
            catalog::read_archive,
            database::load_local,
            database::save_local,
            database::select_profile,
            database::leave_profile,
            database::disk_usage,
            database::show_directory,
            covers::cover_image,
            covers::cover_policy
        ])
        .build(tauri::generate_context!())
        .expect("Could not launch Bangumi Timetable")
        .run(|_app, _event| {
            // macOS 菜单退出和 Cmd+Q 也走窗口的保存与同步流程。
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::ExitRequested { api, .. } = _event {
                if let Some(window) = _app.get_webview_window("main") {
                    api.prevent_exit();
                    let _ = window.close();
                }
            }
        });
}
