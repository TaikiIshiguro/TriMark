// 入力ダイアログ（リンク・画像・表の挿入など）を作る小さな部品。
// 確認・エラー表示には Windows 標準のメッセージボックス（tauri-plugin-dialog）を使う。

import { message } from "@tauri-apps/plugin-dialog";

export interface Field {
  name: string;
  label: string;
  type?: "text" | "number";
  value?: string;
  min?: number;
  max?: number;
  /** 「参照...」ボタンを付ける場合の処理。選んだ値を返す（キャンセルなら null）。 */
  browse?: () => Promise<string | null>;
}

export interface FormDialogOptions {
  title: string;
  fields: Field[];
  note?: string;
  okLabel?: string;
}

/** HTML 要素を作る補助関数 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

/**
 * モーダルダイアログを表示する。
 * body に中身を作り、OK なら true、キャンセル（Esc を含む）なら false を返す。
 */
export function showDialog(
  title: string,
  body: HTMLElement,
  okLabel = "OK",
  validate?: () => boolean,
): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = el("dialog");
    const ok = el("button", { type: "submit", className: "btn primary", textContent: okLabel });
    const cancel = el("button", { type: "button", className: "btn", textContent: "キャンセル" });
    const form = el(
      "form",
      { method: "dialog" },
      el("h2", { className: "dialog-title", textContent: title }),
      body,
      el("div", { className: "dialog-buttons" }, ok, cancel),
    );
    dialog.append(form);

    let result = false;
    form.addEventListener("submit", (e) => {
      if (validate && !validate()) {
        e.preventDefault();
        return;
      }
      result = true;
    });
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(result);
    });

    document.body.append(dialog);
    dialog.showModal();
  });
}

/** 入力欄を並べたダイアログを表示し、入力値を返す（キャンセルなら null） */
export async function formDialog(options: FormDialogOptions): Promise<Record<string, string> | null> {
  const inputs = new Map<string, HTMLInputElement>();
  const body = el("div", { className: "dialog-body" });

  for (const field of options.fields) {
    const id = `field-${field.name}`;
    const input = el("input", {
      id,
      type: field.type ?? "text",
      value: field.value ?? "",
      autocomplete: "off",
    });
    if (field.min !== undefined) input.min = String(field.min);
    if (field.max !== undefined) input.max = String(field.max);
    if (field.type === "number") input.required = true;
    inputs.set(field.name, input);

    const row = el("div", { className: "field-row" }, input);
    if (field.browse) {
      const browse = field.browse;
      row.append(
        el("button", {
          type: "button",
          className: "btn small",
          textContent: "参照...",
          onclick: async () => {
            const value = await browse();
            if (value !== null) input.value = value;
          },
        }),
      );
    }
    body.append(el("div", { className: "field" }, el("label", { htmlFor: id, textContent: field.label }), row));
  }
  if (options.note) body.append(el("p", { className: "dialog-note", textContent: options.note }));

  // 最初の入力欄にフォーカスし、入力済みの文字を選択しておく
  queueMicrotask(() => {
    const first = inputs.values().next().value;
    first?.focus();
    first?.select();
  });

  const ok = await showDialog(options.title, body, options.okLabel, () =>
    Array.from(inputs.values()).every((i) => i.reportValidity()),
  );
  if (!ok) return null;
  return Object.fromEntries(Array.from(inputs, ([name, input]) => [name, input.value]));
}

/** エラーを Windows 標準のメッセージボックスで表示する */
export async function showError(text: unknown): Promise<void> {
  await message(String(text), { title: "TriMark", kind: "error" });
}

/** お知らせを Windows 標準のメッセージボックスで表示する */
export async function showInfo(text: string): Promise<void> {
  await message(text, { title: "TriMark", kind: "info" });
}
