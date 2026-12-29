# Duo Interpreter 拡張 v1.4.61

HTML 本体 **v1.58.0**（ビルド `20261226-v1580-openai-stt`）と対です。

OpenAI の音声認識を、今のモデルに揃えました。`whisper-1` と `gpt-4o` 系の文字起こし（mini・標準・話者分離）は、OpenAI が **2027-02-26 に提供を終えます**（[公式の deprecations](https://developers.openai.com/api/docs/deprecations)）。

## 1. 変えたこと・直したこと

- **既定を `gpt-transcribe` に変えた**（録音ごとに送る型）。話しているあいだに文字が出る `gpt-live-transcribe` が2番目。終わる予定の4つは一覧の最後に置き、終了日を付けた。
- **選んだままの古いモデルは、終了日まで使える。** 設定画面に終了日を出し、その日からは自動で `gpt-transcribe` に置き換えて知らせる。後継の2つに話者分離は無い。
- **`gpt-transcribe` への送り方を直した。** 公式の仕様どおり、言語は `languages`、用語集は `keywords`、⚙の「会議の背景」は `prompt` で送る。これまでは古いモデル用の `language` と指示文を送っていた。
- **`gpt-transcribe` でも録音の上限（既定10秒）と末尾のつなぎが効く。** これまでは 4o 系だけだった。OpenRouter の `openai/gpt-transcribe` も同じ。
- 「🔄 更新」で取得した一覧から、使えないものを外した。`gpt-realtime-whisper`（録音ファイルを受け取らない）と、`gpt-live-1`・`1.1`・`1.2`（会話用の音声モデル）。後者は翻訳モデルの一覧に混ざっていた。
- `gpt-live-transcribe` の「文字が出る速さと精度（delay）」の説明を、公式の説明に合わせて書き直した。値と既定（low）は同じ。

## 2. 拡張の側で変えたこと

本体の写しだけ。CSP・権限は変えていない。

## 3. 検査

- `test-openai-stt` を追加（7件）。`test-stt-settings-ui` に終了日の表示の1件を追加。
- 実ブラウザ（headless Chromium）で、API の応答を差し替えて一覧の並びと送る項目を確かめた。**本物の OpenAI の API には送っていない。**

## 4. 実機で確かめてほしいこと

`受入確認手順.md` の B-8zo。
