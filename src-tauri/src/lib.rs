#[cfg(not(target_os = "android"))]
include!("desktop.rs");

#[cfg(target_os = "android")]
mod drive;
#[cfg(target_os = "android")]
mod files;
#[cfg(target_os = "android")]
fn data_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
mod android {
    use serde_json::Value;
    use tauri::{plugin::PluginHandle, Manager, State, Wry};

    pub(crate) struct DriveAuth(pub PluginHandle<Wry>);
    struct Documents(PluginHandle<Wry>);
    struct Dictation(PluginHandle<Wry>);

    #[tauri::command]
    async fn android_document(
        documents: State<'_, Documents>,
        request: Value,
    ) -> Result<Value, String> {
        documents
            .0
            .run_mobile_plugin_async("document", request)
            .await
            .map_err(|err| err.to_string())
    }

    #[tauri::command]
    async fn android_welcome_ads(documents: State<'_, Documents>, visible: bool) -> Result<Value, String> {
        documents.0.run_mobile_plugin_async("showWelcomeAds", serde_json::json!({ "visible": visible }))
            .await.map_err(|e| e.to_string())
    }

    #[tauri::command]
    async fn android_show_keyboard(documents: State<'_, Documents>) -> Result<Value, String> {
        documents.0.run_mobile_plugin_async("showWritingKeyboard", serde_json::json!({}))
            .await.map_err(|e| e.to_string())
    }

    #[tauri::command]
    async fn speech_start(
        dictation: State<'_, Dictation>, id: String, lang: String, events: tauri::ipc::Channel<Value>,
    ) -> Result<Value, String> {
        dictation.0.run_mobile_plugin_async(
            "speechStart", serde_json::json!({ "id": id, "lang": lang, "events": events }),
        ).await.map_err(|error| error.to_string())
    }

    #[tauri::command]
    async fn speech_stop(
        dictation: State<'_, Dictation>, id: String, abort: bool,
    ) -> Result<Value, String> {
        dictation.0.run_mobile_plugin_async(
            "speechStop", serde_json::json!({ "id": id, "abort": abort }),
        ).await.map_err(|error| error.to_string())
    }

    pub fn start() {
        let documents = tauri::plugin::Builder::<Wry>::new("libria-documents")
            .setup(|app, api| {
                let handle = api.register_android_plugin("com.bi.libria", "DocumentsPlugin")?;
                app.manage(DriveAuth(handle.clone()));
                app.manage(Documents(handle));
                Ok(())
            })
            .build();
        let dictation = tauri::plugin::Builder::<Wry>::new("libria-dictation")
            .setup(|app, api| {
                let handle = api.register_android_plugin("com.bi.libria", "DictationPlugin")?;
                app.manage(Dictation(handle));
                Ok(())
            })
            .build();
        tauri::Builder::default()
            .plugin(tauri_plugin_os::init())
            .plugin(tauri_plugin_opener::init())
            .plugin(tauri_plugin_dialog::init())
            .plugin(documents)
            .plugin(dictation)
            .setup(|app| {
                app.manage(crate::drive::Drive::new(app.handle())?);
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![android_document, android_welcome_ads, android_show_keyboard, speech_start, speech_stop, crate::drive::drive])
            .run(tauri::generate_context!())
            .expect("Error al iniciar Libria");
    }
}

#[cfg(target_os = "android")]
#[tauri::mobile_entry_point]
pub fn run() {
    android::start();
}
