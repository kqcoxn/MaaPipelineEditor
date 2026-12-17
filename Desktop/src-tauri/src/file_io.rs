use crate::{commands::authorize, exports::display_path, state::State};
use base64::Engine;
use std::{
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const MAX_OPEN_FILE_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub path: String,
    pub name: String,
}

#[derive(Debug, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFile {
    pub path: String,
    pub name: String,
    pub mime_type: String,
    pub content_base64: String,
}

fn sanitize_file_name(name: &str) -> String {
    let cleaned = name
        .trim()
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    if cleaned.is_empty() {
        "untitled".into()
    } else {
        cleaned
    }
}

fn normalize_extensions(extensions: &[String]) -> Vec<String> {
    extensions
        .iter()
        .map(|ext| ext.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|ext| !ext.is_empty() && ext.bytes().all(|b| b.is_ascii_alphanumeric()))
        .collect()
}

fn session_root_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.state::<State>()
        .session
        .lock()
        .unwrap()
        .as_ref()
        .map(|session| PathBuf::from(&session.root))
        .filter(|dir| dir.is_dir())
}

fn save_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("无效保存位置")?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temporary.write_all(bytes).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

fn read_opened_file(path: &Path) -> Result<OpenedFile, String> {
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("所选路径不是有效文件".into());
    }
    if metadata.len() > MAX_OPEN_FILE_BYTES {
        return Err("文件过大，最大支持 64 MB".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "untitled".into());
    let mime_type = mime_guess::from_path(path)
        .first_raw()
        .unwrap_or("application/octet-stream")
        .to_owned();
    Ok(OpenedFile {
        path: display_path(path),
        name,
        mime_type,
        content_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

#[tauri::command]
pub async fn desktop_save_file(
    window: WebviewWindow,
    app: tauri::AppHandle,
    name: String,
    title: Option<String>,
    filter_name: Option<String>,
    extensions: Vec<String>,
    content_base64: String,
) -> Result<Option<SavedFile>, String> {
    authorize(&window, "renderer")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(content_base64.trim())
        .map_err(|_| "无效的文件内容编码")?;
    let initial_dir = session_root_dir(&app);
    let file_name = sanitize_file_name(&name);
    let normalized_extensions = normalize_extensions(&extensions);

    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(title.as_deref().unwrap_or("保存文件"))
            .set_file_name(&file_name);
        if let Some(dir) = initial_dir.as_deref() {
            dialog = dialog.set_directory(dir);
        }
        if !normalized_extensions.is_empty() {
            let ext_refs: Vec<&str> = normalized_extensions.iter().map(String::as_str).collect();
            let label = filter_name
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or("文件");
            dialog = dialog.add_filter(label, &ext_refs);
        }
        let Some(file) = dialog.blocking_save_file() else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        save_bytes(&path, &bytes)?;
        let saved_name = path
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .filter(|value| !value.is_empty())
            .unwrap_or(file_name);
        Ok(Some(SavedFile {
            path: display_path(&path),
            name: saved_name,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn desktop_open_file(
    window: WebviewWindow,
    app: tauri::AppHandle,
    title: Option<String>,
    filter_name: Option<String>,
    extensions: Vec<String>,
) -> Result<Option<OpenedFile>, String> {
    authorize(&window, "renderer")?;
    let initial_dir = session_root_dir(&app);
    let normalized_extensions = normalize_extensions(&extensions);

    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(title.as_deref().unwrap_or("选择文件"));
        if let Some(dir) = initial_dir.as_deref() {
            dialog = dialog.set_directory(dir);
        }
        if !normalized_extensions.is_empty() {
            let ext_refs: Vec<&str> = normalized_extensions.iter().map(String::as_str).collect();
            let label = filter_name
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or("文件");
            dialog = dialog.add_filter(label, &ext_refs);
        }
        let Some(file) = dialog.blocking_pick_file() else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        read_opened_file(&path).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_file_name_and_extensions() {
        assert_eq!(sanitize_file_name("a/b:c*?.png"), "a_b_c__.png");
        assert_eq!(sanitize_file_name("   "), "untitled");
        assert_eq!(
            normalize_extensions(&[".PNG".into(), " jsonc ".into(), "../bad".into(), "".into()]),
            vec!["png".to_string(), "jsonc".to_string()]
        );
    }

    #[test]
    fn saves_bytes_atomically_and_replaces_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("template.png");
        save_bytes(&path, b"old-bytes").unwrap();
        save_bytes(&path, b"new-bytes").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new-bytes");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn reads_opened_file_with_mime_type_and_base64() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.png");
        std::fs::write(&path, [1_u8, 2, 3]).unwrap();
        let opened = read_opened_file(&path).unwrap();
        assert_eq!(opened.name, "sample.png");
        assert_eq!(opened.mime_type, "image/png");
        assert_eq!(opened.content_base64, "AQID");
    }
}
