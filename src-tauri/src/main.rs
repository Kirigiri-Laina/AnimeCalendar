#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bangumi;
mod catalog;

fn main() {
    let client = reqwest::Client::builder()
        .user_agent("Kirigiri-Laina/BangumiTimetable/1.0 (https://github.com/Kirigiri-Laina/BangumiTimetable)")
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(8))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .expect("Could not initialize HTTPS");
    tauri::Builder::default()
        .manage(client)
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            bangumi::request,
            catalog::public_data
        ])
        .run(tauri::generate_context!())
        .expect("Could not launch Bangumi Timetable");
}
