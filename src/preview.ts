// HTML プレビュー（右ペイン）。
//
// 安全のため、プレビューは sandbox 属性付きの iframe に表示する:
// - スクリプトは一切実行されない（sandbox に allow-scripts を付けていない）
// - CSP で外部への通信（画像・CSS・フォントの読み込みなど）を禁止する
// - リンクのクリックによる画面遷移はこちらで止める
// allow-same-origin により、親画面からはスクロール位置の操作や内容の差し替えができる。

import { INTERNAL_CSS } from "./render";

const PREVIEW_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";

let frame: HTMLIFrameElement;
let ready: Promise<void>;

export interface PreviewHooks {
  /** プレビュー内でのキー入力（Ctrl+S などをアプリ全体のショートカットとして扱う） */
  onKeyDown: (e: KeyboardEvent) => void;
  /** 外部リンクがクリックされたとき */
  onLinkClick: (href: string) => void;
}

export function initPreview(iframe: HTMLIFrameElement, hooks: PreviewHooks): void {
  frame = iframe;
  ready = new Promise((resolve) => {
    iframe.addEventListener(
      "load",
      () => {
        const doc = iframe.contentDocument!;
        doc.addEventListener("keydown", hooks.onKeyDown, true);
        // 右クリックメニュー（「戻る」「再読み込み」など）は出さない
        doc.addEventListener("contextmenu", (e) => e.preventDefault());
        doc.addEventListener("click", (e) => {
          const a = (e.target as Element).closest?.("a");
          if (!a) return;
          e.preventDefault();
          const href = a.getAttribute("href") ?? "";
          if (href.startsWith("#")) {
            const id = decodeURIComponent(href.slice(1));
            doc.getElementById(id)?.scrollIntoView();
          } else {
            hooks.onLinkClick(href);
          }
        });
        resolve();
      },
      { once: true },
    );
  });
  iframe.srcdoc = `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">
<style id="tm-user-css"></style>
<style>${INTERNAL_CSS} body { margin: 0; }</style>
</head><body><article class="markdown-body" id="tm-content"></article></body></html>`;
}

/** プレビューに適用する CSS を変更する */
export async function setPreviewCss(css: string): Promise<void> {
  await ready;
  frame.contentDocument!.getElementById("tm-user-css")!.textContent = css;
}

/** プレビューの内容を更新する（html は無害化済みであること） */
export async function setPreviewHtml(html: string): Promise<void> {
  await ready;
  frame.contentDocument!.getElementById("tm-content")!.innerHTML = html;
}

/**
 * エディターの行（0 始まり・小数）に対応する位置までプレビューをスクロールする。
 * 各ブロックに付けた data-line 属性をもとに、前後のブロックの間を補間する。
 */
export function scrollPreviewToLine(line: number): void {
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) return;

  if (line === Infinity) {
    win.scrollTo(0, doc.documentElement.scrollHeight);
    return;
  }

  let prev: { line: number; top: number } | null = null;
  let next: { line: number; top: number } | null = null;
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-line]"))) {
    const l = Number(el.dataset.line);
    const top = el.getBoundingClientRect().top + win.scrollY;
    if (l <= line) {
      prev = { line: l, top };
    } else {
      next = { line: l, top };
      break;
    }
  }

  let target = 0;
  if (prev && next) {
    target = prev.top + ((next.top - prev.top) * (line - prev.line)) / (next.line - prev.line);
  } else if (prev) {
    target = prev.top;
  }
  win.scrollTo(0, Math.max(0, target - 8));
}
