# TriMark

**TriMark（トライマーク）** は、Markdown（マークダウン）で文書を書いて、見て、配るための Windows 向けアプリです。

「Markdown は便利そうだけど、記号を覚えるのが大変そう」という方でも、気軽に使えるように作りました。
議事録・手順書・マニュアルなど、ふだんの文書を Markdown で書く習慣づくりに役立ててください。

![TriMark のメイン画面](docs/images/main.png)

## ダウンロード

[GitHub の Releases](https://github.com/TaikiIshiguro/TriMark/releases) から `TriMark.exe` を入手できます。ダウンロードしてダブルクリックするだけで使えます。

## TriMark の特長

- **インストール不要**：`TriMark.exe` をダブルクリックするだけで起動します。管理者権限も要りません。
- **ボタンで書ける**：太字・見出し・箇条書き・表などは、画面上部のボタンで入力できます。Markdown の記号を覚えていなくても大丈夫です。
- **書きながら仕上がりを確認できる**：左から「アウトライン（見出しの一覧）」「エディター（入力欄）」「プレビュー（仕上がり）」の 3 画面。入力した内容はすぐにプレビューに反映されます。
- **HTML と PDF にそのまま出力**：作った文書は、メニューから HTML や PDF にして配布できます。ほかのアプリは要りません。
- **文書の情報も書ける**：文書の先頭に YAML Front Matter（タイトル・作成者・日付など）を書くと、プレビューでは表として表示されます。
- **図も描ける**：Mermaid（マーメイド）記法で、フローチャートなどの図を文章と一緒に書けます。
- **軽くて、すぐ起動する**：EXE は約 5MB。Windows に標準で入っている表示部品（WebView2）を使うため、起動が速く、動作も軽快です。

| 見出しをクリックして移動・図の表示 | ボタンから表を挿入 |
|---|---|
| ![アウトラインと Mermaid の図](docs/images/outline-mermaid.png) | ![表の挿入ダイアログ](docs/images/table-dialog.png) |

スクリーンショットの文書は [docs/sample/sample.md](docs/sample/sample.md) です。TriMark で開いて試せます。

## 使い方

| やりたいこと | 操作 |
|---|---|
| 新しい文書を作る | ファイル → 新規作成（Ctrl+N） |
| 文書を開く | ファイル → 開く（Ctrl+O）、または .md ファイルをウィンドウにドラッグ＆ドロップ。文書を開いているときは新しいウィンドウで開きます |
| 保存する | ファイル → 上書き保存（Ctrl+S）／名前を付けて保存（Ctrl+Shift+S） |
| 書式を付ける | 画面上部のツールバー（太字・見出し・表など）。結果は Markdown の記号として入力されます |
| 行を選択する | 行番号（または本文の左端）をクリック。ドラッグで複数行、Shift+クリックで範囲を広げます |
| 元に戻す・切り取り・コピー・貼り付け | 編集メニュー（Ctrl+Z／Ctrl+Y／Ctrl+X／Ctrl+C／Ctrl+V） |
| 文字を検索・置換する | 編集 → 検索（Ctrl+F）／置換（Ctrl+H） |
| 箇条書きの中で改行する | Shift+Enter（次の行が項目の文字の先頭にそろいます） |
| HTML / PDF にする | 出力メニュー。文書と同じフォルダーに `文書名.html`・`文書名_本文.html`・`文書名.pdf` が作られます |
| リンクを開く | プレビューではクリック、エディターでは Ctrl+クリック。同じ文書の見出し（`#見出し`）へ移動、別の Markdown ファイルは新しいウィンドウで表示、インターネットのページは確認のあと既定のブラウザーで開きます |
| 表示を変える | 表示メニュー（アウトライン：Ctrl+Shift+O／エディター：Ctrl+Shift+E／プレビュー：Ctrl+Shift+P）、プレビュー右上の「全画面プレビュー」 |
| 設定を変える | 設定メニュー |

- 未保存の変更があると、タイトルの先頭に「●」、画面下に「未保存の変更があります」と表示されます。
- 未保存のまま新規作成・終了しようとすると、保存するか確認されます。
- 番号付きリストの途中の項目を消すと、後ろの番号が自動で繰り上がります。
- 文書の先頭に YAML Front Matter（`---` で囲んだ `キー: 値` の行）があると、プレビューでは表として表示します。
- 画像は、文書と同じフォルダー（またはその中のフォルダー）にあるものだけがプレビューと PDF に表示されます。インターネット上の画像は表示しません。

### 動作環境

- Windows 11（64bit）
- Microsoft Edge WebView2 ランタイム（Windows 11 には標準で入っています。無い場合は起動時に案内が表示されます）

### 設定ファイル

設定は、`TriMark.exe` と同じフォルダーにある `trimark` フォルダーの `settings.json` に保存されます（設定 → 高度な設定 で保存先を変更できます）。
EXE を書き込みできないフォルダーに置いた場合は、保存先を変更してください。

## 開発者向け

### 必要なもの

- Node.js（v20 以降）
- Rust（stable、`x86_64-pc-windows-msvc`）と Visual Studio Build Tools（C++）

### コマンド

```bash
npm install
```

```bash
npm run tauri dev
```

```bash
npm run release
```

`npm run release` で `src-tauri/target/release/trimark.exe` が作られます。これ 1 つで動作します（画面のファイルなどはすべて EXE に内包されています）。

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

### フォルダー構成

```
TriMark/
├ docs/                 README 用のスクリーンショットとサンプル文書
├ scripts/              THIRD_PARTY_LICENSES.md を作るスクリプト
├ index.html            画面の骨組み（ツールバー・3 分割の画面・ステータスバー）
├ src/                  画面の処理（TypeScript）
│  ├ main.ts            起動処理。各部品をつなぎ合わせる
│  ├ editor.ts          エディター（CodeMirror）
│  ├ preview.ts         プレビュー（安全のため sandbox 付き iframe に表示）
│  ├ outline.ts         アウトライン（見出しの一覧）
│  ├ toolbar.ts         編集ツールバー
│  ├ lists.ts           箇条書きの編集補助（番号の繰り上げ・Enter / Shift+Enter・ぶら下げ表示）
│  ├ lineSelect.ts      行番号（または本文の左端）のクリック・ドラッグによる行の選択
│  ├ links.ts           リンクを開く（プレビューのクリック・エディターの Ctrl+クリック）
│  ├ splitter.ts        画面の境目をドラッグして幅を変える
│  ├ menu.ts            メニューバー
│  ├ file.ts            新規作成・開く・保存・未保存の管理
│  ├ markdown.ts        Markdown → HTML 変換と無害化（YAML Front Matter の表示を含む）
│  ├ mermaid.ts         Mermaid 図の描画
│  ├ render.ts          プレビュー・出力で共通の変換処理
│  ├ exporter.ts        HTML / PDF 出力
│  ├ settings.ts        設定項目と既定値
│  ├ settingsDialog.ts  設定画面
│  ├ dialogs.ts         入力ダイアログ・メッセージ表示
│  └ styles/            見た目（app.css: 画面、preview.css: プレビュー・出力の標準 CSS）
└ src-tauri/            Windows 側の処理（Rust）
   ├ src/main.rs        起動処理・WebView2 の確認
   ├ src/edit.rs        編集メニューの切り取り・コピー・貼り付け
   ├ src/file.rs        ファイルの読み書き（UTF-8・安全な保存）・新しいウィンドウで開く
   ├ src/link.rs        リンク先のファイルの確認・既定のブラウザーで開く
   ├ src/settings.rs    設定ファイルの読み書き
   ├ src/pdf.rs         PDF 出力（WebView2 の PrintToPdf）
   ├ src/fonts.rs       等幅フォントの一覧（設定画面のフォント選択用）
   ├ capabilities/      画面に許可する機能の一覧
   └ tauri.conf.json    アプリの設定（ウィンドウ・セキュリティポリシー）
```

### 主なライブラリ

| ライブラリ | 用途 | 採用理由 |
|---|---|---|
| Tauri 2 | デスクトップ基盤 | 要件指定。OS 標準の WebView2 を使うため EXE が小さい |
| CodeMirror 6 | エディター | 要件指定 |
| markdown-it | Markdown 変換 | 要件指定 |
| Mermaid | 図の描画 | 要件指定。必要なときだけ読み込む |
| DOMPurify | HTML の無害化 | 文書内の危険な HTML を取り除く。最も実績がある定番ライブラリ |
| tauri-plugin-dialog | ファイル選択・確認ダイアログ | Windows 標準のダイアログを使える Tauri 公式プラグイン |
| Vite | ビルド | Tauri 公式の標準構成 |
| webview2-com（Rust） | PDF 出力 | WebView2 の PrintToPdf を呼ぶため。Tauri が内部で使っているものと同じ |
| base64（Rust） | 画像の埋め込み | ローカル画像を外部通信なしでプレビュー・PDF に表示するため |

### セキュリティ上の設計

- プレビューは `sandbox` 付きの iframe に表示し、文書内のスクリプトは実行されません。
- 文書内の HTML は DOMPurify で無害化してから表示します。
- CSP により、プレビュー・PDF 出力から外部への通信（画像・CSS・フォントなど）を禁止しています。
- Tauri の機能（ファイル操作など）はメイン画面からのみ呼び出せます。
- 文書内のリンクから開けるのは、Markdown ファイル（文書からの相対パス）と http / https のページだけです。インターネットのページは、アドレスを確認してから開きます。
- 保存は一時ファイルに書いてから置き換えるため、保存中に失敗しても元のファイルは壊れません。

## ライセンス

TriMark 本体は MIT License です。

### サードパーティ製ライブラリ

TriMark.exe には、CodeMirror・markdown-it・Mermaid・DOMPurify・Tauri など、多数のオープンソースソフトウェアが組み込まれています。
それぞれのライセンスと著作権表示は [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) にまとめています。

- **配布するときは**、TriMark.exe と一緒に `THIRD_PARTY_LICENSES.md` も配布してください。MIT・BSD・Apache-2.0 などのライセンスは、著作権表示とライセンス文を添えることを求めています。
- **ソースコードの入手先**：MPL-2.0（DOMPurify、cssparser、selectors など）や EPL-2.0（Mermaid が図の配置に使う elkjs）のライブラリは、利用者がソースコードを入手できるようにすることを求めています。各ライブラリのソースコードの公開先は、`THIRD_PARTY_LICENSES.md` の一覧に記載しています。TriMark はこれらのライブラリを改変せずに使用しています。
- DOMPurify は「MPL-2.0 または Apache-2.0」、elkjs は「EPL-2.0 または GPL-3.0-or-later」の選択式ライセンスです。TriMark はそれぞれ Apache-2.0、EPL-2.0 を選択して利用しています。
- ライブラリを追加・更新したときは、`npm run licenses` で `THIRD_PARTY_LICENSES.md` を作り直してください。
