// この PC に入っている等幅フォントの一覧（設定画面のフォント選択用）。
// Windows の GDI（EnumFontFamiliesExW）でフォントを列挙し、文字幅が固定のものだけを返す。

use std::collections::BTreeSet;

use windows::Win32::Foundation::LPARAM;
use windows::Win32::Graphics::Gdi::{
    EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, FIXED_PITCH, LOGFONTW, RASTER_FONTTYPE,
    TEXTMETRICW,
};

use crate::ensure_main;

/// フォントが 1 つ見つかるたびに Windows から呼ばれる
unsafe extern "system" fn on_font(
    logfont: *const LOGFONTW,
    _metric: *const TEXTMETRICW,
    font_type: u32,
    names: LPARAM,
) -> i32 {
    let logfont = &*logfont;
    let names = &mut *(names.0 as *mut BTreeSet<String>);
    // 等幅（FIXED_PITCH）で、画面表示用の古いビットマップフォントではないものだけ
    let fixed = (logfont.lfPitchAndFamily & 0x3) as u32 == FIXED_PITCH.0 as u32;
    let raster = font_type & RASTER_FONTTYPE != 0;
    if fixed && !raster {
        let len = logfont.lfFaceName.iter().position(|&c| c == 0).unwrap_or(logfont.lfFaceName.len());
        let name = String::from_utf16_lossy(&logfont.lfFaceName[..len]);
        // 「@」で始まるのは縦書き用の同じフォントなので除く
        if !name.is_empty() && !name.starts_with('@') {
            names.insert(name);
        }
    }
    1 // 列挙を続ける
}

/// 等幅フォントの名前を五十音・アルファベット順で返す
#[tauri::command]
pub async fn list_monospace_fonts(webview: tauri::Webview) -> Result<Vec<String>, String> {
    ensure_main(&webview)?;
    let mut names = BTreeSet::new();
    unsafe {
        let hdc = GetDC(None);
        let filter = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
        EnumFontFamiliesExW(hdc, &filter, Some(on_font), LPARAM(&mut names as *mut _ as isize), 0);
        ReleaseDC(None, hdc);
    }
    Ok(names.into_iter().collect())
}
