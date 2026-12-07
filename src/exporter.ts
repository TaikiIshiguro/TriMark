// HTML 出力・PDF 出力。
// 出力先は、編集中の Markdown ファイルと同じフォルダー（ファイル名は同じで拡張子だけ変える）。
//
//   文書名.html        … HTML 出力（完全）: CSS を含み、単体でプレビューどおりに表示できる
//   文書名_本文.html   … HTML 出力（本文のみ）: 本文の HTML 要素だけ。CSS・JavaScript なし
//   文書名.pdf         … PDF 出力

import { invoke } from "@tauri-apps/api/core";
import { current, dirname, stem, saveAs, confirmOverwrite } from "./file";
import { renderDocument, loadPreviewCss, INTERNAL_CSS } from "./render";
import { showError, showInfo } from "./dialogs";
import type { Settings } from "./settings";

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** 完全な HTML 文書を組み立てる */
function htmlDocument(title: string, css: string, body: string, extraHead = ""): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${extraHead}<title>${escapeHtml(title)}</title>
<style>
${css}
${INTERNAL_CSS}
</style>
</head>
<body>
<article class="markdown-body">
${body}
</article>
</body>
</html>
`;
}

/**
 * 出力先のパスを決める。未保存の文書なら先に保存してもらう。
 * 上書きを断られた・保存しなかった場合は null。
 */
async function outputPath(suffix: string): Promise<string | null> {
  if (!current.path) {
    await showInfo("出力先は文書と同じフォルダーになるため、先に文書を保存してください。");
    if (!(await saveAs())) return null;
  }
  const path = `${dirname(current.path!)}\\${stem(current.path!)}${suffix}`;
  if ((await invoke<boolean>("path_exists", { path })) && !(await confirmOverwrite(path))) return null;
  return path;
}

/** HTML 出力。full = true なら完全な HTML、false なら本文のみ。 */
export async function exportHtml(full: boolean, text: string, settings: Settings): Promise<void> {
  const path = await outputPath(full ? ".html" : "_本文.html");
  if (!path) return;
  try {
    const { html } = await renderDocument(text, {
      hardBreaks: settings.hardBreaks,
      sourceLines: false,
      images: "keep", // 画像は相対パスのまま（出力先が文書と同じフォルダーなのでそのまま表示できる）
      baseDir: dirname(current.path!),
    });
    let output: string;
    if (full) {
      const { css } = await loadPreviewCss(settings.previewCssPath);
      output = htmlDocument(stem(path), css, html);
    } else {
      output = html.trim() + "\n";
    }
    await invoke("write_text", { path, text: output });
    await showInfo(`HTML を出力しました。\n${path}`);
  } catch (e) {
    await showError(`HTML を出力できませんでした。\n${e}`);
  }
}

/** PDF 出力。プレビューと同じ見た目の HTML を作り、Rust 側で PDF に変換する。 */
export async function exportPdf(text: string, settings: Settings, setStatus: (text: string) => void): Promise<void> {
  const path = await outputPath(".pdf");
  if (!path) return;
  setStatus("PDF を出力しています...");
  try {
    const { html } = await renderDocument(text, {
      hardBreaks: settings.hardBreaks,
      sourceLines: false,
      images: "embed", // 画像は埋め込む（外部画像は読み込まない）
      baseDir: dirname(current.path!),
    });
    const { css } = await loadPreviewCss(settings.previewCssPath);
    // 印刷用の画面でも外部への通信やスクリプトの実行を禁止する
    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">\n`;
    await invoke("export_pdf", { html: htmlDocument(stem(path), css, html, csp), path });
    setStatus("");
    await showInfo(`PDF を出力しました。\n${path}`);
  } catch (e) {
    setStatus("");
    await showError(`PDF を出力できませんでした。\n${e}`);
  }
}
