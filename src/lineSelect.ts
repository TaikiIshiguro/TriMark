// 行全体の選択（エディター）。
//
// - 行番号をクリックすると、その行全体（行末の改行を含む）を選択する。
// - 行番号の上をドラッグすると、複数の行をまとめて選択する。Shift を押しながらのクリックで範囲を広げる。
// - 行番号を表示していないときでも、本文の左端（行頭の手前の余白）で同じ操作ができる。
//   この場所にマウスを合わせると、右上向きの矢印カーソルに変わる（Word と同じ操作感）。

import { EditorSelection, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";

/** 本文の左端から、この幅（px）までを「行を選択する場所」とする（.cm-line の左余白 12px の内側） */
const ZONE_WIDTH = 10;

/** 右上向きの矢印カーソル（data URL の SVG。外部通信は発生しない） */
const ARROW_CURSOR =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='20'%3E" +
  "%3Cpath d='M15 1 L15 16 L11.5 12.5 L9 18.5 L6.8 17.6 L9.3 11.6 L4.5 11.6 Z' fill='white' stroke='black' " +
  "stroke-width='1' stroke-linejoin='round'/%3E%3C/svg%3E\") 15 1, default";

/** マウスの縦位置にある行（1 始まりの行番号） */
function lineAtY(view: EditorView, clientY: number): number {
  const block = view.lineBlockAtHeight(clientY - view.documentTop);
  return view.state.doc.lineAt(block.from).number;
}

/** anchorLine 行から headLine 行までを、行末の改行も含めて選択する */
function selectLines(view: EditorView, anchorLine: number, headLine: number): void {
  const { doc } = view.state;
  const first = doc.line(Math.min(anchorLine, headLine));
  const last = doc.line(Math.max(anchorLine, headLine));
  // 最後の行の改行まで含める（文書の最終行には改行が無いので、文書の末尾まで）
  const end = last.number < doc.lines ? last.to + 1 : last.to;
  const selection =
    headLine >= anchorLine ? EditorSelection.single(first.from, end) : EditorSelection.single(end, first.from);
  view.dispatch({ selection, scrollIntoView: true, userEvent: "select.pointer" });
}

const lineSelectPlugin = ViewPlugin.fromClass(
  class {
    /** 選択を始めた行（Shift+クリックで範囲を広げるときの起点にもなる） */
    anchorLine = 0;

    constructor(readonly view: EditorView) {
      // CodeMirror 自身の選択処理より先に受け取るため、キャプチャー段階で登録する
      view.scrollDOM.addEventListener("mousedown", this.onMouseDown, true);
      view.scrollDOM.addEventListener("mousemove", this.onHover);
      view.scrollDOM.addEventListener("mouseleave", this.onLeave);
    }

    destroy(): void {
      this.view.scrollDOM.removeEventListener("mousedown", this.onMouseDown, true);
      this.view.scrollDOM.removeEventListener("mousemove", this.onHover);
      this.view.scrollDOM.removeEventListener("mouseleave", this.onLeave);
      this.view.dom.classList.remove("tm-line-zone");
    }

    /** 行を選択する場所（行番号、または本文の左端）か */
    inZone(e: MouseEvent): boolean {
      const target = e.target as Element | null;
      if (target?.closest(".cm-lineNumbers")) return true;
      if (!target?.closest(".cm-content")) return false;
      const left = this.view.contentDOM.getBoundingClientRect().left;
      return e.clientX >= left && e.clientX < left + ZONE_WIDTH;
    }

    onHover = (e: MouseEvent): void => {
      if (e.buttons) return; // ドラッグ中はカーソルを変えない
      this.view.dom.classList.toggle("tm-line-zone", this.inZone(e));
    };

    onLeave = (): void => {
      this.view.dom.classList.remove("tm-line-zone");
    };

    onMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0 || !this.inZone(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const view = this.view;
      view.focus();

      const line = lineAtY(view, e.clientY);
      if (e.shiftKey && this.anchorLine && this.anchorLine <= view.state.doc.lines) {
        selectLines(view, this.anchorLine, line); // 前回の起点から範囲を広げる
      } else {
        this.anchorLine = line;
        selectLines(view, line, line);
      }
      const anchor = this.anchorLine;

      // ドラッグで複数行を選択する
      let lastLine = line;
      const onMove = (ev: MouseEvent) => {
        // 画面の上下の端より外へドラッグしたら、その方向へスクロールする
        const rect = view.scrollDOM.getBoundingClientRect();
        if (ev.clientY < rect.top) view.scrollDOM.scrollTop -= 20;
        else if (ev.clientY > rect.bottom) view.scrollDOM.scrollTop += 20;
        const y = Math.min(Math.max(ev.clientY, rect.top + 1), rect.bottom - 1);
        const current = lineAtY(view, y);
        if (current !== lastLine) {
          lastLine = current;
          selectLines(view, anchor, current);
        }
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };
  },
);

/** 行を選択する場所のカーソル */
const lineSelectTheme = EditorView.theme({
  ".cm-lineNumbers": { cursor: ARROW_CURSOR },
  "&.tm-line-zone .cm-content": { cursor: ARROW_CURSOR },
});

export const lineSelect: Extension = [lineSelectPlugin, lineSelectTheme];
