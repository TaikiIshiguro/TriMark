// 画面の境目（スプリッター）をドラッグして、アウトライン・エディター・プレビューの幅を変える。
// 幅は保存しない（起動するたびに初期の幅に戻る）。

/** アウトラインの最小幅（px）と、ウィンドウ幅に対する最大の割合 */
const OUTLINE_MIN = 140;
const OUTLINE_MAX_RATIO = 0.5;
/** エディターとプレビューの比率の下限・上限 */
const RATIO_MIN = 0.15;
const RATIO_MAX = 0.85;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** スプリッターをドラッグしている間、マウスの横位置（clientX）を onMove に渡す */
function makeDraggable(splitter: HTMLElement, onMove: (x: number) => void): void {
  splitter.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    splitter.setPointerCapture(e.pointerId);
    // ドラッグ中はプレビュー（iframe）がマウスを奪わないようにする
    document.body.classList.add("resizing");
    const move = (ev: PointerEvent) => onMove(ev.clientX);
    const end = () => {
      document.body.classList.remove("resizing");
      splitter.removeEventListener("pointermove", move);
    };
    splitter.addEventListener("pointermove", move);
    splitter.addEventListener("lostpointercapture", end, { once: true });
  });
}

export function initSplitters(
  outline: HTMLElement,
  editor: HTMLElement,
  preview: HTMLElement,
  outlineSplitter: HTMLElement,
  previewSplitter: HTMLElement,
): void {
  // アウトラインの幅（px）
  makeDraggable(outlineSplitter, (x) => {
    const width = clamp(x - outline.getBoundingClientRect().left, OUTLINE_MIN, window.innerWidth * OUTLINE_MAX_RATIO);
    outline.style.flexBasis = `${width}px`;
  });

  // エディターとプレビューの比率（ウィンドウの大きさを変えても比率が保たれる）
  makeDraggable(previewSplitter, (x) => {
    const left = editor.getBoundingClientRect().left;
    const total = editor.offsetWidth + preview.offsetWidth;
    const ratio = clamp((x - left) / total, RATIO_MIN, RATIO_MAX);
    editor.style.flexGrow = String(ratio);
    preview.style.flexGrow = String(1 - ratio);
  });
}
