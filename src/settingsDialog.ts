// 設定画面。
// よく使う項目（エディター・プレビュー）を上に、【高度】な項目は「高度な設定」の中に置く。

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { el, showDialog, showError } from "./dialogs";
import { toJson, type Settings } from "./settings";

/**
 * フォント欄の選択肢を作る。この PC に入っている等幅フォントを並べる。
 * 今の設定のフォントが一覧に無い場合も、勝手に変わらないよう選択肢に残す。
 */
async function fontSelect(current: string): Promise<HTMLSelectElement> {
  let fonts: string[] = [];
  try {
    fonts = await invoke<string[]>("list_monospace_fonts");
  } catch (e) {
    console.error(e);
  }
  const select = el("select", { id: "set-font", className: "tool-select" });
  if (!fonts.includes(current)) {
    select.append(el("option", { value: current, textContent: `${current}（現在の設定）` }));
  }
  for (const font of fonts) {
    const option = el("option", { value: font, textContent: font });
    option.style.fontFamily = `"${font}"`; // 選択肢をそのフォントで表示する
    select.append(option);
  }
  select.value = current;
  return select;
}

function checkbox(label: string, checked: boolean): [HTMLLabelElement, HTMLInputElement] {
  const input = el("input", { type: "checkbox", checked });
  return [el("label", { className: "check" }, input, label), input];
}

/**
 * 設定画面を表示する。OK なら変更後の設定、キャンセルなら null を返す。
 * 設定ファイルの保存先の変更だけは、その場で反映する（既存の設定を新しい場所へ保存して切り替える）。
 */
export async function openSettingsDialog(saved: Settings): Promise<Settings | null> {
  // --- エディター ---
  const fontInput = await fontSelect(saved.editorFontFamily);
  const sizeInput = el("input", {
    type: "number",
    id: "set-size",
    value: String(saved.editorFontSize),
    min: "8",
    max: "48",
    required: true,
  });
  const [wrapLabel, wrap] = checkbox("長い行を折り返して表示する", saved.lineWrapping);
  const [numLabel, lineNumbers] = checkbox("行番号を表示する", saved.lineNumbers);
  const [hlLabel, highlight] = checkbox("記法を色分けして表示する（シンタックスハイライト）", saved.syntaxHighlight);

  const editorSet = el(
    "fieldset",
    {},
    el("legend", { textContent: "エディター" }),
    el("div", { className: "field" }, el("label", { htmlFor: "set-font", textContent: "フォント（等幅フォント）" }), fontInput),
    el("div", { className: "field" }, el("label", { htmlFor: "set-size", textContent: "文字サイズ（px）" }), sizeInput),
    wrapLabel,
    numLabel,
    hlLabel,
  );

  // --- プレビュー ---
  const [syncLabel, scrollSync] = checkbox("エディターのスクロールにプレビューを連動させる", saved.scrollSync);
  const previewSet = el("fieldset", {}, el("legend", { textContent: "プレビュー" }), syncLabel);

  // --- 高度な設定 ---
  const [breaksLabel, hardBreaks] = checkbox(
    "単独の改行をそのまま改行として表示する（hard line break）",
    saved.hardBreaks,
  );

  let cssPath = saved.previewCssPath;
  const cssDisplay = el("div", { className: "path-display" });
  const showCss = () => (cssDisplay.textContent = cssPath || "標準の CSS");
  showCss();
  const cssButtons = el(
    "div",
    { className: "field-row" },
    el("button", {
      type: "button",
      className: "btn small",
      textContent: "CSS ファイルを選択...",
      onclick: async () => {
        const file = await open({
          title: "プレビューに適用する CSS",
          multiple: false,
          directory: false,
          filters: [{ name: "CSS ファイル", extensions: ["css"] }],
        });
        if (file) {
          cssPath = file;
          showCss();
        }
      },
    }),
    el("button", {
      type: "button",
      className: "btn small",
      textContent: "標準に戻す",
      onclick: () => {
        cssPath = "";
        showCss();
      },
    }),
  );

  const dirDisplay = el("div", { className: "path-display", textContent: await invoke<string>("get_settings_dir") });
  const changeDir = async (dir: string) => {
    try {
      await invoke("set_settings_dir", { dir, json: toJson(saved) });
      dirDisplay.textContent = await invoke<string>("get_settings_dir");
    } catch (e) {
      await showError(`設定ファイルの保存先を変更できませんでした。\n${e}`);
    }
  };
  const dirButtons = el(
    "div",
    { className: "field-row" },
    el("button", {
      type: "button",
      className: "btn small",
      textContent: "フォルダーを選択...",
      onclick: async () => {
        const dir = await open({ title: "設定ファイルの保存先", directory: true, multiple: false });
        if (dir) await changeDir(dir);
      },
    }),
    el("button", {
      type: "button",
      className: "btn small",
      textContent: "既定の場所に戻す",
      onclick: () => changeDir(""),
    }),
  );

  const advanced = el(
    "details",
    { className: "advanced" },
    el("summary", { textContent: "高度な設定" }),
    el(
      "div",
      {},
      el("fieldset", {}, el("legend", { textContent: "全体" }), breaksLabel),
      el(
        "fieldset",
        {},
        el("legend", { textContent: "プレビューに適用する CSS" }),
        cssDisplay,
        cssButtons,
        el("p", { className: "dialog-note", textContent: "HTML 出力（完全）と PDF 出力にも同じ CSS が使われます。" }),
      ),
      el(
        "fieldset",
        {},
        el("legend", { textContent: "設定ファイルの保存先" }),
        dirDisplay,
        dirButtons,
        el("p", {
          className: "dialog-note",
          textContent: "変更すると、現在の設定を新しい場所に保存してから切り替えます（この操作はすぐに反映されます）。",
        }),
      ),
    ),
  );

  const body = el("div", { className: "dialog-body" }, editorSet, previewSet, advanced);
  const ok = await showDialog("設定", body, "OK", () => sizeInput.reportValidity());
  if (!ok) return null;

  return {
    hardBreaks: hardBreaks.checked,
    editorFontFamily: fontInput.value || saved.editorFontFamily,
    editorFontSize: Math.min(48, Math.max(8, Math.round(Number(sizeInput.value) || saved.editorFontSize))),
    lineWrapping: wrap.checked,
    lineNumbers: lineNumbers.checked,
    syntaxHighlight: highlight.checked,
    scrollSync: scrollSync.checked,
    previewCssPath: cssPath,
  };
}
