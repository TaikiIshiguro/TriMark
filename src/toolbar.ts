// 編集ツールバー。
// ボタン操作の結果は、すべて Markdown のテキストとしてエディターに書き込む。

import { EditorSelection, Prec, type Extension } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { open } from "@tauri-apps/plugin-dialog";
import { el, formDialog } from "./dialogs";

// ---------- テキスト操作の部品 ----------

/**
 * 選択範囲を記号で囲む（もう一度押すと外す）。
 * 何も選択していないときは、記号と仮の文字を挿入して仮の文字を選択状態にする。
 */
function toggleWrap(view: EditorView, mark: string, placeholder: string): void {
  const { state } = view;
  const n = mark.length;
  view.dispatch(
    state.changeByRange((range) => {
      const before = state.sliceDoc(range.from - n, range.from);
      const after = state.sliceDoc(range.to, range.to + n);
      // 「*」の場合、「**」（太字）の一部を誤って外さないようにする
      const outer = state.sliceDoc(range.from - n - 1, range.from - n) + state.sliceDoc(range.to + n, range.to + n + 1);
      const alreadyWrapped = before === mark && after === mark && !(n === 1 && outer.includes(mark));

      if (alreadyWrapped) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.from - n, range.to - n),
        };
      }
      if (range.empty) {
        return {
          changes: { from: range.from, insert: mark + placeholder + mark },
          range: EditorSelection.range(range.from + n, range.from + n + placeholder.length),
        };
      }
      return {
        changes: [
          { from: range.from, insert: mark },
          { from: range.to, insert: mark },
        ],
        range: EditorSelection.range(range.from + n, range.to + n),
      };
    }),
  );
  view.focus();
}

/** 選択範囲にかかっている行（行番号の一覧） */
function selectedLines(view: EditorView): number[] {
  const { doc, selection } = view.state;
  const lines = new Set<number>();
  for (const range of selection.ranges) {
    const first = doc.lineAt(range.from).number;
    // 次の行の先頭まで選択している場合、その行は含めない
    let last = doc.lineAt(range.to).number;
    if (last > first && doc.line(last).from === range.to) last--;
    for (let i = first; i <= last; i++) lines.add(i);
  }
  return [...lines].sort((a, b) => a - b);
}

/**
 * 行頭の記号を書き換える。
 * カーソルが行頭にあっても、挿入した記号（「# 」「- 」など）の後ろへ移動させる。
 */
function dispatchLinePrefix(view: EditorView, changes: { from: number; to: number; insert: string }[]): void {
  const changeSet = view.state.changes(changes);
  // assoc = 1: 挿入位置と同じ場所にあるカーソルは、挿入した文字の後ろへ動かす
  view.dispatch({ changes: changeSet, selection: view.state.selection.map(changeSet, 1) });
  view.focus();
}

/** 箇条書き・番号付きリスト・引用など、行頭の記号を付け外しする */
function toggleLinePrefix(view: EditorView, pattern: RegExp, prefix: (index: number) => string, strip?: RegExp): void {
  const { doc } = view.state;
  const lines = selectedLines(view).map((n) => doc.line(n));
  const allHave = lines.every((line) => pattern.test(line.text));
  const changes = lines.map((line, i) => {
    if (allHave) {
      const m = line.text.match(pattern)!;
      return { from: line.from, to: line.from + m[0].length, insert: "" };
    }
    // 別の種類の記号（例: 箇条書き → 番号付き）は置き換える
    const existing = strip ? line.text.match(strip) : null;
    return { from: line.from, to: line.from + (existing ? existing[0].length : 0), insert: prefix(i) };
  });
  dispatchLinePrefix(view, changes);
}

