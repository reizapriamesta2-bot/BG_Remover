mod ai;
mod commands;
mod models;

use tauri::RunEvent;

use ai::session::AiState;
use commands::ai_config::{
    clear_gemini_api_key, get_ai_config, import_local_model, list_gemini_models,
    open_models_folder, save_gemini_config, test_gemini_connection,
};
use commands::batch::{cancel_batch, run_batch_remove_bg, BatchState};
use commands::cleanup_all_temp_masks;
use commands::models::{check_model_status, download_model};
use commands::single::{
    cleanup_temp_masks, export_edited_image, open_folder_images, open_images,
    pick_background_image, pick_output_dir, pick_save_path, remove_background, TempFilesState,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AiState::default())
        .manage(BatchState::default())
        .manage(TempFilesState::default())
        .invoke_handler(tauri::generate_handler![
            open_images,
            open_folder_images,
            pick_background_image,
            pick_save_path,
            pick_output_dir,
            check_model_status,
            download_model,
            get_ai_config,
            save_gemini_config,
            clear_gemini_api_key,
            test_gemini_connection,
            list_gemini_models,
            import_local_model,
            open_models_folder,
            remove_background,
            export_edited_image,
            cleanup_temp_masks,
            run_batch_remove_bg,
            cancel_batch,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Tauri application");

    app.run(|_app_handle, event| {
        if let RunEvent::Exit = event {
            cleanup_all_temp_masks();
        }
    });
}
