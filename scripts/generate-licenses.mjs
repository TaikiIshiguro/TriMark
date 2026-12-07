// TriMark.exe に含まれるサードパーティ製ライブラリのライセンス一覧（THIRD_PARTY_LICENSES.md）を作る。
//
// 使い方: npm run licenses
//
// 対象は、実際に EXE に組み込まれるものだけ:
//   - npm の本番用依存関係（devDependencies は除く）
//   - Rust の通常の依存関係（Windows 向け。ビルド時だけに使うものは除く）
// 各パッケージのフォルダーにあるライセンス文書（LICENSE・COPYING・NOTICE など）を全文載せる。
// 全く同じ文面のものは 1 つにまとめ、該当するパッケージ名を並べる。

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const LICENSE_FILE = /^(licen[cs]e|copying|notice|unlicense)([-._].*)?$/i;

/** パッケージのフォルダーからライセンス文書を読む */
function licenseTexts(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile())
    .sort()
    .map((f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").trim());
}

/** package.json の repository の書き方の違い（git+、git://、"owner/repo" の省略形）を https の URL にそろえる */
function normalizeRepo(repo) {
  const url = repo.replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://");
  if (/^github:/.test(url)) return `https://github.com/${url.slice(7)}`;
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) return `https://github.com/${url}`;
  return url.replace(/^git@github\.com:/, "https://github.com/").replace(/^ssh:\/\/git@/, "https://");
}

/** npm の本番用依存関係 */
function npmPackages() {
  const dirs = execSync("npm ls --omit=dev --all --parseable", { cwd: root, encoding: "utf8" })
    .trim()
    .split(/\r?\n/)
    .slice(1); // 先頭は TriMark 自身
  const seen = new Map();
  for (const dir of dirs) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;
    const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    seen.set(key, {
      name: pkg.name,
      version: pkg.version,
      license: typeof pkg.license === "string" ? pkg.license : "（package.json に記載なし）",
      source: repo ? normalizeRepo(repo) : `https://www.npmjs.com/package/${pkg.name}`,
      texts: licenseTexts(dir),
    });
  }
  return [...seen.values()];
}

/** Rust の通常の依存関係（Windows 向け） */
function cargoPackages() {
  const meta = JSON.parse(
    execSync("cargo metadata --format-version 1 --filter-platform x86_64-pc-windows-msvc", {
      cwd: path.join(root, "src-tauri"),
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    }),
  );
  const packages = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  // ルート（TriMark）から、通常の依存関係だけをたどる
  const reached = new Set();
  const stack = [meta.resolve.root];
  while (stack.length) {
    const id = stack.pop();
    if (reached.has(id)) continue;
    reached.add(id);
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some((k) => k.kind === null)) stack.push(dep.pkg);
    }
  }
  reached.delete(meta.resolve.root);
  return [...reached].map((id) => {
    const p = packages.get(id);
    return {
      name: p.name,
      version: p.version,
      license: p.license ?? "（Cargo.toml に記載なし）",
      source: p.repository ?? `https://crates.io/crates/${p.name}`,
      texts: licenseTexts(path.dirname(p.manifest_path)),
    };
  });
}

const all = [
  ...npmPackages().map((p) => ({ ...p, kind: "npm" })),
  ...cargoPackages().map((p) => ({ ...p, kind: "Rust" })),
].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));

// 同じ文面のライセンスをまとめる
const groups = new Map();
for (const p of all) {
  for (const text of p.texts) {
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text).push(`${p.name} ${p.version}`);
  }
}

const lines = [
  "# サードパーティ製ライブラリのライセンス",
  "",
  "TriMark.exe には、以下のオープンソースソフトウェアが含まれています。",
  "各ライブラリの著作権は、それぞれの著作者に帰属します。",
  "",
  "このファイルは `npm run licenses` で自動生成しています。直接編集しないでください。",
  "",
  "## 一覧",
  "",
  "| 種類 | 名前 | バージョン | ライセンス | ソースコード |",
  "|---|---|---|---|---|",
  ...all.map((p) => `| ${p.kind} | ${p.name} | ${p.version} | ${p.license} | ${p.source} |`),
  "",
  "## ライセンス全文",
  "",
];
for (const [text, names] of groups) {
  lines.push(`### ${names.join(", ")}`, "", "```text", text.replace(/```/g, "'''"), "```", "");
}
const missing = all.filter((p) => !p.texts.length);
if (missing.length) {
  lines.push(
    "## ライセンス文書が同梱されていないもの",
    "",
    "以下はパッケージにライセンス文書が含まれていないため、一覧に記載したライセンスの標準の条文が適用されます。",
    "",
    ...missing.map((p) => `- ${p.name} ${p.version}（${p.license}）: ${p.source}`),
    "",
  );
}

fs.writeFileSync(path.join(root, "THIRD_PARTY_LICENSES.md"), lines.join("\n"));
console.log(`${all.length} packages, ${groups.size} license texts, ${missing.length} without license file`);
