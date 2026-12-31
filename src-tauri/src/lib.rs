#[cfg(target_os = "android")]
mod android;
mod bangumi;
mod catalog;
mod covers;
mod database;
mod update;
mod vault;
use tauri::Manager;
#[cfg(desktop)]
use tauri_plugin_window_state::StateFlags;

#[derive(serde::Serialize)]
struct NativeInfo {
    os: &'static str,
    arch: &'static str,
}

#[tauri::command]
fn native_info() -> NativeInfo {
    NativeInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(windows, target_os = "macos"))]
    if !update::desktop::resume() {
        return;
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!(
            "Kirigiri-Laina/AnimeCalendar/",
            env!("CARGO_PKG_VERSION"),
            " (https://github.com/Kirigiri-Laina/AnimeCalendar)"
        ))
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(8))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .expect("Could not initialize HTTPS");
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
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
        );
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::plugin());
    #[cfg(not(target_os = "android"))]
    let builder = builder.manage(vault::Vault);
    builder
        .setup(|app| {
            let root = app.path().app_local_data_dir()?.join("offline");
            app.manage(database::Storage::new(root));
            update::cleanup(app.handle());
            Ok(())
        })
        .manage(update::UpdateLock::default())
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
            database::select_local_profile,
            database::local_profile_data,
            database::set_local_avatar,
            database::leave_profile,
            native_info,
            update::cached_update,
            update::download_update,
            update::install_update,
            database::disk_usage,
            #[cfg(desktop)]
            database::show_directory,
            #[cfg(target_os = "android")]
            android::export_calendar,
            #[cfg(target_os = "android")]
            android::background_app,
            covers::cover_image,
            covers::cover_policy
        ])
        .build(tauri::generate_context!())
        .expect("Could not launch Anime Calendar")
        .run(|_app, _event| {
            // macOS 菜单退出和 Cmd+Q 也走窗口的保存与同步流程。
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::ExitRequested { api, .. } = _event {
                if update::restarting(_app) {
                    return;
                }
                if let Some(window) = _app.get_webview_window("main") {
                    api.prevent_exit();
                    let _ = window.close();
                }
            }
        });
}
