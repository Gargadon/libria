#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod drive;
mod files;
mod fonts;
mod pdf;
mod speech;
mod updates;

use serde_json::{json, Value};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct PendingPath(Mutex<Option<String>>);

fn document_argument(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().find_map(|arg| {
        let path = PathBuf::from(arg);
        (path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("libria"))
            && path.is_file())
        .then(|| {
            path.canonicalize()
                .ok()
                .map(|p| p.to_string_lossy().into_owned())
        })
        .flatten()
    })
}

#[tauri::command]
fn pending_path(state: tauri::State<PendingPath>) -> Option<String> {
    state.0.lock().unwrap().take()
}

#[tauri::command]
async fn open_dialog(app: tauri::AppHandle, kind: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (label, extensions) = if kind == "theme" {
            ("Tema Libria", vec!["libria-theme", "json"])
        } else {
            ("Documento Libria", vec!["libria", "json"])
        };
        app.dialog()
            .file()
            .add_filter(label, &extensions)
            .blocking_pick_file()
            .map(|p| {
                p.into_path()
                    .map(|p| p.to_string_lossy().into_owned())
                    .map_err(|e| e.to_string())
            })
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_dialog(
    app: tauri::AppHandle,
    default_name: String,
    kind: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (label, extension) = if kind == "theme" {
            ("Tema Libria", "libria-theme")
        } else {
            ("Documento Libria", "libria")
        };
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(label, &[extension])
            .blocking_save_file()
            .map(|p| {
                p.into_path()
                    .map(|p| p.to_string_lossy().into_owned())
                    .map_err(|e| e.to_string())
            })
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_file(file_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = files::document_path(&file_path)?;
        files::read_text(&path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_file(file_path: String, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = files::document_path(&file_path)?;
        files::atomic_write(&path, content.as_bytes())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_export(
    app: tauri::AppHandle,
    filename: String,
    bytes: Vec<u8>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || save_export_bytes(&app, &filename, &bytes))
        .await
        .map_err(|e| e.to_string())?
}

fn save_export_bytes(app: &tauri::AppHandle, filename: &str, bytes: &[u8]) -> Result<bool, String> {
    let name = PathBuf::from(filename)
        .file_name()
        .ok_or("Nombre inválido")?
        .to_string_lossy()
        .into_owned();
    let extension = PathBuf::from(&name)
        .extension()
        .ok_or("Extensión inválida")?
        .to_string_lossy()
        .into_owned();
    if !["pdf", "epub", "docx", "odt"].contains(&extension.as_str()) {
        return Err("Formato de exportación inválido".into());
    }
    let Some(file) = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter(&extension.to_uppercase(), &[&extension])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    files::atomic_write(&file.into_path().map_err(|e| e.to_string())?, bytes)?;
    Ok(true)
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
fn dictionary(
    app: tauri::AppHandle,
    action: String,
    word: Option<String>,
) -> Result<Value, String> {
    // Serialize read-modify-write operations to avoid dropping simultaneous additions.
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().unwrap();
    let path = data_dir(&app)?.join("custom-dictionary.json");
    let mut words: Vec<String> = if path.exists() {
        serde_json::from_str(&files::read_text(&path)?).map_err(|e| e.to_string())?
    } else {
        vec![]
    };
    if action == "list" {
        return Ok(json!(words));
    }
    let word = word
        .filter(|w| !w.trim().is_empty() && w.len() <= 256)
        .ok_or("Palabra inválida")?;
    let exists = words.contains(&word);
    match action.as_str() {
        "add" if !exists => words.push(word),
        "remove" => words.retain(|w| w != &word),
        "add" => {}
        _ => return Err("Acción inválida".into()),
    }
    files::atomic_write(
        &path,
        &serde_json::to_vec(&words).map_err(|e| e.to_string())?,
    )?;
    Ok(json!(if action == "add" { !exists } else { exists }))
}

fn main() {
    let arguments: Vec<_> = std::env::args_os().collect();
    if arguments
        .get(1)
        .is_some_and(|arg| arg == "--verify-dictation-resources")
    {
        let result = arguments
            .get(2)
            .ok_or_else(|| "resources".to_string())
            .and_then(|root| speech::verify_resources(std::path::Path::new(root)));
        if let Err(error) = result {
            eprintln!("Vosk: {error}");
            std::process::exit(1);
        }
        return;
    }
    // GTK reads this setting on first use. Let Plasma provide its native file chooser.
    #[cfg(target_os = "linux")]
    if std::env::var_os("GTK_USE_PORTAL").is_none()
        && std::env::var("XDG_CURRENT_DESKTOP")
            .is_ok_and(|desktop| desktop.split(':').any(|name| name.eq_ignore_ascii_case("KDE")))
    {
        std::env::set_var("GTK_USE_PORTAL", "1");
    }
    tauri::Builder::default()
        .manage(speech::Speech::default())
        .manage(updates::Updates::default())
        .manage(PendingPath(Mutex::new(document_argument(
            std::env::args().skip(1),
        ))))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if let Some(path) = document_argument(args.into_iter().skip(1)) {
                let _ = app.emit("file:open", path);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .setup(|app| {
            updates::cleanup_downloads(app.handle());
            app.manage(drive::Drive::new(app.handle())?);
            let builder =
                tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
            // WebView2 needs its HTML5 handler for internal chapter reordering.
            // Linux/macOS use native file drops; Windows keeps DOM file drops.
            #[cfg(windows)]
            let builder = builder.disable_drag_drop_handler();
            let main_window = builder
                .on_web_resource_request(|request, response| {
                    // Vivliostyle's bundled Knockout UI compiles data-bind expressions.
                    // Enable this only in the viewer document, not in Angular or book HTML.
                    if request.uri().path() == "/vivliostyle/index.html" {
                        if let Some(policy) = response
                            .headers()
                            .get("Content-Security-Policy")
                            .and_then(|v| v.to_str().ok())
                        {
                            let policy = policy.replace("script-src ", "script-src 'unsafe-eval' ");
                            if let Ok(value) = policy.parse() {
                                response
                                    .headers_mut()
                                    .insert("Content-Security-Policy", value);
                            }
                        }
                    }
                })
                .build()?;
            #[cfg(windows)]
            main_window.with_webview(|webview| {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                use windows_core::Interface;
                let result = unsafe {
                    (|| -> windows_core::Result<()> {
                        let settings = webview.controller().CoreWebView2()?.Settings()?;
                        settings.SetAreDefaultContextMenusEnabled(false)?;
                        settings
                            .cast::<ICoreWebView2Settings3>()?
                            .SetAreBrowserAcceleratorKeysEnabled(false)?;
                        Ok(())
                    })()
                };
                if let Err(error) = result {
                    eprintln!("Could not disable browser accelerator keys: {error}");
                }
            })?;
            #[cfg(not(windows))]
            let _ = main_window;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            speech::speech_start,
            speech::speech_stop,
            pending_path,
            open_dialog,
            save_dialog,
            read_file,
            write_file,
            save_export,
            dictionary,
            updates::check_updates,
            updates::download_update,
            updates::install_update,
            pdf::fonts_css,
            fonts::system_fonts,
            fonts::font_variants,
            pdf::print_html,
            drive::drive
        ])
        .build(tauri::generate_context!())
        .expect("No se pudo iniciar Libria")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<speech::Speech>().shutdown();
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                for url in urls {
                    if let Ok(path) = url.to_file_path() {
                        if let Some(path) = document_argument([path.to_string_lossy().into_owned()])
                        {
                            *app.state::<PendingPath>().0.lock().unwrap() = Some(path.clone());
                            let _ = app.emit("file:open", path);
                        }
                    }
                }
            }
            let _ = (app, event);
        });
}
