// ユーザー設定（JSON）の保存と読み込み。
//
// 設定ファイル settings.json の保存先は変更できる。
// 保存先の情報そのものは、固定の場所（%APPDATA%\jp.trimark.editor\location.json）に保存する。
// 設定の中身（項目・既定値）は TypeScript 側（src/settings.ts）で管理し、ここでは JSON の読み書きだけを行う。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

use crate::ensure_main;
use crate::file::atomic_write;

const SETTINGS_FILE: &str = "settings.json";
const LOCATION_FILE: &str = "location.json";

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Location {
    /// 設定ファイルを置くフォルダー（空なら既定の場所）
    settings_dir: String,
}

/// 既定の保存先（%APPDATA%\jp.trimark.editor）
fn default_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("設定フォルダーを特定できません。\n{e}"))
}

/// 現在の設定フォルダー
fn settings_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let default = default_dir(app)?;
    let location: Location = fs::read_to_string(default.join(LOCATION_FILE))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if location.settings_dir.is_empty() {
        Ok(default)
    } else {
        Ok(PathBuf::from(location.settings_dir))
    }
}

/// JSON として正しいか確認してから保存する
fn write_settings(dir: &PathBuf, json: &str) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(json).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir).map_err(|e| format!("設定フォルダーを作成できません。\n{e}"))?;
    atomic_write(&dir.join(SETTINGS_FILE), json.as_bytes())
}

/// 設定を読み込む。まだ保存されていなければ None（既定値を使う）。
#[tauri::command]
pub async fn load_settings(
    app: tauri::AppHandle,
    webview: tauri::Webview,
) -> Result<Option<String>, String> {
    ensure_main(&webview)?;
    let path = settings_dir(&app)?.join(SETTINGS_FILE);
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("設定ファイルを読み込めませんでした。\n{e}")),
    }
}

/// 設定を保存する
#[tauri::command]
pub async fn save_settings(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    json: String,
) -> Result<(), String> {
    ensure_main(&webview)?;
    write_settings(&settings_dir(&app)?, &json)
}

/// 現在の設定フォルダーのパスを返す
#[tauri::command]
pub async fn get_settings_dir(
    app: tauri::AppHandle,
    webview: tauri::Webview,
) -> Result<String, String> {
    ensure_main(&webview)?;
    Ok(settings_dir(&app)?.to_string_lossy().into_owned())
}

/// 設定フォルダーを変更する。現在の設定を新しい場所に保存してから切り替える。
/// dir が空文字なら既定の場所に戻す。
#[tauri::command]
pub async fn set_settings_dir(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    dir: String,
    json: String,
) -> Result<(), String> {
    ensure_main(&webview)?;
    let default = default_dir(&app)?;
    let new_dir = if dir.is_empty() { default.clone() } else { PathBuf::from(&dir) };

    // 先に新しい場所へ書き込めることを確認する（失敗したら切り替えない）
    write_settings(&new_dir, &json)?;

    let location = Location { settings_dir: dir };
    let location_json = serde_json::to_string_pretty(&location).map_err(|e| e.to_string())?;
    fs::create_dir_all(&default).map_err(|e| e.to_string())?;
    atomic_write(&default.join(LOCATION_FILE), location_json.as_bytes())
}
