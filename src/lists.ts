// 箇条書き・番号付きリストの編集を助ける機能（エディター）。
//
// - 番号付きリストの途中の項目を消したとき、後ろの項目の番号を繰り上げる。
// - 「- 」の直後（項目の文字の前）で Enter を押したとき、元の行の「- 」の空白が消えないようにする。
// - Shift+Enter で、項目の中で改行する（次の行を項目の文字の先頭にそろえる）。
// - 項目が折り返して 2 行目以降になったとき、項目の文字の先頭にそろえて表示する（ぶら下げ）。
//
// どの機能も、結果は Markdown のテキストとしてエディターに書き込む（表示のぶら下げを除く）。

import { EditorSelection, EditorState, Prec, RangeSetBuilder, type ChangeSpec, type Extension, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

// ---------- 番号付きリストの読み取り ----------

/** 番号付きリストの項目（例: 「  12. 」） */
interface OrderedItem {
  /** 行頭の空白の長さ */
  indent: number;
  num: number;
  /** 番号の後ろの記号（「.」または「)」） */
  delim: string;
  /** 行内での番号の位置 */
  numFrom: number;
  numTo: number;
}

const ORDERED = /^([ \t]*)(\d{1,9})([.)])( +|$)/;

function orderedItem(text: string): OrderedItem | null {
  const m = text.match(ORDERED);
  if (!m) return null;
  const indent = m[1].length;
  return { indent, num: Number(m[2]), delim: m[3], numFrom: indent, numTo: indent + m[2].length };
}

function leadingSpaces(text: string): number {
  return text.match(/^[ \t]*/)![0].length;
}

/**
 * 同じ階層の、前（step = -1）または次（step = 1）の項目の行番号を探す。
 * 空行と、より深く字下げされた行（項目の続きや入れ子のリスト）は飛ばす。
 */
function siblingLine(doc: Text, lineNo: number, indent: number, delim: string, step: 1 | -1): number | null {
  for (let n = lineNo + step; n >= 1 && n <= doc.lines; n += step) {
    const text = doc.line(n).text;
    if (text.trim() === "") continue;
    const spaces = leadingSpaces(text);
    if (spaces > indent) continue;
    if (spaces < indent) return null;
    const item = orderedItem(text);
    return item && item.delim === delim ? n : null;
  }
  return null;
}

/**
 * lineNo 行の項目から後ろを、firstNumber から順に番号を振り直す変更を作る。
 * 元の番号が連番になっている間だけ続ける（意図して番号を飛ばしている箇所は変えない）。
 */
function renumberChanges(doc: Text, lineNo: number, firstNumber: number): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  let n: number | null = lineNo;
  let expected = firstNumber;
  let previousOriginal: number | null = null;
  while (n !== null) {
    const line = doc.line(n);
    const item = orderedItem(line.text)!;
    if (previousOriginal !== null && item.num !== previousOriginal + 1) break;
    if (item.num !== expected) {
      changes.push({ from: line.from + item.numFrom, to: line.from + item.numTo, insert: String(expected) });
    }
    previousOriginal = item.num;
    expected++;
    n = siblingLine(doc, n, item.indent, item.delim, 1);
  }
  return changes;
}

/**
 * 項目を消した結果、lineNo 行の項目の番号が前の項目より 2 以上大きくなっていれば、
 * そこから後ろの番号を繰り上げる変更を作る。
 */
function closeGapAt(doc: Text, lineNo: number): ChangeSpec[] {
  const item = orderedItem(doc.line(lineNo).text);
  if (!item) return [];
  const prevNo = siblingLine(doc, lineNo, item.indent, item.delim, -1);
  if (prevNo === null) return [];
  const prev = orderedItem(doc.line(prevNo).text)!;
  if (item.num <= prev.num + 1) return [];
  return renumberChanges(doc, lineNo, prev.num + 1);
}

/** 文字を消す操作のあとに、番号付きリストの番号を繰り上げる */
const renumberAfterDelete = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(tr.isUserEvent("delete") || tr.isUserEvent("input") || tr.isUserEvent("move"))) return tr;
  let deleted = false;
  tr.changes.iterChangedRanges((fromA, toA) => {
    if (toA > fromA) deleted = true;
  });
  if (!deleted) return tr;

  const doc = tr.newDoc;
  // 同じ番号を二重に書き換えないよう、位置で重複を除く
  const changes = new Map<number, ChangeSpec>();
  const add = (list: ChangeSpec[]) => list.forEach((c) => changes.set((c as { from: number }).from, c));
  tr.changes.iterChangedRanges((_fromA, _toA, _fromB, toB) => {
    const lineNo = doc.lineAt(toB).number;
    const here = closeGapAt(doc, lineNo);
    if (here.length) return add(here);
    // 変更した行の番号が正しければ、その次の項目も確認する（複数の項目にまたがって消した場合）
    const item = orderedItem(doc.line(lineNo).text);
    const next = item ? siblingLine(doc, lineNo, item.indent, item.delim, 1) : lineNo < doc.lines ? lineNo + 1 : null;
    if (next !== null) add(closeGapAt(doc, next));
  });
  if (!changes.size) return tr;
  return [tr, { changes: [...changes.values()], sequential: true }];
});

