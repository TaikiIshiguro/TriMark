// 文書アウトライン（左ペイン）。
// 見出しの一覧を、見出しレベルに応じた入れ子のリストとして表示する。
// 下位の見出しがある項目は ▾／▸ ボタンで折り畳める。

import type { Heading } from "./markdown";

interface OutlineNode {
  heading: Heading;
  key: string;
  children: OutlineNode[];
}

let container: HTMLElement;
let onSelect: (line: number) => void;
let lastHeadings: Heading[] = [];

/** 折り畳まれている見出し。文書を編集しても状態を保てるよう「レベル・文言・出現順」で識別する。 */
const collapsed = new Set<string>();

export function initOutline(element: HTMLElement, select: (line: number) => void): void {
  container = element;
  onSelect = select;
}

/** 見出しの平らな一覧を木構造にする */
function buildTree(headings: Heading[]): OutlineNode[] {
  const root: OutlineNode[] = [];
  const stack: OutlineNode[] = [];
  const seen = new Map<string, number>();
  for (const heading of headings) {
    const base = `${heading.level}:${heading.text}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const node: OutlineNode = { heading, key: `${base}:${count}`, children: [] };

    while (stack.length && stack[stack.length - 1].heading.level >= heading.level) stack.pop();
    (stack.length ? stack[stack.length - 1].children : root).push(node);
    stack.push(node);
  }
  return root;
}

function renderList(nodes: OutlineNode[]): HTMLUListElement {
  const ul = document.createElement("ul");
  for (const node of nodes) {
    const li = document.createElement("li");
    const row = document.createElement("div");
    row.className = "outline-row";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "outline-toggle";
    const isCollapsed = collapsed.has(node.key);
    if (node.children.length) {
      toggle.textContent = isCollapsed ? "▸" : "▾";
      toggle.title = isCollapsed ? "展開する" : "折り畳む";
      toggle.setAttribute("aria-expanded", String(!isCollapsed));
      toggle.addEventListener("click", () => {
        if (collapsed.has(node.key)) collapsed.delete(node.key);
        else collapsed.add(node.key);
        updateOutline(lastHeadings);
      });
    } else {
      toggle.classList.add("empty");
      toggle.tabIndex = -1;
    }

    const item = document.createElement("button");
    item.type = "button";
    item.className = `outline-item level-${node.heading.level}`;
    item.textContent = node.heading.text;
    item.title = node.heading.text;
    item.addEventListener("click", () => onSelect(node.heading.line));

    row.append(toggle, item);
    li.append(row);
    if (node.children.length && !isCollapsed) li.append(renderList(node.children));
    ul.append(li);
  }
  return ul;
}

/** 見出しの一覧でアウトラインを描き直す */
export function updateOutline(headings: Heading[]): void {
  lastHeadings = headings;
  if (!headings.length) {
    container.innerHTML = '<div class="outline-empty">見出しがありません。<br>「見出し」ボタンで追加できます。</div>';
    return;
  }
  const scrollTop = container.scrollTop;
  container.replaceChildren(renderList(buildTree(headings)));
  container.scrollTop = scrollTop;
}
