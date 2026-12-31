// Markdown エディター（CodeMirror 6）。
// 設定（行番号・折り返し・ハイライト・フォント）は Compartment を使って、作り直さずに切り替える。

import { EditorState, Compartment, type Extension } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  Decoration,
  ViewPlugin,
  type DecorationSet,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { getSearchQuery, openSearchPanel, searchKeymap } from "@codemirror/search";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { tags } from "@lezer/highlight";
import type { Settings } from "./settings";
import { lineSelect } from "./lineSelect";
import { listEditing } from "./lists";
import { linkClick } from "./links";
import { frontMatterLineCount } from "./markdown";

const lineNumbersC = new Compartment();
const wrapC = new Compartment();
const highlightC = new Compartment();
const fontC = new Compartment();

/**
 * Markdown 用の色分け。
 * 本文は黒のまま、Markdown の記号（# - 1. > ** ` | --- など）だけを青にする。見出しは行全体を青にする。
 */
const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "#0017c1", fontWeight: "bold" },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, textDecoration: "underline" },
  { tag: tags.url, color: "#626264" },
  { tag: tags.monospace, color: "#a3300c" },
  { tag: [tags.processingInstruction, tags.contentSeparator], color: "#0017c1" },
  { tag: tags.meta, color: "#949497" },
]);

/** 検索パネルなどの表示文言を日本語にする */
const japanesePhrases = EditorState.phrases.of({
  Find: "検索",
  Replace: "置換",
  next: "次へ",
  previous: "前へ",
  all: "すべて選択",
  "match case": "大文字と小文字を区別",
  "by word": "単語単位",
  regexp: "正規表現",
  replace: "置換",
  "replace all": "すべて置換",
  close: "閉じる",
  "current match": "現在の一致",
  "on line": "行目",
  "replaced match on line $": "$ 行目を置換しました",
  "replaced $ matches": "$ 件を置換しました",
  "Go to line": "指定行へ移動",
  go: "移動",
});

/** フォント名を CSS の font-family 用に整える */
function fontFamilyCss(family: string): string {
  const name = family.trim();
  const first = !name ? "" : /[,"']/.test(name) ? `${name}, ` : `"${name}", `;
  return `${first}"BIZ UDGothic", Consolas, monospace`;
}

function fontTheme(settings: Settings): Extension {
  const fontFamily = fontFamilyCss(settings.editorFontFamily);
  return EditorView.theme({
    "&": { fontSize: `${settings.editorFontSize}px` },
    ".cm-content, .cm-gutters": { fontFamily },
  });
}

/** 画面になじむ基本の見た目 */
const baseTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "#fff" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { lineHeight: "1.6" },
  ".cm-content": { padding: "8px 0" },
  ".cm-gutters": { backgroundColor: "#f8f8fb", color: "#949497", borderRight: "1px solid #d8d8db" },
  ".cm-activeLineGutter": { backgroundColor: "#e8f1fe", color: "#1a1a1c" },
  ".cm-line": { padding: "0 12px" },
});

/**
 * 文書の先頭の YAML Front Matter（文書の情報）を、本文と区別できるよう薄い色で表示する。
 * そのままだと「---」が見出しの下線とみなされ、見出しの色になってしまうため。
 */
const frontMatterLine = Decoration.line({ class: "tm-front-matter-line" });
function buildFrontMatter(view: EditorView): DecorationSet {
  const { doc } = view.state;
  const count = frontMatterLineCount(doc.sliceString(0, Math.min(doc.length, 20000)));
  return Decoration.set(Array.from({ length: count }, (_, i) => frontMatterLine.range(doc.line(i + 1).from)));
}
const frontMatterStyle = [
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildFrontMatter(view);
      }
      update(update: { docChanged: boolean; view: EditorView }): void {
        if (update.docChanged) this.decorations = buildFrontMatter(update.view);
      }
    },
    { decorations: (v) => v.decorations },
  ),
  EditorView.theme({
    ".tm-front-matter-line, .tm-front-matter-line *": { color: "#626264 !important", fontWeight: "normal !important" },
  }),
];

/** 行番号と、カーソルのある行の行番号の強調（本文側の行は強調しない。選択範囲と見分けやすくするため） */
function lineNumberExtension(on: boolean): Extension {
  return on ? [lineNumbers(), highlightActiveLineGutter()] : [];
}

export interface EditorCallbacks {
  /** 本文が変更されたとき */
  onChange: () => void;
  /** スクロールしたとき */
  onScroll: () => void;
  /** リンクが Ctrl+クリックされたとき */
  onLinkClick: (href: string) => void;
}

