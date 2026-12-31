// 文書ファイルの新規作成・開く・保存と、未保存の変更の管理。
//
// 未保存の変更がある状態で「新規作成」「終了」をするときは、必ず confirmDiscard() で確認する。
// 「開く」は、文書を開いているウィンドウでは新しいウィンドウを使うので、今の文書は失われない。

import { invoke } from "@tauri-apps/api/core";
import { open, save as saveDialog, message } from "@tauri-apps/plugin-dialog";
import type { EditorView } from "@codemirror/view";
import { getText, setText } from "./editor";
import { showError } from "./dialogs";

/** 現在開いている文書の状態 */
export const current = {
  /** ファイルのパス（新規作成で未保存なら null） */
  path: null as string | null,
  /** 保存時に維持する形式（開いたファイルに合わせる。新規は BOM なし・LF） */
  bom: false,
  crlf: false,
  /** 最後に保存した（開いた）時点の本文。これと比べて未保存かどうかを判断する。 */
  savedText: "",
  dirty: false,
};

interface TextFile {
  text: string;
  bom: boolean;
  crlf: boolean;
}

const MARKDOWN_FILTER = [{ name: "Markdown ファイル", extensions: ["md", "markdown"] }];

let view: EditorView;
/** 未保存状態やファイル名が変わったとき（タイトル・ステータスバーの更新） */
let onStateChange: () => void;
/** 文書を開いた・保存先が変わったとき（プレビューの作り直し） */
let onDocumentLoaded: () => void;

export function initFile(editor: EditorView, stateChanged: () => void, documentLoaded: () => void): void {
  view = editor;
  onStateChange = stateChanged;
  onDocumentLoaded = documentLoaded;
}

/** エディターの内容が変わったときに呼ぶ。保存時と同じ内容に戻れば「未保存」は消える。 */
export function updateDirty(): void {
  const dirty = getText(view) !== current.savedText;
  if (dirty !== current.dirty) {
    current.dirty = dirty;
    onStateChange();
  }
}

// ---------- パス操作の補助 ----------

export function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return i >= 0 ? path.slice(0, i) : "";
}

export function basename(path: string): string {
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return path.slice(i + 1);
}

/** 拡張子を除いたファイル名 */
export function stem(path: string): string {
  return basename(path).replace(/\.[^.]*$/, "");
}

/** 画面に表示する文書名 */
export function displayName(): string {
  return current.path ? basename(current.path) : "無題";
}

// ---------- 文書の操作 ----------

function load(path: string | null, file: TextFile): void {
  current.path = path;
  current.bom = file.bom;
  current.crlf = file.crlf;
  current.savedText = file.text;
  current.dirty = false;
  setText(view, file.text);
  onStateChange();
  onDocumentLoaded();
}

/**
 * 未保存の変更があれば、保存するか確認する。
 * 続けてよい（保存した・保存しないを選んだ）なら true、キャンセルなら false。
 */
export async function confirmDiscard(): Promise<boolean> {
  if (!current.dirty) return true;
  const answer = await message(`「${displayName()}」への変更を保存しますか？`, {
    title: "TriMark",
    kind: "warning",
    buttons: { yes: "保存する", no: "保存しない", cancel: "キャンセル" },
  });
  if (answer === "保存する" || answer === "Yes") return save();
  if (answer === "保存しない" || answer === "No") return true;
  return false;
}

export async function newDocument(): Promise<void> {
  if (!(await confirmDiscard())) return;
  load(null, { text: "", bom: false, crlf: false });
}

/** 何も書かれていない新しい文書のままか（この場合は、開いたファイルを今のウィンドウに表示する） */
function isBlankDocument(): boolean {
  return current.path === null && !current.dirty && getText(view) === "";
}

/**
 * ファイルを開く。path を省略するとファイル選択ダイアログを表示する。
 * 今のウィンドウで文書を開いている（または書きかけの）ときは、新しいウィンドウで開く。
 * 今の文書には手を付けないので、未保存の確認は不要。
 * anchor は、新しいウィンドウで開いたあとに移動する見出し（リンクから開くとき）。
 */
export async function openDocument(path?: string, anchor = ""): Promise<void> {
  const target =
    path ?? (await open({ title: "ファイルを開く", multiple: false, directory: false, filters: MARKDOWN_FILTER }));
  if (!target) return;
  try {
    if (target === current.path) return; // 今のウィンドウで開いているファイル
    if (!isBlankDocument()) {
      await invoke("open_in_new_window", { path: target, anchor });
      return;
    }
    const file = await invoke<TextFile>("read_markdown", { path: target });
    load(target, file);
  } catch (e) {
    // 開けなかった場合は、今の文書をそのまま残す
    await showError(e);
  }
}

async function writeTo(path: string): Promise<boolean> {
  const text = getText(view);
  try {
    await invoke("write_markdown", { path, text, bom: current.bom, crlf: current.crlf });
  } catch (e) {
    await showError(e);
    return false;
  }
  const pathChanged = path !== current.path;
  current.path = path;
  current.savedText = text;
  updateDirty();
  onStateChange();
  if (pathChanged) onDocumentLoaded();
  return true;
}

/** 上書き保存（未保存の新規文書なら「名前を付けて保存」）。保存できたら true。 */
export async function save(): Promise<boolean> {
  return current.path ? writeTo(current.path) : saveAs();
}

/** 名前を付けて保存。保存できたら true。 */
export async function saveAs(): Promise<boolean> {
  let path = await saveDialog({
    title: "名前を付けて保存",
    defaultPath: current.path ?? "無題.md",
    filters: MARKDOWN_FILTER,
  });
  if (!path) return false;
  if (!/\.(md|markdown)$/i.test(path)) {
    // 拡張子を補った場合、ダイアログの上書き確認を経ていないので改めて確認する
    path += ".md";
    if ((await invoke<boolean>("path_exists", { path })) && !(await confirmOverwrite(path))) return false;
  }
  return writeTo(path);
}

/** 既存ファイルを上書きしてよいか確認する */
export async function confirmOverwrite(path: string): Promise<boolean> {
  const answer = await message(`「${basename(path)}」は既に存在します。上書きしますか？`, {
    title: "TriMark",
    kind: "warning",
    buttons: { ok: "上書きする", cancel: "キャンセル" },
  });
  return answer === "上書きする" || answer === "Ok";
}
