// Markdown エディター（CodeMirror 6）。
// 設定（行番号・折り返し・ハイライト・フォント）は Compartment を使って、作り直さずに切り替える。

import { EditorState, Compartment, type Extension } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { tags } from "@lezer/highlight";
import type { Settings } from "./settings";

const lineNumbersC = new Compartment();
const wrapC = new Compartment();
const highlightC = new Compartment();
const fontC = new Compartment();

/** Markdown 用の色分け（記号は灰色、見出しは青で太字 など） */
const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "#0017c1", fontWeight: "bold" },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: "#0017c1", textDecoration: "underline" },
  { tag: tags.url, color: "#626264" },
  { tag: tags.monospace, color: "#a3300c" },
  { tag: tags.quote, color: "#4d4d4d" },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: "#949497" },
  { tag: tags.list, color: "#0017c1" },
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
  ".cm-activeLine": { backgroundColor: "#f3f7fe" },
  ".cm-activeLineGutter": { backgroundColor: "#e8f1fe", color: "#1a1a1c" },
  ".cm-line": { padding: "0 12px" },
});

function lineNumberExtension(on: boolean): Extension {
  return on ? [lineNumbers(), highlightActiveLineGutter()] : [];
}

export interface EditorCallbacks {
  /** 本文が変更されたとき */
  onChange: () => void;
  /** スクロールしたとき */
  onScroll: () => void;
}

let extensions: Extension[] = [];

function buildExtensions(settings: Settings, callbacks: EditorCallbacks, extraKeys: Extension): Extension[] {
  return [
    extraKeys,
    lineNumbersC.of(lineNumberExtension(settings.lineNumbers)),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    highlightActiveLine(),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    markdown({ base: markdownLanguage }), // GitHub 風の記法（表・取り消し線）にも対応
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
