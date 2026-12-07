// Markdown → HTML 変換（markdown-it）と、HTML の無害化（DOMPurify）。

import MarkdownIt from "markdown-it";
import type { MarkdownIt as MarkdownItInstance, Token } from "markdown-it";
import DOMPurify from "dompurify";

/** アウトライン用の見出し情報 */
export interface Heading {
  level: number;
  text: string;
  /** 見出しのある行（0 始まり） */
  line: number;
}

/**
 * markdown-it を作る。
 * @param hardBreaks 単独の改行を <br> にするか
 * @param sourceLines プレビューのスクロール連動用に、各ブロックへ元の行番号（data-line）を付けるか
 */
export function createMarkdown(hardBreaks: boolean, sourceLines: boolean): MarkdownItInstance {
  const md = new MarkdownIt({
    html: true, // 本文中の HTML を許可（後で DOMPurify で無害化する）
    breaks: hardBreaks,
    linkify: true,
  });
  if (sourceLines) {
    md.core.ruler.push("source_line", (state) => {
      for (const token of state.tokens) {
        if (token.map && token.block && token.nesting >= 0) {
          token.attrSet("data-line", String(token.map[0]));
        }
      }
    });
  }
  return md;
}

/** トークン列から見出しを取り出す（コードブロック内の # は含まれない） */
function collectHeadings(tokens: Token[]): Heading[] {
  const headings: Heading[] = [];
  tokens.forEach((token, i) => {
    if (token.type !== "heading_open" || !token.map) return;
    const inline = tokens[i + 1];
    const text = (inline?.children ?? [])
      .filter((t) => t.type === "text" || t.type === "code_inline")
      .map((t) => t.content)
      .join("");
    headings.push({ level: Number(token.tag.slice(1)), text: text || "（無題の見出し）", line: token.map[0] });
  });
  return headings;
}

/** 文書内の HTML から取り除く要素（外部読み込み・画面遷移・フォーム送信につながるもの） */
const FORBID_TAGS = ["base", "link", "meta", "iframe", "frame", "frameset", "object", "embed", "form", "portal"];

/** Markdown を変換し、無害化した HTML 文字列と見出し一覧を返す */
export function renderMarkdown(md: MarkdownItInstance, source: string): { html: string; headings: Heading[] } {
  const tokens = md.parse(source, {});
  const raw = md.renderer.render(tokens, md.options, {});
  const html = DOMPurify.sanitize(raw, { FORBID_TAGS, FORBID_ATTR: ["srcset", "ping"] });
  return { html, headings: collectHeadings(tokens) };
}
