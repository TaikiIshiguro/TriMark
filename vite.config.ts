import { defineConfig } from "vite";

// Tauri 用の Vite 設定。
// 開発サーバーは固定ポートで起動し、ビルド結果は dist/ に出力する（EXE に内包される）。
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    target: "es2022",
    outDir: "dist",
    // Mermaid は大きいため警告閾値を上げる（必要時のみ遅延読み込みしている）
    chunkSizeWarningLimit: 4000,
  },
});
