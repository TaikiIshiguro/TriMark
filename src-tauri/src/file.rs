// ファイルの読み書き。
//
// データを失わないことを最優先にしている:
// - UTF-8 として読めないファイルは開かない（文字化けしたまま上書きするのを防ぐ）
// - 元ファイルの BOM の有無・改行コード（CRLF / LF）を保存時に維持する
// - 保存は「一時ファイルに書く → 置き換える」方式で、途中で失敗しても元ファイルを壊さない

use base64::Engine;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::ensure_main;

const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];

/// 画像として埋め込みを許可する最大サイズ（20MB）
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

/// 読み込んだテキストファイルの内容と、保存時に維持すべき形式
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    /// 改行を LF に統一した本文
    text: String,
    /// 先頭に BOM があったか
    bom: bool,
    /// 改行コードが CRLF だったか
    crlf: bool,
}

/// バイト列を UTF-8 テキストとして解釈する（BOM は取り除く）
fn decode_utf8(bytes: Vec<u8>) -> Result<(String, bool), String> {
    let bom = bytes.starts_with(UTF8_BOM);
    let body = if bom { bytes[3..].to_vec() } else { bytes };
    let text = String::from_utf8(body).map_err(|_| {
        "このファイルは UTF-8 形式ではないため開けません。\n\
         （Shift_JIS などで保存されている可能性があります）"
            .to_string()
    })?;
    Ok((text, bom))
}

/// 一時ファイルに書き込んでから置き換える。失敗しても元ファイルは残る。
pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let file_name = path
        .file_name()
        .ok_or("保存先のファイル名が正しくありません。")?
        .to_string_lossy();
    let tmp = path.with_file_name(format!(".{file_name}.trimark-tmp"));

    let write_result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?; // ディスクへ確実に書き出す
        Ok(())
    })();
    if let Err(e) = write_result {
        let _ = fs::remove_file(&tmp);
        return Err(format!("保存できませんでした。\n{e}"));
    }

    // Windows の rename は既存ファイルを置き換える
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!(
            "保存できませんでした。ファイルが他のアプリで開かれていないか確認してください。\n{e}"
        ));
    }
    Ok(())
}

/// Markdown ファイルを開く
#[tauri::command]
pub async fn read_markdown(webview: tauri::Webview, path: String) -> Result<TextFile, String> {
    ensure_main(&webview)?;
    let bytes = fs::read(&path).map_err(|e| format!("ファイルを開けませんでした。\n{e}"))?;
    let (text, bom) = decode_utf8(bytes)?;
    let crlf = text.contains("\r\n");
    Ok(TextFile {
        text: text.replace("\r\n", "\n"),
        bom,
        crlf,
    })
}

/// Markdown ファイルを保存する（BOM・改行コードは指定どおりにする）
#[tauri::command]
pub async fn write_markdown(
    webview: tauri::Webview,
    path: String,
    text: String,
    bom: bool,
    crlf: bool,
) -> Result<(), String> {
    ensure_main(&webview)?;
    let mut body = text.replace("\r\n", "\n");
    if crlf {
        body = body.replace('\n', "\r\n");
    }
    let mut bytes = Vec::with_capacity(body.len() + 3);
    if bom {
        bytes.extend_from_slice(UTF8_BOM);
    }
    bytes.extend_from_slice(body.as_bytes());
    atomic_write(Path::new(&path), &bytes)
}

/// テキスト（HTML 出力など）を UTF-8 で保存する
#[tauri::command]
pub async fn write_text(webview: tauri::Webview, path: String, text: String) -> Result<(), String> {
    ensure_main(&webview)?;
    atomic_write(Path::new(&path), text.as_bytes())
}

/// テキストファイル（プレビュー用 CSS など）を読む
#[tauri::command]
pub async fn read_text_file(webview: tauri::Webview, path: String) -> Result<String, String> {
    ensure_main(&webview)?;
    let bytes = fs::read(&path).map_err(|e| format!("ファイルを読み込めませんでした。\n{e}"))?;
    Ok(decode_utf8(bytes)?.0)
}

/// ファイルが存在するか（出力時の上書き確認に使う）
#[tauri::command]
pub async fn path_exists(webview: tauri::Webview, path: String) -> Result<bool, String> {
    ensure_main(&webview)?;
    Ok(Path::new(&path).exists())
}

/// 起動時に開くファイルと、開いたあとに移動する見出し（無ければ空）
#[derive(Serialize)]
pub struct StartupFile {
    path: String,
    anchor: String,
}

