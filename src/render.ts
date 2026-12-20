// Markdown 文書を「表示・出力できる HTML」にするまでの共通処理。
// プレビュー・HTML 出力・PDF 出力のすべてがこの処理を使う。
//
//   Markdown → markdown-it で HTML に変換 → DOMPurify で無害化
//   → Mermaid を SVG に置換 → 画像の扱いを決める（埋め込み／そのまま／代替表示）

import { invoke } from "@tauri-apps/api/core";
import type { MarkdownIt } from "markdown-it";
import { createMarkdown, renderMarkdown, type Heading } from "./markdown";
import { renderMermaidBlocks } from "./mermaid";
import defaultPreviewCss from "./styles/preview.css?raw";

export interface RenderOptions {
  hardBreaks: boolean;
  /** スクロール連動用の data-line 属性を付けるか（プレビューのみ） */
  sourceLines: boolean;
  /**
   * 画像の扱い
   * - "embed": ローカル画像を data URL として埋め込み、外部画像は代替表示（プレビュー・PDF）
   * - "keep":  画像のパスをそのまま残す（HTML 出力）
   */
  images: "embed" | "keep";
  /** 開いている Markdown ファイルのフォルダー（未保存なら null） */
  baseDir: string | null;
}

/** プレビュー・出力に常に含める補助スタイル（Mermaid 図や代替表示用） */
export const INTERNAL_CSS = `
.tm-mermaid { margin: 0 0 1em; text-align: center; }
.tm-mermaid svg { max-width: 100%; height: auto; }
.tm-mermaid-error { padding: 8px 12px; border: 1px solid #ec0000; border-radius: 4px; color: #ec0000; background: #fdeeee; white-space: pre-wrap; text-align: left; font-size: 0.85em; }
.tm-front-matter { margin: 0 0 1.5em; padding: 8px 12px; border: 1px solid #d8d8db; border-radius: 8px; background: #f8f8fb; font-size: 0.9em; }
.tm-front-matter table { width: 100%; margin: 0; border: none; border-collapse: collapse; background: transparent; }
.tm-front-matter th, .tm-front-matter td { padding: 4px 8px; border: none; border-bottom: 1px solid #e8e8eb; background: transparent; text-align: left; vertical-align: top; }
.tm-front-matter tr:last-child th, .tm-front-matter tr:last-child td { border-bottom: none; }
.tm-front-matter th { width: 1%; white-space: nowrap; color: #626264; font-weight: bold; }
.tm-front-matter td { white-space: pre-wrap; overflow-wrap: anywhere; }
.tm-image-placeholder { display: inline-block; padding: 4px 10px; border: 1px dashed #949497; border-radius: 4px; color: #626264; background: #f8f8fb; font-size: 0.85em; }
`;

const markdownCache = new Map<string, MarkdownIt>();
function getMarkdown(hardBreaks: boolean, sourceLines: boolean): MarkdownIt {
  const key = `${hardBreaks}-${sourceLines}`;
  let md = markdownCache.get(key);
  if (!md) {
    md = createMarkdown(hardBreaks, sourceLines);
    markdownCache.set(key, md);
  }
  return md;
}

/** 画像の data URL キャッシュ（キー: フォルダー + パス） */
const imageCache = new Map<string, Promise<string | null>>();

/** 画像ファイルが変更された場合に備え、保存・ファイルを開いたときにキャッシュを捨てる */
export function clearImageCache(): void {
  imageCache.clear();
}

function loadImage(baseDir: string, src: string): Promise<string | null> {
  const key = `${baseDir}|${src}`;
  let p = imageCache.get(key);
  if (!p) {
    p = invoke<string>("read_image_data_url", { baseDir, src }).catch(() => null);
    imageCache.set(key, p);
  }
  return p;
}

function placeholder(doc: Document, text: string): HTMLElement {
  const span = doc.createElement("span");
  span.className = "tm-image-placeholder";
  span.textContent = text;
  return span;
}

/** 画像をプレビュー・PDF 用に処理する（ローカル画像は埋め込み、外部画像は代替表示） */
async function embedImages(doc: Document, baseDir: string | null): Promise<void> {
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    const src = img.getAttribute("src") ?? "";
    const alt = img.getAttribute("alt") ?? "";
    if (/^data:image\//i.test(src)) continue;

    // http: などのスキームがあるもの、// で始まるものは外部の画像
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) {
      img.replaceWith(placeholder(doc, `［外部の画像は表示しません］${alt}`));
      continue;
    }
    if (!baseDir) {
      img.replaceWith(placeholder(doc, `［文書を保存すると画像が表示されます］${alt}`));
      continue;
    }
    let path = src.split(/[?#]/)[0];
    try {
      path = decodeURI(path); // markdown-it が %エンコードした日本語のファイル名を戻す
    } catch {
      /* そのまま使う */
    }
    const dataUrl = await loadImage(baseDir, path);
    if (dataUrl) {
      img.setAttribute("src", dataUrl);
    } else {
      img.replaceWith(placeholder(doc, `［画像を表示できません: ${path}］${alt}`));
    }
  }
}

/** Markdown を表示・出力用の HTML（本文部分）に変換する */
export async function renderDocument(
  source: string,
  options: RenderOptions,
): Promise<{ html: string; headings: Heading[] }> {
  const { html, headings } = renderMarkdown(
    getMarkdown(options.hardBreaks, options.sourceLines),
    source,
    options.sourceLines,
  );

  // DOMParser で作った文書は画面に表示されず、画像なども読み込まれない
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  await renderMermaidBlocks(doc);
  if (options.images === "embed") {
    await embedImages(doc, options.baseDir);
  }
  return { html: doc.body.innerHTML, headings };
}

/** 設定に応じたプレビュー用 CSS を返す（読み込めない場合は標準の CSS） */
export async function loadPreviewCss(path: string): Promise<{ css: string; error?: string }> {
  if (!path) return { css: defaultPreviewCss };
  try {
    return { css: await invoke<string>("read_text_file", { path }) };
  } catch (e) {
    return { css: defaultPreviewCss, error: `CSS を読み込めないため標準の表示を使います: ${e}` };
  }
}
