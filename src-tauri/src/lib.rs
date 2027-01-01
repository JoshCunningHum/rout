mod app_icons;
mod apps;
mod capture;
mod detection;
mod recording;
mod running;
mod screenshots;
mod space_file;
#[cfg(target_os = "macos")]
mod window_picture;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(tauri_plugin_log::log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(capture::Picker::default())
        .manage(running::Watcher::default())
        .manage(running::LogWatcher::default())
        .invoke_handler(tauri::generate_handler![
            greet,
            app_icons::app_icons,
            apps::list_apps,
            capture::list_screens,
            capture::list_windows,
            capture::pick,
            capture::picker_setup,
            capture::picker_picture,
            capture::picker_ready,
            capture::finish_pick,
            screenshots::take_screenshot,
            screenshots::screenshot_picture,
            screenshots::delete_screenshots,
            space_file::cut_screenshot,
            space_file::add_screenshot,
            space_file::save_space_file,
            space_file::open_space_files,
            detection::test_detection,
            detection::read_target,
            recording::start_recording,
            recording::screen_areas,
            recording::is_recording,
            recording::stop_recording,
            running::start_space,
            running::stop_space,
            running::set_slow,
            running::space_values,
            running::log_details,
            running::forget_space,
            running::resume_spaces,
            running::watch_spaces,
            running::watch_log,
            running::unwatch_log,
            running::clear_log
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                running::stop_watching(app);
            }
        });
}
