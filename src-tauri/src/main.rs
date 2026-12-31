// TriMark のエントリーポイント（Rust 側）。
//
// Rust 側の役割は「ファイル操作・設定保存・PDF 出力・フォント一覧・編集メニューのクリップボード操作・リンクを開く・WebView2 の確認」に限定している。
// 画面の処理はすべて src/（TypeScript）側にある。

// リリースビルドではコンソールウィンドウを表示しない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod edit;
mod file;
mod fonts;
mod link;
mod pdf;
mod settings;

/// コマンドの呼び出し元がメイン画面であることを確認する。
/// PDF 出力用の一時ウィンドウなど、メイン画面以外からはファイル操作をさせない。
pub(crate) fn ensure_main(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == "main" {
        Ok(())
    } else {
        Err("この画面からは操作できません。".into())
    }
}

/// WebView2 Runtime が無い場合に、理由と対処方法を表示する。
fn show_webview2_missing() {
    use windows::core::HSTRING;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    let text = HSTRING::from(
        "TriMark を起動できません。\n\n\
         このアプリの表示に必要な「Microsoft Edge WebView2 ランタイム」が見つかりませんでした。\n\n\
         対処方法:\n\
         ・社内の PC の場合は、情報システム担当者に「WebView2 ランタイムのインストール」を依頼してください。\n\
         ・個人の PC の場合は、Microsoft の公式サイトから「WebView2 ランタイム」を入手してインストールしてください。\n\n\
         アプリを終了します。",
    );
    let caption = HSTRING::from("TriMark");
    unsafe {
        MessageBoxW(None, &text, &caption, MB_OK | MB_ICONERROR);
    }
}

fn main() {
    // ウィンドウを作る前に WebView2 の有無を確認し、無ければ安全に終了する
    if tauri::webview_version().is_err() {
        show_webview2_missing();
        return;
    }

    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            edit::clipboard_action,
            file::read_markdown,
            file::write_markdown,
            file::write_text,
            file::read_text_file,
            file::path_exists,
            file::read_image_data_url,
            file::get_startup_file,
            file::open_in_new_window,
            link::resolve_link,
            link::open_url,
            fonts::list_monospace_fonts,
            settings::load_settings,
            settings::save_settings,
            settings::get_settings_dir,
            settings::set_settings_dir,
            pdf::export_pdf,
        ])
        .run(tauri::generate_context!());

    if let Err(e) = result {
        use windows::core::HSTRING;
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let text = HSTRING::from(format!("TriMark の起動中にエラーが発生しました。\n\n{e}"));
        unsafe {
            MessageBoxW(None, &text, &HSTRING::from("TriMark"), MB_OK | MB_ICONERROR);
        }
    }
}
