# Duo Interpreter 拡張 v1.4.58

HTML 本体 **v1.55.0**（ビルド `20261021-v1550-eleven-realtime`）と対です。

ElevenLabs が 2026-10-20 に出した音声→音声のモデル **Eleven Realtime** を、「⚡ リアルタイム同時通訳」で使えるようにしました。拡張の側のコードは変えていません（拡張の画面は `host_permissions` で ElevenLabs へ届きます）。

## 1. 使い方

⚙→音声→音声認識（STT）で「⚡ リアルタイム同時通訳」を選び、新しく出る「モデル」の欄で選びます。

| モデル | 会社・接続 | 性格 |
|---|---|---|
| `gpt-realtime-translate` | OpenAI・WebRTC | 通訳専用。訳した音声と字幕を流し続ける（今までどおり） |
| `eleven_realtime_v1_mini` | ElevenLabs・WebSocket | 安価。話し手の1発話ごとに訳す |
| `eleven_realtime_v1_max` | ElevenLabs・WebSocket | 推論が強い。話し手の1発話ごとに訳す |

- キーは ElevenLabs のもの（音声認識の欄。空なら読み上げ欄の ElevenLabs のキー）。翻訳欄・OpenAI のキーは使いません。
- 訳す方向（A→B／B→A／両方向）と訳の音声の音量は、gpt-realtime-translate と同じ欄です。
- **会話の言語**：Eleven Realtime は言語を1つだけ受け取り、文字起こし・読み上げ・返答に使います。既定は「話し手の言語」（聞き取りを優先）。訳の発音が不自然なら「訳す先の言語」を試してください。次回の開始から反映します。
- 会話カードは1発話に1枚で、訳し終わると「✓ 訳し終わり」になります（時間で区切る設定は gpt-realtime-translate だけのものなので、Eleven を選ぶと隠れます）。

## 2. しくみ

| | 内容 |
|---|---|
| 一時キー | 開始のたびに `POST https://api.elevenlabs.io/v1/convai/realtime/client_secrets`（`xi-api-key`）。モデル・通訳の指示・音声の形・区切り方はここで決める |
| 接続 | `wss://api.elevenlabs.io/v1/convai/realtime?model=…`。一時キーだけをサブプロトコルで渡す（長期のキーは WebSocket に載せない） |
| 送る音声 | マイク・共有音声の Track から PCM16・24kHz・モノラルを 100ms ごと（`input_audio_buffer.append`） |
| 訳の音声 | 返ってくる PCM16・24kHz を1本の Worklet で順に鳴らす。同時通訳の音量とピーク抑制を通る |
| 通訳の指示 | 「通訳だけをする。質問に答えない。名前・数字・用語はそのまま」。言語名だけを入れ、用語集・背景は送らない |
| 区切り | 意味で区切り（`semantic_vad`・早め）、話し手が続けて話しても前の訳は止めない |

## 3. まだ確かめていないこと

- ElevenLabs へは一度もつないでいません。形は公式 SDK（`@elevenlabs/elevenlabs-js` 2.74.0、`openai` 7.39.0 の Realtime WebSocket）で照合しました。
- 会話用のモデルなので、指示しても質問に答えてしまう回があるかもしれません。
- 会話の言語をどちらにすると良いか（話し手の言語では訳の発音が、訳す先の言語では原文の聞き取りが崩れるおそれがあります）。
- HTML 版（GitHub Pages）から一時キーを発行できるか（できないときは「拡張版で試してください」と出ます）。
- 料金は接続している時間とトークンで決まります。ElevenLabs の料金表で確かめてください。

## 4. 検査

- `test-realtime-eleven`（18件）：送る形・キー・WebSocket・音声・カード・訳の音声・エラー・止め方・OpenAI 側が変わらないこと。
- `test-realtime-eleven-ui`（実ブラウザ）：本物の Worklet で 24kHz の音声を送り、偽のサーバーの訳の音声が鳴って止まり、カードができること。
- `test-stt-settings-ui` に3件、`test-stt-pcm` に1件。
- WebSocket に長期のキーを載せる・16kHz で送る・訳を途中で止める設定・翻訳のキーを借りる・応答の結び方を逆にする、の5つをそれぞれ入れると落ちることを確かめた。

## 5. 実機で確かめてほしいこと

`受入確認手順.md` の B-8zl。
