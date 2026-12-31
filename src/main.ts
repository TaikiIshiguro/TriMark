// TriMark の画面全体を組み立てる起点。
//
// 各部品の役割:
//   editor.ts      エディター（中央）
//   preview.ts     プレビュー（右）
//   outline.ts     アウトライン（左）
//   toolbar.ts     編集ツールバー
//   lists.ts       箇条書きの編集補助（editor.ts から使う）
//   lineSelect.ts  行番号クリックによる行の選択（editor.ts から使う）
//   links.ts       リンクを開く（プレビューのクリック・エディターの Ctrl+クリック）
//   splitter.ts    画面の境目のドラッグによる幅の変更
//   menu.ts        メニューバー
//   file.ts        新規作成・開く・保存・未保存の管理
//   render.ts      Markdown → HTML（プレビュー・出力で共通）
//   exporter.ts    HTML / PDF 出力
//   settings.ts / settingsDialog.ts  設定

import "./styles/app.css";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { undo, redo } from "@codemirror/commands";
import { createEditor, applyEditorSettings, getText, goToLine, openFind, visibleTopLine } from "./editor";
import { initPreview, setPreviewHtml, setPreviewCss, scrollPreviewToLine } from "./preview";
import { initOutline, updateOutline } from "./outline";
import { initToolbar, toolbarKeymap } from "./toolbar";
import { openLink } from "./links";
import { findAnchorLine } from "./markdown";
import { initSplitters } from "./splitter";
import { createAppMenu, type PaneName, type AppMenu, type ClipboardAction } from "./menu";
import {
  current,
  initFile,
  updateDirty,
  displayName,
  dirname,
  newDocument,
  openDocument,
  save,
  saveAs,
  confirmDiscard,
} from "./file";
import { renderDocument, loadPreviewCss, clearImageCache } from "./render";
import { exportHtml, exportPdf } from "./exporter";
import { loadSettings, saveSettings, type Settings } from "./settings";
import { openSettingsDialog } from "./settingsDialog";
import { showError } from "./dialogs";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let settings: Settings;
let menu: AppMenu;

// ---------- ステータスバー・タイトル ----------

function setStatus(text: string): void {
  $("status-message").textContent = text;
}

function updateTitle(): void {
  const name = displayName();
  getCurrentWindow().setTitle(`${current.dirty ? "● " : ""}${name} - TriMark`);
  $("status-dirty").hidden = !current.dirty;
  $("status-path").textContent = current.path ?? "新しい文書（まだ保存されていません）";
}

// ---------- プレビュー・アウトラインの更新 ----------

let renderTimer: number | undefined;
let renderSeq = 0;

/** 入力が落ち着いてからプレビューを更新する（大きな文書でも入力が重くならないように） */
function scheduleRender(delay = 150): void {
  clearTimeout(renderTimer);
  renderTimer = window.setTimeout(renderNow, delay);
}

async function renderNow(): Promise<void> {
  const seq = ++renderSeq;
  try {
    const { html, headings } = await renderDocument(getText(editor), {
      hardBreaks: settings.hardBreaks,
      sourceLines: true,
      images: "embed",
      baseDir: current.path ? dirname(current.path) : null,
    });
    if (seq !== renderSeq) return; // より新しい更新が始まっていれば捨てる
    await setPreviewHtml(html);
    updateOutline(headings);
    // エディターが非表示のときは位置を調べられないので、プレビューの位置を変えない
    if (settings.scrollSync && !$("editor-pane").hidden) syncScroll();
  } catch (e) {
    console.error(e);
    setStatus(`プレビューを更新できませんでした: ${e}`);
  }
}

function syncScroll(): void {
  scrollPreviewToLine(visibleTopLine(editor));
}

let scrollFrame = 0;
function onEditorScroll(): void {
  if (!settings.scrollSync || scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    syncScroll();
  });
}

// ---------- 見出しへの移動 ----------

/** エディターが非表示の間に移動した行。次にエディターを表示したときに、同じ場所を表示する。 */
let pendingLine: number | null = null;

/**
 * 指定した行（0 始まり）へ移動する（アウトライン・リンクのクリック）。
 * @param movePreview スクロール連動がオフでも、プレビューを移動するか
 */
function moveToLine(line: number, movePreview = false): void {
  const editorHidden = $("editor-pane").hidden;
  if (editorHidden) pendingLine = line;
  else goToLine(editor, line);
  if (editorHidden || movePreview || settings.scrollSync) scrollPreviewToLine(line);
}

function goToAnchor(anchor: string, movePreview = false): void {
  const line = findAnchorLine(getText(editor), anchor);
  if (line === null) setStatus(`リンク先の見出しが見つかりません: ${anchor}`);
  else moveToLine(line, movePreview);
}

