// Mermaid 図のレンダリング。
// Mermaid はファイルサイズが大きいため、Mermaid のコードブロックがあるときだけ読み込む。
// ライブラリはアプリ本体に内包されており、外部（CDN）からは読み込まない。

type Mermaid = typeof import("mermaid").default;

let mermaidPromise: Promise<Mermaid> | null = null;
let counter = 0;

/** 描画結果のキャッシュ（同じ図を毎回描き直さないため） */
const cache = new Map<string, string>();
const CACHE_LIMIT = 200;

function loadMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict", // 図の中のスクリプトやクリック動作を無効にする
      theme: "default",
      fontFamily: '"Yu Gothic", "Meiryo", sans-serif',
    });
    return mermaid;
  });
  return mermaidPromise;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** 1 つの図を SVG 文字列にする。失敗した場合はエラー表示用の HTML を返す。 */
async function renderOne(source: string): Promise<string> {
  const cached = cache.get(source);
  if (cached !== undefined) return cached;

  const mermaid = await loadMermaid();
  const id = `tm-mermaid-${++counter}`;
  let result: string;
  try {
    const { svg } = await mermaid.render(id, source);
    result = svg;
  } catch (e) {
    // 描画に失敗すると Mermaid が一時要素を残すことがあるので取り除く
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
    const message = e instanceof Error ? e.message : String(e);
    result = `<div class="tm-mermaid-error">Mermaid の図を表示できません。記述を確認してください。\n${escapeHtml(message)}</div>`;
  }
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(source, result);
  return result;
}

/** 文書中の ```mermaid コードブロックを図（SVG）に置き換える */
export async function renderMermaidBlocks(doc: Document): Promise<void> {
  const blocks = Array.from(doc.querySelectorAll("pre > code.language-mermaid"));
  for (const code of blocks) {
    const pre = code.parentElement!;
    const wrapper = doc.createElement("div");
    wrapper.className = "tm-mermaid";
    const line = pre.getAttribute("data-line") ?? code.getAttribute("data-line");
    if (line) wrapper.setAttribute("data-line", line);
    wrapper.innerHTML = await renderOne(code.textContent ?? "");
    pre.replaceWith(wrapper);
  }
}