/// 起動時に開くファイル。
/// エクスプローラーの「プログラムから開く」やダブルクリックで起動されると、
/// 開くファイルのパスがコマンドライン引数として渡される。
/// 文書内のリンクから開いた場合は、2 つ目の引数に「#見出し」が付く（open_in_new_window）。
#[tauri::command]
pub async fn get_startup_file(webview: tauri::Webview) -> Result<Option<StartupFile>, String> {
    ensure_main(&webview)?;
    let mut args = std::env::args_os().skip(1);
    let Some(arg) = args.next() else {
        return Ok(None);
    };
    let anchor = args
        .next()
        .and_then(|a| a.to_string_lossy().strip_prefix('#').map(str::to_owned))
        .unwrap_or_default();
    let path = std::path::absolute(PathBuf::from(arg)).map_err(|e| e.to_string())?;
    Ok(path.is_file().then(|| StartupFile {
        path: path.to_string_lossy().into_owned(),
        anchor,
    }))
}

/// ファイルを新しいウィンドウで開く。
/// TriMark をもう 1 つ起動し、ファイルのパスを引数として渡す（「プログラムから開く」と同じ仕組み）。
/// ウィンドウごとに別のプロセスになるため、各ウィンドウは今までどおり「メイン画面」として動き、
/// コマンドの呼び出し制限（ensure_main）もそのまま働く。
#[tauri::command]
pub async fn open_in_new_window(
    webview: tauri::Webview,
    path: String,
    anchor: String,
) -> Result<(), String> {
    ensure_main(&webview)?;
    let path = PathBuf::from(path);
    if !path.is_file() {
        return Err("ファイルが見つかりません。".into());
    }
    let exe = std::env::current_exe().map_err(|e| format!("新しいウィンドウを開けませんでした。\n{e}"))?;
    let mut command = std::process::Command::new(exe);
    command.arg(&path);
    if !anchor.is_empty() {
        command.arg(format!("#{anchor}"));
    }
    command
        .spawn()
        .map_err(|e| format!("新しいウィンドウを開けませんでした。\n{e}"))?;
    Ok(())
}

/// 拡張子から画像の MIME タイプを決める。対象外の拡張子は None。
fn image_mime(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => return None,
    })
}

/// 文書フォルダー配下にあるかを確認したうえで、画像を data URL として返す。
///
/// プレビューは外部への通信を禁止しているため、ローカル画像はこの方法で埋め込む。
/// 読み込みは開いている Markdown ファイルのフォルダー配下に限定する。
#[tauri::command]
pub async fn read_image_data_url(
    webview: tauri::Webview,
    base_dir: String,
    src: String,
) -> Result<String, String> {
    ensure_main(&webview)?;
    let base = fs::canonicalize(&base_dir).map_err(|_| "文書フォルダーが見つかりません。")?;
    let target: PathBuf = fs::canonicalize(base.join(&src)).map_err(|_| "画像が見つかりません。")?;
    if !target.starts_with(&base) {
        return Err("文書フォルダーの外にある画像は表示できません。".into());
    }
    let mime = image_mime(&target).ok_or("対応していない画像形式です。")?;
    let size = fs::metadata(&target).map_err(|e| e.to_string())?.len();
    if size > MAX_IMAGE_BYTES {
        return Err("画像が大きすぎます（20MB まで）。".into());
    }
    let bytes = fs::read(&target).map_err(|e| e.to_string())?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{b64}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_strips_bom_and_keeps_japanese() {
        let mut bytes = UTF8_BOM.to_vec();
        bytes.extend_from_slice("# 見出し\n本文".as_bytes());
        let (text, bom) = decode_utf8(bytes).unwrap();
        assert!(bom);
        assert_eq!(text, "# 見出し\n本文");
    }

    #[test]
    fn decode_rejects_shift_jis() {
        // 「あ」の Shift_JIS 表現
        assert!(decode_utf8(vec![0x82, 0xA0]).is_err());
    }

    #[test]
    fn atomic_write_replaces_existing_file() {
        let dir = std::env::temp_dir().join(format!("trimark-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("日本語ファイル.md");
        atomic_write(&path, "古い内容".as_bytes()).unwrap();
        atomic_write(&path, "新しい内容".as_bytes()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "新しい内容");
        // 一時ファイルが残っていないこと
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn image_mime_by_extension() {
        assert_eq!(image_mime(Path::new("a.PNG")), Some("image/png"));
        assert_eq!(image_mime(Path::new("a.exe")), None);
    }
}