// ---------- 画面の表示切り替え ----------

const panes: Record<PaneName, boolean> = { outline: true, editor: true, preview: true };
let fullPreview = false;

function applyLayout(): void {
  $("outline-pane").hidden = fullPreview || !panes.outline;
  $("editor-pane").hidden = fullPreview || !panes.editor;
  $("preview-pane").hidden = !fullPreview && !panes.preview;
  // エディターが見えないときにツールバーで本文が変わらないよう、ツールバーも隠す
  $("toolbar").hidden = fullPreview || !panes.editor;
  // 境目は、両側に画面があるときだけ表示する
  const outlineShown = !$("outline-pane").hidden;
  const editorShown = !$("editor-pane").hidden;
  const previewShown = !$("preview-pane").hidden;
  $("split-outline").hidden = !(outlineShown && (editorShown || previewShown));
  $("split-preview").hidden = !(editorShown && previewShown);
  $("btn-full-preview").hidden = fullPreview;
  $("btn-restore-view").hidden = !fullPreview;
  if (editorShown && pendingLine !== null) {
    goToLine(editor, pendingLine);
    pendingLine = null;
  }
}

async function togglePane(pane: PaneName): Promise<void> {
  fullPreview = false;
  const visibleCount = Object.values(panes).filter(Boolean).length;
  if (panes[pane] && visibleCount === 1) {
    // すべて非表示にはしない
    await menu.setPaneChecked(pane, true);
    setStatus("少なくとも 1 つの画面は表示しておく必要があります。");
  } else {
    panes[pane] = !panes[pane];
    await menu.setPaneChecked(pane, panes[pane]);
  }
  applyLayout();
}

function setFullPreview(on: boolean): void {
  fullPreview = on;
  applyLayout();
}

// ---------- 編集メニュー ----------

/** 設定や挿入などのダイアログを開いているか（開いている間は、後ろのエディターを操作しない） */
const dialogOpen = () => document.querySelector("dialog[open]") !== null;

/** 検索欄やダイアログなど、エディター本文以外の入力欄にカーソルがあるか */
const inTextField = () => document.activeElement instanceof HTMLInputElement;

/** エディターを操作できる状態か確認する。非表示のときは、見えない本文を変えないよう案内だけ出す。 */
function editorAvailable(): boolean {
  if (dialogOpen()) return false;
  if (!$("editor-pane").hidden) return true;
  setStatus("この操作を行うには、エディターを表示してください。");
  return false;
}

function undoRedo(name: "undo" | "redo"): void {
  // 入力欄では、エディターの本文ではなく入力欄の内容を戻す（キーボードの Ctrl+Z と同じ）
  if (inTextField()) {
    document.execCommand(name);
  } else if (editorAvailable()) {
    (name === "undo" ? undo : redo)(editor);
    editor.focus();
  }
}

async function clipboard(action: ClipboardAction): Promise<void> {
  // プレビューで選択した文字のコピーは、そのままプレビューに対して行う
  const copyFromPreview = action === "copy" && document.activeElement === $("preview");
  if (!inTextField() && !copyFromPreview) {
    if (!editorAvailable()) return;
    editor.focus();
  }
  await invoke("clipboard_action", { action });
}

function find(replace: boolean): void {
  if (editorAvailable()) openFind(editor, replace);
}

// ---------- 設定 ----------

async function applySettings(next: Settings, previous?: Settings): Promise<void> {
  settings = next;
  applyEditorSettings(editor, next);
  if (!previous || previous.previewCssPath !== next.previewCssPath) {
    const { css, error } = await loadPreviewCss(next.previewCssPath);
    await setPreviewCss(css);
    if (error) setStatus(error);
  }
  scheduleRender(0);
}

async function openSettings(): Promise<void> {
  const next = await openSettingsDialog(settings);
  if (!next) return;
  await applySettings(next, settings);
  try {
    await saveSettings(next);
  } catch (e) {
    await showError(`設定を保存できませんでした。\n${e}`);
  }
}

// ---------- キーボード操作 ----------

/** 二重実行を防ぎつつ、ファイル操作などの非同期処理を実行する */
let busy = false;
async function run(action: () => Promise<unknown>): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (e) {
    await showError(e);
  } finally {
    busy = false;
  }
}

/** Ctrl+Shift と一緒に押すキーと、表示を切り替える画面 */
const PANE_KEYS: Record<string, PaneName | undefined> = { o: "outline", e: "editor", p: "preview" };

