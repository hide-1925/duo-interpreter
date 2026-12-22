# Duo Interpreter 拡張 v1.4.59

HTML 本体 **v1.56.0**（ビルド `20261222-v1560-chibi-on-device`）と対です。

端末の中だけで動く音声認識と読み上げを足しました（`ローカル推論開発仕様書.md` の案B・案C の最初の実装）。
どちらも [chibi-runtime](https://github.com/simulacra-inc/chibi-runtime) 0.4.0（Apache-2.0）を `vendor/chibi-runtime` に同梱し、Web Worker で動かします。

## 1. 足したこと

| | 読み上げ：chibi-tts | 音声認識：chibi-asr |
|---|---|---|
| 選ぶ場所 | ⚙→読み上げの方式「📦 chibi-tts（端末内・日本語のみ・無料）」 | ⚙→音声の音声認識「📦 chibi-asr（端末内・日本語のみ・無料）」 |
| 送るもの | なし（訳文は端末の外へ出ない） | なし（音声は端末の外へ出ない） |
| モデル | chibi-tts int4 3.1MB＋chibi-yomi int4 6.8MB・辞書 0.2MB | chibi-asr int8 30MB（int4 18MB も選べる） |
| 言語 | 日本語だけ。日本語以外はブラウザ内蔵の声で読む | 日本語だけ |
| 設定 | 声（mio／yamato、A・B別）、速さ、モデルの取得元 | 発話の終わりとみなす無音（0.4〜1.2秒）、送る音声の1回の長さ |
| つなぎ方 | WAV にして既存の再生列（`playBlob`）へ。会議への送出・出力先の振り分けは他の方式と同じ | 既存のストリーミング認識の Host に、WebSocket の形を真似た `ChibiAsrSocket` でつなぐ。カード・区切り・詰まりの判定・自動フォールバックの予備はそのまま使える |

モデルは初回だけ Hugging Face（`huggingface.co` → `cdn.hf.co`）から取得し、chibi-runtime 0.4.0 が固定した版・サイズ・SHA-256 を確かめてから Cache Storage に置きます。
社内のネットワークで取得できないときは、⚙→読み上げの chibi-tts の欄の「モデルの取得元」に、同じ配置で置いた https のフォルダを指定します（認識も同じ取得元を使います）。違う中身なら SHA-256 の照合で止まります。

## 2. 拡張の側で変えたこと

- CSP の `script-src` に `'wasm-unsafe-eval'` を足した（拡張のページで WebAssembly を動かすため）。`eval` や外部のスクリプトは許していない。
- `vendor/chibi-runtime`（認識・読み上げ・読み変換の WebAssembly と JS、約1.7MB）と `chibi-worker.mjs` を同梱した。チャットの LLM（chibi-llm）は入れていない。
- 権限（`host_permissions`）は変えていない。モデルの取得は CORS で許された通常の取得。

## 3. 検査

- `test-chibi`（12件）：Adapter の正規化（途中の文字は全文、発話ごとに確定と区切り、空の確定でもカードを閉じる、Worker のエラー）、`ChibiAsrSocket`（開く・未処理の音声の量・閉じると Worker の Listener を捨てる・Worker が死んだら閉じる）、ページ用と拡張用の同梱物が同じこと、モデルの SHA-256 の固定、取得元は https だけ、CSP の追加は `'wasm-unsafe-eval'` だけ、読み上げは日本語以外をブラウザの声へ回し、記録に本文を入れないこと。
- `test-stt-settings-ui`：自動フォールバックの予備に chibi-asr が出る。
- 実ブラウザ（クラウドのコンテナの Chromium・実モデル）：GitHub Pages と同じ配置のページで、読み上げ（5.1秒の音声を約0.18秒で合成）と、その音声を MediaStream で `SttLiveHost` に流した認識がカードの確定と翻訳まで通る。拡張の画面でも読み上げとモデルの読み込みが通る（CSP で止まらない）。

## 4. 実機で確かめてほしいこと

`受入確認手順.md` の B-8zm。とくに、社内のネットワークでモデルを取得できるかと、10分続けて認識が音声に追いつくか。
