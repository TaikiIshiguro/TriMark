// 編集メニューの「切り取り・コピー・貼り付け」。
//
// 画面側（JavaScript）からのクリップボード操作は、安全上の制限で確認画面が出たり失敗したりする。
// そこで、キーボードで Ctrl+X / C / V を押したのと同じ入力を送り、WebView2 の標準の動作に任せる。

use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_C,
    VK_CONTROL, VK_V, VK_X,
};
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

/// 操作の名前を、Ctrl と一緒に押すキーに変換する（決まった 3 つ以外は受け付けない）
fn key_for(action: &str) -> Option<VIRTUAL_KEY> {
    match action {
        "cut" => Some(VK_X),
        "copy" => Some(VK_C),
        "paste" => Some(VK_V),
        _ => None,
    }
}

fn key_input(key: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}

/// 切り取り・コピー・貼り付けを、フォーカスのある場所に対して実行する。
#[tauri::command]
pub fn clipboard_action(webview: tauri::Webview, action: String) -> Result<(), String> {
    crate::ensure_main(&webview)?;
    let key = key_for(&action).ok_or("不明な操作です。")?;
    let own = webview.window().hwnd().map_err(|e| e.to_string())?;

    // ほかのアプリにキー入力を送らないよう、TriMark が最前面のときだけ実行する
    if unsafe { GetForegroundWindow() }.0 != own.0 {
        return Ok(());
    }

    let down = KEYBD_EVENT_FLAGS(0);
    let inputs = [
        key_input(VK_CONTROL, down),
        key_input(key, down),
        key_input(key, KEYEVENTF_KEYUP),
        key_input(VK_CONTROL, KEYEVENTF_KEYUP),
    ];
    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err("クリップボードの操作を実行できませんでした。".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_known_actions() {
        assert_eq!(key_for("cut"), Some(VK_X));
        assert_eq!(key_for("copy"), Some(VK_C));
        assert_eq!(key_for("paste"), Some(VK_V));
        assert_eq!(key_for("other"), None);
    }
}
