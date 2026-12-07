// ユーザー設定の項目・既定値と、JSON ファイルへの保存。
// ファイルの読み書き自体は Rust 側（src-tauri/src/settings.rs）が行う。

import { invoke } from "@tauri-apps/api/core";

export interface Settings {
  /** 単独の改行を改行（<br>）として扱う【高度】 */
  hardBreaks: boolean;
  /** エディターのフォント */
  editorFontFamily: string;
  /** エディターの文字サイズ（px） */
  editorFontSize: number;
  /** 文字列の折り返し */
  lineWrapping: boolean;
  /** 行番号の表示 */
  lineNumbers: boolean;
  /** シンタックスハイライト */
  syntaxHighlight: boolean;
  /** エディターとプレビューのスクロール連動 */
  scrollSync: boolean;
  /** プレビューに適用する CSS ファイル（空なら標準）【高度】 */
  previewCssPath: string;
}

export const DEFAULT_SETTINGS: Settings = {
  hardBreaks: true,
  // 設定画面のフォント一覧（Windows が返す日本語名）と同じ表記にしておく
  editorFontFamily: "BIZ UDゴシック",
  editorFontSize: 14,
  lineWrapping: true,
  lineNumbers: true,
  syntaxHighlight: true,
  scrollSync: true,
  previewCssPath: "",
};

/** 保存されていた値のうち、型が正しいものだけを既定値に上書きする */
function merge(raw: unknown): Settings {
  const result = { ...DEFAULT_SETTINGS };
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === typeof DEFAULT_SETTINGS[key]) {
        (result as Record<string, unknown>)[key] = value;
      }
    }
  }
  result.editorFontSize = Math.min(48, Math.max(8, Math.round(result.editorFontSize)));
  return result;
}

/** 設定を読み込む。ファイルが無い・壊れている場合は既定値を使う。 */
export async function loadSettings(): Promise<Settings> {
  try {
    const json = await invoke<string | null>("load_settings");
    return merge(json ? JSON.parse(json) : null);
  } catch (e) {
    console.error(e);
    return { ...DEFAULT_SETTINGS };
  }
}

export function toJson(settings: Settings): string {
  return JSON.stringify(settings, null, 2);
}

export async function saveSettings(settings: Settings): Promise<void> {
  await invoke("save_settings", { json: toJson(settings) });
}
