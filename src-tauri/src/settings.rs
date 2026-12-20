// ユーザー設定（JSON）の保存と読み込み。
//
// 設定ファイル settings.json は、既定では EXE と同じフォルダーの「trimark」フォルダーに保存する
// （EXE ごと USB メモリーなどに入れて持ち歩けるように）。保存先は設定画面で変更できる。
// 保存先の情報そのものは、既定のフォルダーの location.json に保存する。
// 設定の中身（項目・既定値）は TypeScript 側（src/settings.ts）で管理し、ここでは JSON の読み書きだけを行う。
//
// 以前の版は %APPDATA%\jp.trimark.editor に保存していた。新しい場所にまだ何も無いときは、
// 以前の場所の設定を読み込む（次に保存したときから新しい場所に保存される）。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

use crate::ensure_main;
use crate::file::atomic_write;

const SETTINGS_FILE: &str = "settings.json";
const LOCATION_FILE: &str = "location.json";
/// EXE と同じフォルダーに作る設定フォルダーの名前
const SETTINGS_FOLDER: &str = "trimark";

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Location {
    /// 設定ファイルを置くフォルダー（空なら既定の場所）
    settings_dir: String,
}

/// 既定の保存先（EXE と同じフォルダーの trimark フォルダー）
fn default_dir() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("設定フォルダーを特定できません。\n{e}"))?;
    let dir = exe.parent().ok_or("設定フォルダーを特定できません。")?;
    Ok(dir.join(SETTINGS_FOLDER))
}

/// 以前の版の保存先（%APPDATA%\jp.trimark.editor）
fn legacy_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok()
}

/// location.json を読む。無い・読めない場合は None。
fn read_location(dir: &Path) -> Option<Location> {
    fs::read_to_string(dir.join(LOCATION_FILE))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
}

/// 既定の場所に設定がまだ何も無いか（以前の場所から引き継ぐかの判断に使う）
fn is_new_location(default: &Path) -> bool {
    !default.join(LOCATION_FILE).exists() && !default.join(SETTINGS_FILE).exists()
}

/// 現在の設定フォルダー
fn settings_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let default = default_dir()?;
    let mut location = read_location(&default);
    if location.is_none() && is_new_location(&default) {
        // 以前の版で保存先を変更していた場合は、その場所を引き続き使う
        location = legacy_dir(app).and_then(|d| read_location(&d));
    }
    match location {
        Some(l) if !l.settings_dir.is_empty() => Ok(PathBuf::from(l.settings_dir)),
        _ => Ok(default),
    }
}

/// JSON として正しいか確認してから保存する
fn write_settings(dir: &PathBuf, json: &str) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(json).map_err(|e| e.to_string())?;
    // EXE を書き込みできないフォルダーに置いた場合などは、保存先の変更を案内する
    let hint = "設定 → 高度な設定 で、設定ファイルの保存先を書き込みできるフォルダーに変更してください。";
    fs::create_dir_all(dir).map_err(|e| format!("設定フォルダーを作成できません。\n{hint}\n{e}"))?;
    atomic_write(&dir.join(SETTINGS_FILE), json.as_bytes()).map_err(|e| format!("{e}\n{hint}"))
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
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // 新しい場所にまだ設定が無ければ、以前の版の場所にある設定を使う
            if is_new_location(&default_dir()?) {
                if let Some(legacy) = legacy_dir(&app) {
                    if let Ok(s) = fs::read_to_string(legacy.join(SETTINGS_FILE)) {
                        return Ok(Some(s));
                    }
                }
            }
            Ok(None)
        }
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
    webview: tauri::Webview,
    dir: String,
    json: String,
) -> Result<(), String> {
    ensure_main(&webview)?;
    let default = default_dir()?;
    let new_dir = if dir.is_empty() { default.clone() } else { PathBuf::from(&dir) };

    // 先に新しい場所へ書き込めることを確認する（失敗したら切り替えない）
    write_settings(&new_dir, &json)?;

    let location = Location { settings_dir: dir };
    let location_json = serde_json::to_string_pretty(&location).map_err(|e| e.to_string())?;
    fs::create_dir_all(&default).map_err(|e| e.to_string())?;
    atomic_write(&default.join(LOCATION_FILE), location_json.as_bytes())
}
