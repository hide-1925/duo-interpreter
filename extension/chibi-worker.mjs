// Duo Interpreter: 端末内の音声認識（chibi-asr）と読み上げ（chibi-tts）を動かす Web Worker。
// ローカル推論開発仕様書.md の案B・案C。モデルは1つの Worker の1スレッドで動く（chibi-runtime の推奨）。
// 読み上げと認識は別の Worker にする（認識の push が読み上げを待たせないように）。
//
// 受け取る:
//   {op:'load', kind:'tts'|'asr', model, base}
//   {op:'speak', id, text, voice, speed, words}   → {op:'audio', id, audio, sampleRate, ms, badWords}
//     words は [[語, カタカナの読み], …]。使えない組は外して読み、badWords に番号（0から）を返す。
//   {op:'listen', sid, pause}                      → {op:'listening', sid}
//   {op:'push', sid, samples}                      → {op:'heard', sid, heard, ms, n}
//   {op:'finish', sid} / {op:'drop', sid}          → {op:'heard', sid, heard, final:true}
// 返す: {op:'progress', frac}, {op:'loaded', info, ms}, {op:'error', id|sid, message}
//
// モデルの重みは chibi-runtime の catalog が固定した版・サイズ・SHA-256 で検証してから使い、
// Cache Storage（キー https://chibi-runtime.invalid/<sha256>/…）に置く。音声と文字は外へ送らない。
import { load as loadTts } from "./vendor/chibi-runtime/js/tts.mjs";
import { load as loadAsr } from "./vendor/chibi-runtime/js/asr.mjs";

let speaker = null;
let recognizer = null;
const listeners = new Map();

const post = (m, transfer) => self.postMessage(m, transfer || []);
const errText = (e) => String((e && e.message) || e).slice(0, 300);

// 取得元を変えるのは https のフォルダだけ（案D の自前配信）。検証は同じ SHA-256 で行う。
function fetchOptions(base) {
  const o = { progress: (frac) => post({ op: "progress", frac }) };
  const b = String(base || "").trim();
  if (b) {
    const u = new URL(b);
    if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error("モデルの取得元は https の URL にしてください");
    o.base = u.href.replace(/\/+$/, "");
  }
  return o;
}

async function onLoad(m) {
  const t0 = performance.now();
  if (m.kind === "tts") {
    if (!speaker) speaker = await loadTts("chibi-tts", fetchOptions(m.base));
    post({ op: "loaded", kind: "tts", info: { voices: speaker.voices, sampleRate: speaker.sampleRate }, ms: Math.round(performance.now() - t0) });
  } else if (m.kind === "asr") {
    const model = m.model === "chibi-asr:int4" ? "chibi-asr:int4" : "chibi-asr";
    if (!recognizer) recognizer = await loadAsr(model, fetchOptions(m.base));
    post({ op: "loaded", kind: "asr", info: { model }, ms: Math.round(performance.now() - t0) });
  } else throw new Error("unknown kind " + m.kind);
}

// 使えない読みが1つでもあると chibi-runtime は文ごと止めるので、先に確かめて外す（読み上げを止めない）。
function usableWords(list) {
  const words = [], bad = [];
  (Array.isArray(list) ? list : []).forEach((w, i) => {
    const word = String((w && w[0]) || ""), reading = String((w && w[1]) || "");
    if (speaker.reader.word_error(word, reading)) bad.push(i); else words.push([word, reading]);
  });
  return { words, bad };
}

function onSpeak(m) {
  if (!speaker) throw new Error("chibi-tts を読み込む前に読み上げを頼まれました");
  const t0 = performance.now();
  const voice = speaker.voices.includes(m.voice) ? m.voice : 0;
  const { words, bad } = usableWords(m.words);
  const speed = Math.min(1.6, Math.max(0.6, Number(m.speed) || 1));
  const { audio, sampleRate } = speaker.speak(String(m.text || ""), { voice, speed, words });
  post({ op: "audio", id: m.id, audio, sampleRate, ms: Math.round(performance.now() - t0), badWords: bad }, [audio.buffer]);
}

function onListen(m) {
  if (!recognizer) throw new Error("chibi-asr を読み込む前に認識を頼まれました");
  const old = listeners.get(m.sid);
  if (old) old.free();
  const pause = Number(m.pause);
  listeners.set(m.sid, recognizer.listen(pause > 0 ? pause : undefined));
  post({ op: "listening", sid: m.sid });
}

function onPush(m) {
  const l = listeners.get(m.sid);
  if (!l) return;
  const t0 = performance.now();
  const heard = JSON.parse(l.push(m.samples));
  post({ op: "heard", sid: m.sid, heard, ms: Math.round(performance.now() - t0), n: m.samples.length });
}

function onFinish(m, keep) {
  const l = listeners.get(m.sid);
  if (!l) return;
  listeners.delete(m.sid);
  let heard = { utterances: [], partial: "" };
  try { if (keep) heard = JSON.parse(l.finish()); } finally { l.free(); }
  post({ op: "heard", sid: m.sid, heard, final: true });
}

self.onmessage = async (ev) => {
  const m = ev.data || {};
  try {
    if (m.op === "load") await onLoad(m);
    else if (m.op === "speak") onSpeak(m);
    else if (m.op === "listen") onListen(m);
    else if (m.op === "push") onPush(m);
    else if (m.op === "finish") onFinish(m, true);
    else if (m.op === "drop") onFinish(m, false);
  } catch (e) {
    post({ op: "error", kind: m.kind, id: m.id, sid: m.sid, message: errText(e) });
  }
};