function handleKeyDown(e: KeyboardEvent): void {
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const stop = () => {
    e.preventDefault();
    e.stopPropagation();
  };

  if (ctrl && !e.altKey) {
    // 表示の切り替え（Ctrl+Shift+O は Ctrl+O より先に判定する）
    const pane = e.shiftKey ? PANE_KEYS[key] : undefined;
    if (pane) {
      stop();
      if (!e.repeat && !dialogOpen()) void togglePane(pane);
      return;
    }
    if (key === "n") return stop(), void run(newDocument);
    if (key === "o") return stop(), void run(() => openDocument());
    if (key === "s") return stop(), void run(e.shiftKey ? saveAs : save);
    // 再読み込み（未保存の内容が消える）や印刷画面は出さない
    if (key === "r" || key === "p") return stop();
    // 検索・置換。ブラウザーの検索バーは出さず、どこにカーソルがあってもエディターの検索を開く
    if (key === "f" || key === "h") {
      stop();
      if (!e.shiftKey) find(key === "h");
      return;
    }
  }
  if (e.key === "F5" || e.key === "BrowserBack" || e.key === "BrowserForward") return stop();
  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return stop();
}

// ---------- 起動処理 ----------

settings = await loadSettings();

const editor = createEditor(
  $("editor"),
  settings,
  {
    onChange: () => {
      updateDirty();
      scheduleRender();
    },
    onScroll: onEditorScroll,
    onLinkClick: (href) => void run(() => openLink(href, (anchor) => goToAnchor(anchor))),
  },
  toolbarKeymap,
);

initPreview($<HTMLIFrameElement>("preview"), {
  onKeyDown: handleKeyDown,
  onLinkClick: (href) => void run(() => openLink(href, (anchor) => goToAnchor(anchor, true))),
});
initOutline($("outline"), (line) => moveToLine(line));
initToolbar($("toolbar"), () => editor, () => (current.path ? dirname(current.path) : null));
initFile(editor, updateTitle, () => {
  clearImageCache();
  pendingLine = null;
  scheduleRender(0);
});

menu = await createAppMenu({
  newDocument: () => run(newDocument),
  openDocument: () => run(() => openDocument()),
  save: () => run(save),
  saveAs: () => run(saveAs),
  undo: () => undoRedo("undo"),
  redo: () => undoRedo("redo"),
  clipboard: (action) => run(() => clipboard(action)),
  find: () => find(false),
  replace: () => find(true),
  togglePane: (pane) => void togglePane(pane),
  exportHtmlFull: () => run(() => exportHtml(true, getText(editor), settings)),
  exportHtmlFragment: () => run(() => exportHtml(false, getText(editor), settings)),
  exportPdf: () => run(() => exportPdf(getText(editor), settings, setStatus)),
  openSettings: () => run(openSettings),
});

initSplitters($("outline-pane"), $("editor-pane"), $("preview-pane"), $("split-outline"), $("split-preview"));

$("btn-full-preview").addEventListener("click", () => setFullPreview(true));
$("btn-restore-view").addEventListener("click", () => setFullPreview(false));

window.addEventListener("keydown", handleKeyDown, true);
// 右クリックメニューは、文字を入力できる場所（コピー・貼り付け用）以外では出さない
window.addEventListener("contextmenu", (e) => {
  if (!(e.target as Element).closest(".cm-editor, input, textarea")) e.preventDefault();
});
// マウスの「戻る」「進む」ボタンで画面が移動しないようにする
window.addEventListener("mouseup", (e) => {
  if (e.button === 3 || e.button === 4) e.preventDefault();
});

// ウィンドウを閉じるとき、未保存の変更があれば確認する
let closing = false;
const appWindow = getCurrentWindow();
appWindow.onCloseRequested(async (event) => {
  if (!current.dirty) return;
  event.preventDefault();
  if (busy) return;
  if (await confirmDiscard()) {
    closing = true;
    await appWindow.destroy();
  }
});
// 万一ページの再読み込みが起きても、未保存の内容を黙って失わないようにする
window.addEventListener("beforeunload", (e) => {
  if (current.dirty && !closing) e.preventDefault();
});

// Markdown ファイルをウィンドウにドラッグ＆ドロップしたら開く
getCurrentWebview().onDragDropEvent((event) => {
  if (event.payload.type !== "drop") return;
  // 複数のファイルをドロップした場合は、2 つ目以降を新しいウィンドウで開く
  const files = event.payload.paths.filter((p) => /\.(md|markdown)$/i.test(p));
  if (files.length) {
    void run(async () => {
      for (const file of files) await openDocument(file);
    });
  }
});

await applySettings(settings);
updateTitle();
applyLayout();
editor.focus();

// 「プログラムから開く」などでファイルを指定して起動された場合は、そのファイルを開く
const startup = await invoke<{ path: string; anchor: string } | null>("get_startup_file");
if (startup) {
  await run(() => openDocument(startup.path));
  // ほかの文書のリンクから開かれた場合は、リンク先の見出しへ移動する
  if (startup.anchor) goToAnchor(startup.anchor);
}
