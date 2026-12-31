// 文書内のリンクを開く処理と、エディター上のリンクの検出。
//
// - #見出し             … 同じ文書の見出しへ移動する
// - 別の Markdown 文書  … 新しいウィンドウで開く（「開く」と同じ動き。リンク先の見出しにも移動する）
// - http / https        … 確認してから、既定のブラウザーで開く
// - それ以外（プログラム・ネットワーク上のファイルなど）は、安全のため開かない
//
// プレビューではクリック、エディターでは Ctrl+クリックで開く。

import { invoke } from "@tauri-apps/api/core";
import { message } from "@tauri-apps/plugin-dialog";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { current, dirname, openDocument } from "./file";
import { showInfo } from "./dialogs";
import { findBareLinks, unescapeMarkdown } from "./markdown";

/** %エンコードされた文字を戻す（正しくない形式なら、そのまま返す） */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** 確認してから、既定のブラウザーで開く */
async function openWebLink(href: string): Promise<void> {
  let url: string;
  try {
    url = new URL(href.startsWith("//") ? `https:${href}` : href).href;
  } catch {
    await showInfo(`リンク先のアドレスが正しくありません。\n${href}`);
    return;
  }
  // とても長いアドレスで、ダイアログのボタンが画面の外に出ないようにする
  const shown = url.length > 300 ? `${url.slice(0, 300)}…` : url;
  const answer = await message(`次のページを、既定のブラウザーで開きますか？\n\n${shown}`, {
    title: "TriMark",
    kind: "info",
    buttons: { ok: "開く", cancel: "キャンセル" },
  });
  if (answer === "開く" || answer === "Ok") await invoke("open_url", { url });
}

/** リンクを開く。goToAnchor は、同じ文書の見出しへ移動する処理。 */
export async function openLink(href: string, goToAnchor: (anchor: string) => void): Promise<void> {
  if (/^(https?:)?\/\//i.test(href)) return openWebLink(href);

  const hash = href.indexOf("#");
  const anchor = hash >= 0 ? decode(href.slice(hash + 1)) : "";
  const path = decode((hash >= 0 ? href.slice(0, hash) : href).split("?")[0]);
  if (!path) {
    if (hash >= 0) goToAnchor(anchor);
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || !/\.(md|markdown)$/i.test(path)) {
    await showInfo(`開けるのは、Markdown ファイルとインターネットのページへのリンクだけです。\n${decode(href)}`);
    return;
  }
  if (!current.path) {
    await showInfo("ほかのファイルへのリンクを開くには、先に文書を保存してください。");
    return;
  }
  const target = await invoke<string>("resolve_link", { baseDir: dirname(current.path), link: path });
  if (target.toLowerCase() === current.path.toLowerCase()) goToAnchor(anchor);
  else await openDocument(target, anchor);
}

// ---------- エディター ----------

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

/** 参照リンクの名前を比べるために整える（大文字・小文字と空白の違いは無視する） */
const normalizeLabel = (label: string) => label.slice(1, -1).trim().replace(/\s+/g, " ").toLowerCase();

/** 「[名前]: アドレス」の定義を探して、アドレスを返す */
function findReference(state: EditorState, label: string): string | null {
  const name = normalizeLabel(label);
  if (!name) return null;
  let result: string | null = null;
  (ensureSyntaxTree(state, state.doc.length, 500) ?? syntaxTree(state)).iterate({
    enter: (node) => {
      if (result !== null) return false;
      if (node.name !== "LinkReference") return;
      const labelNode = node.node.getChild("LinkLabel");
      if (labelNode && normalizeLabel(state.sliceDoc(labelNode.from, labelNode.to)) === name) {
        result = urlOf(state, node.node);
      }
      return false;
    },
  });
  return result;
}

/** リンクの記法に直接書かれたアドレス */
function urlOf(state: EditorState, node: SyntaxNode): string | null {
  const url = node.getChild("URL");
  return url && unescapeMarkdown(state.sliceDoc(url.from, url.to).replace(/^<([\s\S]*)>$/, "$1"));
}

/** 本文の指定した位置にあるリンクのアドレスを返す（リンクでなければ null） */
export function linkAt(state: EditorState, pos: number): string | null {
  const tree = ensureSyntaxTree(state, Math.min(pos + 1, state.doc.length), 200) ?? syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (/Code|Comment/.test(node.name)) return null; // コードの中はリンクとして扱わない
      if (node.name === "Autolink") {
        const url = urlOf(state, node);
        return url && !/^[a-z][a-z0-9+.-]*:/i.test(url) ? `mailto:${url}` : url;
      }
      if (node.name === "LinkReference") return urlOf(state, node);
      if (node.name === "Link") {
        const direct = urlOf(state, node);
        if (direct !== null) return direct;
        const text = state.sliceDoc(node.from, node.to);
        if (text.endsWith(")")) return null; // [文字]() のようにアドレスが空
        // [文字][名前]、[名前][]、[名前]
        const label = node.getChild("LinkLabel");
        const labelText = label ? state.sliceDoc(label.from, label.to) : "";
        const found = findReference(state, labelText.length > 2 ? labelText : text.replace(/\[\]$/, ""));
        if (found !== null) return found;
      }
    }
  }
  // 本文にそのまま書かれたアドレス（プレビューと同じ規則で見つける）
  const line = state.doc.lineAt(pos);
  const offset = pos - line.from;
  return findBareLinks(line.text).find((l) => l.from <= offset && offset <= l.to)?.url ?? null;
}

/** マウスの位置にあるリンク。Ctrl を押していないときや、行末より右の余白では null。 */
function linkAtMouse(view: EditorView, e: MouseEvent): string | null {
  if (!e.ctrlKey || !(e.target as Element).closest?.(".cm-line")) return null;
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  const coords = pos === null ? null : view.coordsAtPos(pos);
  if (pos === null || !coords || Math.abs(e.clientX - coords.left) > view.defaultCharacterWidth * 1.5) return null;
  return linkAt(view.state, pos);
}

/** Ctrl+クリックでリンクを開く。Ctrl を押しながらリンクに合わせると、指の形のカーソルになる。 */
export function linkClick(onOpen: (href: string) => void): Extension {
  const setHover = (view: EditorView, on: boolean) => view.dom.classList.toggle("tm-link-hover", on);
  return [
    EditorView.domEventHandlers({
      // カーソルの移動や範囲選択を始めない
      mousedown: (e, view) => e.button === 0 && linkAtMouse(view, e) !== null,
      click: (e, view) => {
        const href = linkAtMouse(view, e);
        if (href === null) return false;
        setHover(view, false);
        onOpen(href);
        return true;
      },
      mousemove: (e, view) => void setHover(view, linkAtMouse(view, e) !== null),
      mouseleave: (_, view) => void setHover(view, false),
      keyup: (_, view) => void setHover(view, false),
    }),
    EditorView.theme({ "&.tm-link-hover .cm-content": { cursor: "pointer" } }),
  ];
}