const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** 見出しレベルを設定する（0 なら見出しを解除） */
function setHeading(view: EditorView, level: number): void {
  const { doc } = view.state;
  const changes = selectedLines(view).map((n) => {
    const line = doc.line(n);
    const existing = line.text.match(/^#{1,6}\s*/);
    return {
      from: line.from,
      to: line.from + (existing ? existing[0].length : 0),
      insert: level ? "#".repeat(level) + " " : "",
    };
  });
  dispatchLinePrefix(view, changes);
}

/**
 * 表・水平線などのブロックを、前後に空行を入れて挿入する。
 * @param cursor 挿入後のカーソル位置（block 内の文字位置）。省略時は末尾。
 */
function insertBlock(view: EditorView, block: string, cursor = block.length): void {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  let from: number;
  let prefix: string;
  if (line.text.trim() === "") {
    // 空行ならその行に挿入する
    from = line.from;
    const prev = line.number > 1 ? state.doc.line(line.number - 1).text.trim() : "";
    prefix = prev ? "\n" : "";
  } else {
    from = line.to;
    prefix = "\n\n";
  }
  // 後ろに続く行との間に空行を 1 つ空ける（元からある改行 1 つと合わせて数える）
  const hasNext = line.number < state.doc.lines;
  const nextText = hasNext ? state.doc.line(line.number + 1).text.trim() : "";
  const suffix = !hasNext || nextText ? "\n" : "";
  const to = line.text.trim() === "" ? line.to : from;
  view.dispatch({
    changes: { from, to, insert: prefix + block + suffix },
    selection: { anchor: from + prefix.length + cursor },
    scrollIntoView: true,
  });
  view.focus();
}

/** URL・パスに空白や括弧が含まれる場合は < > で囲む（Markdown の決まり） */
function linkTarget(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url}>` : url;
}

// ---------- 各ボタンの処理 ----------

function bold(view: EditorView): boolean {
  toggleWrap(view, "**", "太字");
  return true;
}

function italic(view: EditorView): boolean {
  toggleWrap(view, "*", "斜体");
  return true;
}

async function insertLink(view: EditorView): Promise<void> {
  const selected = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
  const values = await formDialog({
    title: "リンクの挿入",
    fields: [
      { name: "text", label: "表示する文字", value: selected || "リンク" },
      { name: "url", label: "リンク先（URL）", value: "https://" },
    ],
    okLabel: "挿入",
  });
  if (!values) return view.focus();
  const { from, to } = view.state.selection.main;
  const insert = `[${values.text}](${linkTarget(values.url.trim())})`;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
  view.focus();
}

async function insertImage(view: EditorView, docDir: () => string | null): Promise<void> {
  const dir = docDir();
  const values = await formDialog({
    title: "画像の挿入",
    fields: [
      { name: "alt", label: "画像の説明（代替テキスト）", value: "画像" },
      {
        name: "path",
        label: "画像ファイル",
        value: "",
        browse: async () => {
          const file = await open({
            title: "画像を選択",
            multiple: false,
            directory: false,
            defaultPath: dir ?? undefined,
            filters: [{ name: "画像", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"] }],
          });
          if (!file) return null;
          // 文書と同じフォルダー（またはその下）にある画像は相対パスにする
          if (dir && file.toLowerCase().startsWith(dir.toLowerCase() + "\\")) {
            return file.slice(dir.length + 1).replace(/\\/g, "/");
          }
          return file.replace(/\\/g, "/");
        },
      },
    ],
    note: dir
      ? "プレビューと PDF には、文書と同じフォルダー（またはその中のフォルダー）にある画像だけが表示されます。"
      : "文書を保存すると、文書と同じフォルダーにある画像がプレビューに表示されます。",
    okLabel: "挿入",
  });
  if (!values) return view.focus();
  const { from, to } = view.state.selection.main;
  const insert = `![${values.alt}](${linkTarget(values.path.trim())})`;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
  view.focus();
}

async function insertTable(view: EditorView): Promise<void> {
  const values = await formDialog({
    title: "表の挿入",
    fields: [
      { name: "rows", label: "行数（見出し行を除く）", type: "number", value: "3", min: 1, max: 100 },
      { name: "cols", label: "列数", type: "number", value: "3", min: 1, max: 20 },
    ],
    okLabel: "挿入",
  });
  if (!values) return view.focus();
  const rows = Number(values.rows);
  const cols = Number(values.cols);
  const header = Array.from({ length: cols }, (_, i) => `見出し${i + 1}`);
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...Array.from({ length: rows }, () => `| ${header.map(() => "  ").join(" | ")} |`),
  ];
  insertBlock(view, lines.join("\n"), 2); // 最初の見出しの位置にカーソルを置く
}

function insertCodeBlock(view: EditorView): void {
  const { state } = view;
  const range = state.selection.main;
  if (range.empty) {
    insertBlock(view, "```\n\n```", 4);
    return;
  }
  // 選択した行全体をコードブロックで囲む
  const from = state.doc.lineAt(range.from).from;
  const to = state.doc.lineAt(range.to).to;
  view.dispatch({ changes: { from, to, insert: "```\n" + state.sliceDoc(from, to) + "\n```" } });
  view.focus();
}

/** Ctrl+B（太字）・Ctrl+I（斜体）。既定のキー割り当てより優先する。 */
export const toolbarKeymap: Extension = Prec.high(
  keymap.of([
    { key: "Mod-b", run: bold },
    { key: "Mod-i", run: italic },
  ]),
);

/** ツールバーのボタンを作る */
export function initToolbar(container: HTMLElement, getView: () => EditorView, docDir: () => string | null): void {
  const button = (label: string, title: string, action: (view: EditorView) => unknown, style = "") =>
    el("button", {
      type: "button",
      className: "tool-button",
      innerHTML: style ? `<span style="${style}">${label}</span>` : label,
      title,
      onclick: () => action(getView()),
    });
  const separator = () => el("span", { className: "tool-separator" });

  const heading = el("select", { className: "tool-select", title: "見出し" });
  heading.setAttribute("aria-label", "見出し");
  heading.append(
    el("option", { value: "", textContent: "見出し" }),
    ...[1, 2, 3, 4, 5, 6].map((n) =>
      el("option", { value: String(n), textContent: `見出し ${n}${n === 1 ? "（大）" : n === 6 ? "（小）" : ""}` }),
    ),
    el("option", { value: "0", textContent: "見出しを解除" }),
  );
  heading.addEventListener("change", () => {
    if (heading.value !== "") setHeading(getView(), Number(heading.value));
    heading.value = "";
  });

  container.append(
    heading,
    separator(),
    button("太字", "太字（Ctrl+B）", bold, "font-weight:bold"),
    button("斜体", "斜体（Ctrl+I）", italic, "font-style:italic"),
    button("取り消し線", "取り消し線", (v) => toggleWrap(v, "~~", "取り消し線"), "text-decoration:line-through"),
    button("コード", "インラインコード", (v) => toggleWrap(v, "`", "コード"), "font-family:monospace"),
    separator(),
    button("リンク", "リンクの挿入", insertLink),
    button("画像", "画像の挿入", (v) => insertImage(v, docDir)),
    separator(),
    button("・箇条書き", "箇条書き", (v) => toggleLinePrefix(v, /^\s*[-*+]\s+/, () => "- ", LIST_MARK)),
    button("1. 番号付き", "番号付きリスト", (v) => toggleLinePrefix(v, /^\s*\d+[.)]\s+/, (i) => `${i + 1}. `, LIST_MARK)),
    button("引用", "引用", (v) => toggleLinePrefix(v, /^>\s?/, () => "> ")),
    separator(),
    button("コードブロック", "コードブロック", insertCodeBlock, "font-family:monospace"),
    button("表", "表の挿入", insertTable),
    button("水平線", "水平線", (v) => insertBlock(v, "---")),
  );
}