let extensions: Extension[] = [];

function buildExtensions(settings: Settings, callbacks: EditorCallbacks, extraKeys: Extension): Extension[] {
  return [
    extraKeys,
    listEditing, // 箇条書きの番号の繰り上げ・Enter / Shift+Enter・折り返しのぶら下げ
    lineSelect, // 行番号（または本文の左端）のクリック・ドラッグで行全体を選択
    linkClick(callbacks.onLinkClick), // Ctrl+クリックでリンクを開く
    lineNumbersC.of(lineNumberExtension(settings.lineNumbers)),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    markdown({ base: markdownLanguage }), // GitHub 風の記法（表・取り消し線）にも対応
    frontMatterStyle, // 先頭の YAML Front Matter を薄い色にする
    highlightC.of(settings.syntaxHighlight ? syntaxHighlighting(markdownHighlight) : []),
    wrapC.of(settings.lineWrapping ? EditorView.lineWrapping : []),
    fontC.of(fontTheme(settings)),
    baseTheme,
    japanesePhrases,
    EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": "Markdown エディター" }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) callbacks.onChange();
    }),
  ];
}

/**
 * エディターを作る。
 * @param extraKeys ツールバー用のショートカット（Ctrl+B など）。既定のキー割り当てより優先される。
 */
export function createEditor(
  parent: HTMLElement,
  settings: Settings,
  callbacks: EditorCallbacks,
  extraKeys: Extension,
): EditorView {
  extensions = buildExtensions(settings, callbacks, extraKeys);
  const view = new EditorView({ state: EditorState.create({ doc: "", extensions }), parent });
  view.scrollDOM.addEventListener("scroll", callbacks.onScroll, { passive: true });
  return view;
}

/** 設定の変更をエディターに反映する */
export function applyEditorSettings(view: EditorView, settings: Settings): void {
  view.dispatch({
    effects: [
      lineNumbersC.reconfigure(lineNumberExtension(settings.lineNumbers)),
      highlightC.reconfigure(settings.syntaxHighlight ? syntaxHighlighting(markdownHighlight) : []),
      wrapC.reconfigure(settings.lineWrapping ? EditorView.lineWrapping : []),
      fontC.reconfigure(fontTheme(settings)),
    ],
  });
}

/**
 * 本文を丸ごと入れ替える（ファイルを開いた・新規作成したとき）。
 * 元に戻す履歴もリセットされる。現在の設定（Compartment の状態）は引き継ぐ。
 */
export function setText(view: EditorView, text: string): void {
  const current = view.state;
  const fresh = EditorState.create({ doc: text, extensions });
  view.setState(fresh);
  // 設定は Compartment の現在値を引き継ぐ
  view.dispatch({
    effects: [lineNumbersC, highlightC, wrapC, fontC].map((c) => c.reconfigure(c.get(current) ?? [])),
  });
  view.scrollDOM.scrollTop = 0;
}

export function getText(view: EditorView): string {
  return view.state.doc.toString();
}

/**
 * 検索・置換パネルを開く（開いていれば入力欄に移動する）。
 * 置換の場合、検索する文字が決まっていれば（文字を選択しているときなど）置換後の文字の入力欄へ移動する。
 */
export function openFind(view: EditorView, replace: boolean): void {
  openSearchPanel(view);
  if (!replace || !getSearchQuery(view.state).search) return;
  const field = view.dom.querySelector<HTMLInputElement>('.cm-search input[name="replace"]');
  field?.focus();
  field?.select();
}

/** 指定した行（0 始まり）を画面の一番上に表示し、カーソルを移動する */
export function goToLine(view: EditorView, line: number): void {
  const pos = view.state.doc.line(Math.min(line + 1, view.state.doc.lines)).from;
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: "start" }),
  });
  view.focus();
}

/**
 * スクロール連動用に、画面上端に表示されている位置を「行番号（0 始まり・小数）」で返す。
 * 一番下までスクロールしている場合は Infinity を返す。
 */
export function visibleTopLine(view: EditorView): number {
  const scroller = view.scrollDOM;
  if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8 && scroller.scrollTop > 0) {
    return Infinity;
  }
  const block = view.lineBlockAtHeight(scroller.scrollTop);
  const line = view.state.doc.lineAt(block.from).number - 1;
  const fraction = block.height > 0 ? (scroller.scrollTop - block.top) / block.height : 0;
  return line + Math.min(Math.max(fraction, 0), 1);
}
