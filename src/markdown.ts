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

// ---------- リンク ----------

/** リンクを調べるための markdown-it（表示には使わない） */
const linkParser = createMarkdown(false, false);

/** 見出しの文言から、リンク先として使う名前を作る（GitHub と同じ規則：記号を除き、空白を - にする） */
function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/**
 * 「#見出し」のリンク先の行（0 始まり）を返す。見つからなければ null。
 * 同じ文言の見出しが複数あるときは、2 つ目以降を「見出し-1」「見出し-2」…とする。
 * 見出しに無ければ、本文の HTML に書かれた id（または name）を探す。
 */
export function findAnchorLine(source: string, anchor: string): number | null {
  if (!anchor) return 0;
  const names = new Map<string, number>();
  for (const { text, line } of collectHeadings(linkParser.parse(splitFrontMatter(source).body, {}))) {
    const base = slugify(text);
    let name = base;
    for (let i = 1; names.has(name); i++) name = `${base}-${i}`;
    names.set(name, line);
  }
  const line = names.get(anchor.toLowerCase()) ?? names.get(slugify(anchor));
  if (line !== undefined) return line;

  const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const index = source.search(new RegExp(`<[^<>]*\\s(?:id|name)\\s*=\\s*(["']?)${escaped}\\1[\\s/>]`));
  return index < 0 ? null : source.slice(0, index).split("\n").length - 1;
}

/** 1 行の中に、そのまま書かれたアドレス（https://... など）を探す */
export function findBareLinks(text: string): { from: number; to: number; url: string }[] {
  return (linkParser.linkify.match(text) ?? []).map((m) => ({ from: m.index, to: m.lastIndex, url: m.url }));
}

/** Markdown のアドレスに含まれる「\\(」や「&amp;」を元の文字に戻す */
export function unescapeMarkdown(text: string): string {
  return linkParser.utils.unescapeAll(text);
}

/** 文書内の HTML から取り除く要素（外部読み込み・画面遷移・フォーム送信につながるもの） */
const FORBID_TAGS = ["base", "link", "meta", "iframe", "frame", "frameset", "object", "embed", "form", "portal"];

// ---------- YAML Front Matter ----------
//
// 文書の先頭が「---」の行で始まり、次の「---」（または「...」）の行までが YAML Front Matter。
// 文書の情報（タイトル・作成者・日付など）を書く場所で、本文ではないので、プレビューでは表にして表示する。
// YAML の解析ライブラリは使わず、「キー: 値」の行を項目として並べるだけにしている。
// 値が複数行（リストなど）の場合は、その行をそのまま表示する。
// 「キー: 値」の形になっていないものは Front Matter とみなさず、通常の Markdown として表示する。

const FRONT_MATTER = /^---[ \t]*\n([\s\S]*?)\n?(?:---|\.\.\.)[ \t]*(?:\n|$)/;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** 前後の引用符を外す（'値' や "値" と書かれた 1 行の値） */
function unquote(value: string): string {
  const m = value.match(/^(["'])(.*)\1$/);
  return m ? m[2] : value;
}

/** Front Matter の中身を「キーと値」の一覧にする。キーで始まらない行があれば null。 */
function parseFrontMatter(body: string): { key: string; value: string }[] | null {
  const entries: { key: string; lines: string[] }[] = [];
  for (const line of body.split("\n")) {
    if (line.trim() === "" || /^\s*#/.test(line)) {
      entries.at(-1)?.lines.push(line);
      continue;
    }
    const m = line.match(/^([^\s#:-][^:]*):(?:\s+(.*))?$/);
    if (m) {
      entries.push({ key: m[1].trim(), lines: m[2] ? [m[2]] : [] });
    } else if (/^\s/.test(line) || line.startsWith("- ")) {
      if (!entries.length) return null;
      entries.at(-1)!.lines.push(line); // 前の項目の続き（リストや複数行の値）
    } else {
      return null;
    }
  }
  return entries.map(({ key, lines }) => {
    // 末尾の空行・コメントは表示しない
    while (lines.length && (lines.at(-1)!.trim() === "" || /^\s*#/.test(lines.at(-1)!))) lines.pop();
    const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)![0].length), Infinity);
    const value = lines.length === 1 ? unquote(lines[0].trim()) : lines.map((l) => l.slice(indent)).join("\n");
    return { key, value };
  });
}

/** Front Matter を表示用の HTML（表）にする */
function frontMatterHtml(entries: { key: string; value: string }[], sourceLines: boolean): string {
  const attr = sourceLines ? ' data-line="0"' : "";
  const rows = entries
    .map(({ key, value }) => `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join("");
  return `<div class="tm-front-matter"${attr}><table><tbody>${rows}</tbody></table></div>`;
}

/**
 * 文書の先頭の Front Matter を取り出す。
 * 「キー: 値」の形になっていない場合は Front Matter とみなさない（水平線で始まる文書をそのまま表示するため）。
 * 本文は Front Matter の部分を同じ行数の空行に置き換えて返す（行番号を変えないため）。
 */
function splitFrontMatter(source: string): { front: { key: string; value: string }[] | null; body: string } {
  const text = source.replace(/^\uFEFF/, "");
  const m = text.match(FRONT_MATTER);
  const entries = m ? parseFrontMatter(m[1]) : null;
  if (!m || !entries?.length) return { front: null, body: source };
  const lineCount = frontMatterLineCount(text);
  return { front: entries, body: "\n".repeat(lineCount) + text.slice(m[0].length) };
}

/**
 * 文書の先頭にある Front Matter の行数を返す（無ければ 0）。エディターで薄い色にするために使う。
 * プレビューと同じ条件（「キー: 値」の形であること）で判断する。
 */
export function frontMatterLineCount(source: string): number {
  const m = source.replace(/^\uFEFF/, "").match(FRONT_MATTER);
  if (!m || !parseFrontMatter(m[1])?.length) return 0;
  return m[0].split("\n").length - (m[0].endsWith("\n") ? 1 : 0);
}

// ---------- 変換 ----------

/**
 * Markdown を変換し、無害化した HTML 文字列と見出し一覧を返す。
 * @param sourceLines Front Matter の表示にも data-line 属性を付けるか（プレビューのみ）
 */
export function renderMarkdown(
  md: MarkdownItInstance,
  source: string,
  sourceLines = false,
): { html: string; headings: Heading[] } {
  const { front, body } = splitFrontMatter(source);
  const tokens = md.parse(body, {});
  const raw = (front !== null ? frontMatterHtml(front, sourceLines) : "") + md.renderer.render(tokens, md.options, {});
  const html = DOMPurify.sanitize(raw, { FORBID_TAGS, FORBID_ATTR: ["srcset", "ping"] });
  return { html, headings: collectHeadings(tokens) };
}
