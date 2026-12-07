// PDF 出力。
//
// 画面側で組み立てた「印刷用 HTML」（Mermaid は SVG、画像は data URL に変換済み）を
// 非表示のウィンドウに読み込み、WebView2 の PrintToPdf API で PDF ファイルに書き出す。
// 外部アプリケーションは使わない。

use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{WebviewUrl, WebviewWindowBuilder};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
};
use webview2_com::PrintToPdfCompletedHandler;
use windows::core::{Interface, HSTRING};

use crate::ensure_main;

/// 印刷用ウィンドウのラベル（このウィンドウからはコマンドを呼べない）
const PDF_WINDOW: &str = "pdf";

type Sender = Arc<Mutex<Option<mpsc::Sender<Result<(), String>>>>>;

/// 結果を一度だけ通知する
fn notify(tx: &Sender, result: Result<(), String>) {
    if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
        let _ = tx.send(result);
    }
}

/// 読み込み済みの WebView に PDF 出力を指示する
fn start_print(
    pw: &tauri::webview::PlatformWebview,
    out_path: &str,
    tx: Sender,
) -> windows::core::Result<()> {
    unsafe {
        let core = pw.controller().CoreWebView2()?;
        let core7: ICoreWebView2_7 = core.cast()?;
        let env6: ICoreWebView2Environment6 = pw.environment().cast()?;

        // A4 縦・余白 15mm・背景色あり・ヘッダー/フッターなし
        let settings = env6.CreatePrintSettings()?;
        settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT)?;
        settings.SetPageWidth(8.27)?;
        settings.SetPageHeight(11.69)?;
        let margin = 0.59; // インチ（約 15mm）
        settings.SetMarginTop(margin)?;
        settings.SetMarginBottom(margin)?;
        settings.SetMarginLeft(margin)?;
        settings.SetMarginRight(margin)?;
        settings.SetShouldPrintBackgrounds(true)?;
        settings.SetShouldPrintHeaderAndFooter(false)?;

        let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, ok| {
            let result = match hr {
                Ok(()) if ok => Ok(()),
                Ok(()) => Err("PDF を作成できませんでした。保存先に書き込めるか確認してください。".into()),
                Err(e) => Err(format!("PDF を作成できませんでした。\n{e}")),
            };
            notify(&tx, result);
            Ok(())
        }));
        core7.PrintToPdf(&HSTRING::from(out_path), &settings, &handler)?;
    }
    Ok(())
}

/// 印刷用 HTML を PDF ファイルとして保存する
#[tauri::command]
pub async fn export_pdf(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    html: String,
    path: String,
) -> Result<(), String> {
    ensure_main(&webview)?;

    // 大きな HTML でも扱えるよう、一時ファイル経由で読み込ませる
    let tmp = std::env::temp_dir().join(format!("trimark-print-{}.html", std::process::id()));
    std::fs::write(&tmp, html).map_err(|e| format!("一時ファイルを作成できません。\n{e}"))?;
    let url = tauri::Url::from_file_path(&tmp).map_err(|_| "一時ファイルのパスが不正です。")?;

    let (tx, rx) = mpsc::channel();
    let tx: Sender = Arc::new(Mutex::new(Some(tx)));
    let tx_load = tx.clone();

    let window = WebviewWindowBuilder::new(&app, PDF_WINDOW, WebviewUrl::External(url))
        .visible(false)
        .on_page_load(move |w, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            let tx = tx_load.clone();
            let out = path.clone();
            let r = w.with_webview(move |pw| {
                if let Err(e) = start_print(&pw, &out, tx.clone()) {
                    notify(&tx, Err(format!("PDF を作成できませんでした。\n{e}")));
                }
            });
            if let Err(e) = r {
                notify(&tx_load, Err(e.to_string()));
            }
        })
        .build();

    let result = match window {
        Ok(window) => {
            let r = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(120)))
                .await;
            let _ = window.destroy();
            match r {
                Ok(Ok(result)) => result,
                _ => Err("PDF の作成がタイムアウトしました。".into()),
            }
        }
        Err(e) => Err(format!("PDF 出力の準備に失敗しました。\n{e}")),
    };
    drop(tx);
    let _ = std::fs::remove_file(&tmp);
    result
}
