//! Android 系统接口。凭据由账号事务管理，安装包由更新模块校验后交给系统安装器。
use crate::vault::Vault;
use serde_json::json;
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, State, Wry,
};

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("calendar")
        .setup(|app, api| {
            let handle = api.register_android_plugin(
                "io.github.kirigirilaina.animecalendar",
                "CalendarPlugin",
            )?;
            app.manage(Vault(handle));
            Ok(())
        })
        .build()
}

#[tauri::command]
pub async fn export_calendar(
    vault: State<'_, Vault>,
    content: String,
    share: bool,
) -> Result<bool, String> {
    if content.len() > 16 * 1024 * 1024
        || !content.starts_with("BEGIN:VCALENDAR\r\n")
        || !content.trim_end().ends_with("END:VCALENDAR")
    {
        return Err("Invalid calendar".into());
    }
    vault
        .0
        .run_mobile_plugin_async(
            "exportCalendar",
            json!({ "content": content, "share": share }),
        )
        .await
        .map_err(|_| "Calendar export failed".into())
}

#[tauri::command]
pub async fn background_app(vault: State<'_, Vault>) -> Result<(), String> {
    vault
        .0
        .run_mobile_plugin_async("backgroundApp", json!({}))
        .await
        .map_err(|_| "Unable to minimize".into())
}
