// メニューバー（Windows 標準のメニュー）。
// ショートカットキーは main.ts で処理しているため、ここでは表示用の文字（\t 以降）だけを付けている。

import { Menu, Submenu, MenuItem, CheckMenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu";

export type PaneName = "outline" | "editor" | "preview";

export type ClipboardAction = "cut" | "copy" | "paste";

export interface MenuActions {
  newDocument: () => void;
  openDocument: () => void;
  save: () => void;
  saveAs: () => void;
  undo: () => void;
  redo: () => void;
  clipboard: (action: ClipboardAction) => void;
  find: () => void;
  replace: () => void;
  togglePane: (pane: PaneName) => void;
  exportHtmlFull: () => void;
  exportHtmlFragment: () => void;
  exportPdf: () => void;
  openSettings: () => void;
}

export interface AppMenu {
  /** 表示メニューのチェック状態を画面の状態に合わせる */
  setPaneChecked: (pane: PaneName, checked: boolean) => Promise<void>;
}

export async function createAppMenu(actions: MenuActions): Promise<AppMenu> {
  const item = (text: string, action: () => void) => MenuItem.new({ text, action });
  const separator = () => PredefinedMenuItem.new({ item: "Separator" });

  const paneItem = (text: string, pane: PaneName) =>
    CheckMenuItem.new({ text, checked: true, action: () => actions.togglePane(pane) });

  const paneItems = {
    outline: await paneItem("アウトライン\tCtrl+Shift+O", "outline"),
    editor: await paneItem("エディター\tCtrl+Shift+E", "editor"),
    preview: await paneItem("プレビュー\tCtrl+Shift+P", "preview"),
  };

  const menu = await Menu.new({
    items: [
      await Submenu.new({
        text: "ファイル(&F)",
        items: [
          await item("新規作成\tCtrl+N", actions.newDocument),
          await item("開く...\tCtrl+O", actions.openDocument),
          await separator(),
          await item("上書き保存\tCtrl+S", actions.save),
          await item("名前を付けて保存...\tCtrl+Shift+S", actions.saveAs),
        ],
      }),
      await Submenu.new({
        text: "編集(&E)",
        items: [
          await item("元に戻す\tCtrl+Z", actions.undo),
          await item("やり直し\tCtrl+Y", actions.redo),
          await separator(),
          await item("切り取り\tCtrl+X", () => actions.clipboard("cut")),
          await item("コピー\tCtrl+C", () => actions.clipboard("copy")),
          await item("貼り付け\tCtrl+V", () => actions.clipboard("paste")),
          await separator(),
          await item("検索\tCtrl+F", actions.find),
          await item("置換\tCtrl+H", actions.replace),
        ],
      }),
      await Submenu.new({
        text: "表示(&V)",
        items: [paneItems.outline, paneItems.editor, paneItems.preview],
      }),
      await Submenu.new({
        text: "出力(&O)",
        items: [
          await item("HTML 出力（完全）", actions.exportHtmlFull),
          await item("HTML 出力（本文のみ）", actions.exportHtmlFragment),
          await separator(),
          await item("PDF 出力", actions.exportPdf),
        ],
      }),
      await item("設定(&S)", actions.openSettings),
    ],
  });
  await menu.setAsWindowMenu();

  return {
    setPaneChecked: (pane, checked) => paneItems[pane].setChecked(checked),
  };
}
