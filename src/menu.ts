// メニューバー（Windows 標準のメニュー）。
// ショートカットキーは main.ts で処理しているため、ここでは表示用の文字（\t 以降）だけを付けている。

import { Menu, Submenu, MenuItem, CheckMenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu";

export type PaneName = "outline" | "editor" | "preview";

export interface MenuActions {
  newDocument: () => void;
  openDocument: () => void;
  save: () => void;
  saveAs: () => void;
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

  const paneItems = {
    outline: await CheckMenuItem.new({ text: "アウトライン", checked: true, action: () => actions.togglePane("outline") }),
    editor: await CheckMenuItem.new({ text: "エディター", checked: true, action: () => actions.togglePane("editor") }),
    preview: await CheckMenuItem.new({ text: "プレビュー", checked: true, action: () => actions.togglePane("preview") }),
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
        text: "表示(&V)",
        items: [paneItems.outline, paneItems.editor, paneItems.preview],
      }),
      await Submenu.new({
        text: "出力(&E)",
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