// ---------- Enter / Shift+Enter ----------

/** 箇条書き・番号付きリストの記号（行頭の空白・記号・空白・チェックボックスまで） */
const LIST_MARK = /^([ \t]*)([-*+]|\d{1,9}[.)])( +)(\[[ xX]\] +)?/;

/**
 * 「- 」の直後（項目の文字の前）で Enter を押したときの処理。
 * 標準の処理はカーソルの前の空白を消すため、元の行が「-」だけになり箇条書きでなくなってしまう。
 * ここでは元の行を空の項目として残し、文字は次の項目へ送る。
 */
function enterAfterListMark(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  if (state.selection.ranges.length !== 1 || !range.empty) return false;
  const line = state.doc.lineAt(range.head);
  const m = line.text.match(LIST_MARK);
  if (!m || range.head !== line.from + m[0].length || line.text.length === m[0].length) return false;

  const [, indent, mark, space, task] = m;
  const ordered = mark.match(/^(\d+)([.)])$/);
  const nextMark = ordered ? `${Number(ordered[1]) + 1}${ordered[2]}` : mark;
  const insert = "\n" + indent + nextMark + space + (task ? "[ ] " : "");
  const first = state.changes({ from: range.head, insert });

  // 番号付きリストなら、送った項目より後ろの番号も 1 つずつ増やす
  let renumber: ChangeSpec[] = [];
  if (ordered) {
    const doc = first.apply(state.doc);
    const item = orderedItem(doc.line(line.number + 1).text)!;
    const next = siblingLine(doc, line.number + 1, item.indent, item.delim, 1);
    if (next !== null) renumber = renumberChanges(doc, next, item.num + 1);
  }
  view.dispatch(
    state.update(
      { changes: first, selection: { anchor: range.head + insert.length }, scrollIntoView: true, userEvent: "input" },
      { changes: renumber, sequential: true },
    ),
  );
  return true;
}

/**
 * Shift+Enter: 項目の中で改行する。次の行は項目の文字の先頭にそろえて字下げする。
 * リストの外では、今の行の字下げをそのまま引き継ぐ。
 */
function newlineInListItem(view: EditorView): boolean {
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const line = state.doc.lineAt(range.from);
      const m = line.text.match(LIST_MARK);
      const indent = m ? m[1] + " ".repeat(m[0].length - m[1].length) : line.text.match(/^[ \t]*/)![0];
      const insert = "\n" + indent;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.cursor(range.from + insert.length),
      };
    }),
    { scrollIntoView: true, userEvent: "input" },
  );
  return true;
}

// ---------- 折り返したときのぶら下げ表示 ----------

/** 行頭の空白とリストの記号の幅（半角何文字分か）。タブはタブ幅に合わせて数える。 */
function hangingWidth(text: string, tabSize: number): number {
  const m = text.match(LIST_MARK) ?? text.match(/^[ \t]*/)!;
  let column = 0;
  for (const ch of m[0]) column = ch === "\t" ? column + tabSize - (column % tabSize) : column + 1;
  return column;
}

/** 行ごとの表示（ぶら下げ）の装飾は、幅ごとに使い回す */
const hangingCache = new Map<number, Decoration>();
function hangingDecoration(width: number): Decoration {
  let deco = hangingCache.get(width);
  if (!deco) {
    // .cm-line の左余白（12px）に、記号の幅を足して、1 行目だけその分を戻す
    deco = Decoration.line({ attributes: { style: `padding-left: calc(12px + ${width}ch); text-indent: -${width}ch` } });
    hangingCache.set(width, deco);
  }
  return deco;
}

function buildHanging(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc, tabSize } = view.state;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      const width = hangingWidth(line.text, tabSize);
      // 記号だけの行や空行は対象外（文字が無いので折り返さない）
      if (width > 0 && line.text.length > width) builder.add(line.from, line.from, hangingDecoration(width));
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const hangingIndent = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildHanging(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) this.decorations = buildHanging(update.view);
    }
  },
  { decorations: (v) => v.decorations },
);

// ---------- まとめ ----------

export const listEditing: Extension = [
  renumberAfterDelete,
  hangingIndent,
  // Markdown 標準の Enter の処理（リストの継続）より先に確認する
  Prec.highest(
    keymap.of([
      { key: "Enter", run: enterAfterListMark },
      { key: "Shift-Enter", run: newlineInListItem },
    ]),
  ),
];
