// 文書内のリンクを開くための処理。
//
// 文書は他人が作ったものかもしれないので、開けるものを絞っている:
// - ファイルは、文書からの相対パスで書かれた Markdown ファイルだけ（プログラムやネットワーク上の場所は開かない）
// - それ以外は http / https のページだけ（画面側で確認ダイアログを出したあとに呼ばれる）

use std::path::{Component, Path};

use crate::ensure_main;

/// 文書のフォルダーからの相対パスを、実際のパスにする
fn resolve(base_dir: &Path, link: &str) -> Result<String, String> {
    let link = Path::new(link);
    // 「C:\...」「\\サーバー\...」「/...」は受け付けない
    if link
        .components()
        .any(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
    {
        return Err("文書からの相対パスで書かれたリンクだけを開けます。".into());
    }
    let is_markdown = link
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"));
    if !is_markdown {
        return Err("Markdown ファイル以外は開けません。".into());
    }
    let path = std::path::absolute(base_dir.join(link)).map_err(|e| e.to_string())?;
    if !path.is_file() {
        return Err(format!("リンク先のファイルが見つかりません。\n{}", path.display()));
    }
    Ok(path.to_string_lossy().into_owned())
}

/// 既定のブラウザーに渡してよいアドレスか
fn is_web_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    (lower.starts_with("http://") || lower.starts_with("https://"))
        && !url.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"')
}

/// リンク先の Markdown ファイルのパスを返す
#[tauri::command]
pub async fn resolve_link(webview: tauri::Webview, base_dir: String, link: String) -> Result<String, String> {
    ensure_main(&webview)?;
    resolve(Path::new(&base_dir), &link)
}

/// Web ページを既定のブラウザーで開く。
/// ShellExecute は COM の準備ができているメインスレッドで呼ぶため、async を付けない。
#[tauri::command]
pub fn open_url(webview: tauri::Webview, url: String) -> Result<(), String> {
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    ensure_main(&webview)?;
    if !is_web_url(&url) {
        return Err("このアドレスは開けません。".into());
    }
    let result = unsafe {
        ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL)
    };
    // 32 以下の値はエラーを表す
    if result.0 as usize <= 32 {
        return Err("ブラウザーを開けませんでした。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn resolve_allows_only_relative_markdown() {
        let dir = std::env::temp_dir().join(format!("trimark-link-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("下位")).unwrap();
        fs::write(dir.join("手順 書.md"), "").unwrap();
        fs::write(dir.join("a.exe"), "").unwrap();

        let expected = dir.join("手順 書.md").to_string_lossy().into_owned();
        assert_eq!(resolve(&dir, "./手順 書.md").unwrap(), expected);
        assert_eq!(resolve(&dir.join("下位"), "../手順 書.md").unwrap(), expected);
        assert!(resolve(&dir, "a.exe").is_err());
        assert!(resolve(&dir, "無い.md").is_err());
        assert!(resolve(&dir, &expected).is_err()); // 絶対パス
        assert!(resolve(&dir, r"\\server\share\a.md").is_err());
        assert!(resolve(&dir, "//server/share/a.md").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_web_urls_are_opened() {
        assert!(is_web_url("https://example.com/?a=1&b=2"));
        assert!(is_web_url("HTTP://example.com/"));
        assert!(!is_web_url("file:///C:/Windows/notepad.exe"));
        assert!(!is_web_url(r"C:\Windows\notepad.exe"));
        assert!(!is_web_url("https://example.com/\" a"));
    }
}
