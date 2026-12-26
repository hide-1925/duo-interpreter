'use strict';
/* 端末内の音声認識・読み上げ（chibi-asr・chibi-tts）の契約（ローカル推論開発仕様書 案B・案C）。
 *
 * - chibi-asr の Adapter は、Worker の Listener の返事（{utterances, partial}）を Host の正規化イベントにする。
 *   受信列は chibi-runtime 0.6.0 の型（js/asr.d.ts の Heard・Utterance）から作ったもの。実機の記録ではない。
 * - ChibiAsrSocket は WebSocket の形を真似る。送った音声は Worker が読むまで bufferedAmount に積む。
 * - 同梱した chibi-runtime はページ用（vendor/）と拡張用（extension/vendor/）で同じもの。
 *   モデルは版・サイズ・SHA-256 を固定した catalog で検証する（取得元を変えても同じ値で検証する）。
 * - 拡張のページは WebAssembly を動かせる CSP（'wasm-unsafe-eval'）で、ほかは広げない。 */
const path=require('node:path'),fs=require('fs'),vm=require('vm'),crypto=require('crypto'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..','..');
const src=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace(/\r\n/g,'\n');
const lines=src.split('\n');
function block(startsWith){
  const i=lines.findIndex(l=>l.startsWith(startsWith));
  assert.ok(i>=0,'block not found: '+startsWith);
  for(let j=i+1;j<lines.length;j++) if(lines[j]==='}'||lines[j]==='};') return lines.slice(i,j+1).join('\n');
  throw new Error('unterminated: '+startsWith);
}
function region(from,to){
  const a=lines.findIndex(l=>l.startsWith(from)),b=lines.findIndex((l,i)=>i>a&&l.startsWith(to));
  assert.ok(a>=0&&b>a,'region not found: '+from+' .. '+to);
  return lines.slice(a,b).join('\n');
}
const CODE=[lines.find(l=>l.startsWith('var STT_FALLBACK_TARGETS=')),block('var STT_LIVE_CHOICES={'),
  region('function sttLiveChoice(prop,raw){','/* ストリーミング型 STT のカード・区切り・計測・停止')].join('\n');
function world(cfg){
  const posted=[],subs=[];
  const ctx={console,String,Number,Object,JSON,Math,Array,Error,isFinite,RegExp,Float32Array,Int16Array,Uint8Array,ArrayBuffer,URLSearchParams,setTimeout,
    S:{autoMode:false,listenSeat:'A'},
    CFG:Object.assign({langA:'ja',langB:'en',sttModel:'',sttProvider:'chibi',glossary:[],ctx:''},cfg||{}),
    KEYS:{},micSeats:()=>['A'],langOf:(seat)=>seat==='A'?'ja':'en',duoShouldAutoDetectInput:()=>false,sttKey:()=>'',
    ChibiRt:{post:(kind,msg)=>posted.push([kind,msg]),on:(kind,fn)=>{subs.push(fn);return ()=>{const i=subs.indexOf(fn);if(i>=0)subs.splice(i,1);};}}};
  vm.createContext(ctx);vm.runInContext(CODE,ctx);
  ctx.posted=posted;ctx.subs=subs;ctx.emit=(m)=>subs.slice().forEach(fn=>fn(m));
  return ctx;
}
const J=(x)=>JSON.parse(JSON.stringify(x));
const feed=(a,msgs)=>{const st={};return msgs.map(m=>J(a.map(st,typeof m==='string'?m:JSON.stringify(m))));};
const tests=[];
const test=(name,fn)=>{fn();tests.push(name);};

test('chibi: registered as a local worker adapter that needs no key',()=>{
  const c=world(),a=c.STT_LIVE_PROVIDERS.chibi;
  assert.equal(a.transport,'worker');assert.equal(a.local,true);
  assert.equal(c.sttLiveReady('chibi'),true,'no key and no broker, still ready');
  assert.equal(c.sttLiveReady('soniox'),false,'others still need a key');
  assert.ok(c.STT_FALLBACK_TARGETS.some(t=>t[0]==='chibi'),'can be chosen as a fallback');
  assert.equal(c.sttLiveCardClose('chibi'),'first');
});

test('chibi: model is chibi-asr (int8) unless int4 is chosen; anything else falls back',()=>{
  assert.equal(world({sttModel:''}).STT_LIVE_PROVIDERS.chibi.model(),'chibi-asr');
  assert.equal(world({sttModel:'chibi-asr:int4'}).STT_LIVE_PROVIDERS.chibi.model(),'chibi-asr:int4');
  assert.equal(world({sttModel:'whisper-1'}).STT_LIVE_PROVIDERS.chibi.model(),'chibi-asr');
  const o=J(world({sttChibiPause:'0.8'}).STT_LIVE_PROVIDERS.chibi.options());
  assert.deepEqual(o,{model:'chibi-asr',sample_rate:16000,pause:0.8});
  assert.equal(world({sttChibiPause:'9'}).STT_LIVE_PROVIDERS.chibi.performance().pause,0.6,'unknown values go back to the default');
});

test('chibi: partial is the whole text so far; an utterance commits and ends its key',()=>{
  const a=world().STT_LIVE_PROVIDERS.chibi;
  const out=feed(a,[{utterances:[],partial:'明日の'},{utterances:[],partial:'明日の打ち合わせ'},{utterances:[],partial:'明日の打ち合わせ'},
    {utterances:[{text:'明日の打ち合わせは10時です。',kana:'アシタノ',start:0.5,end:2.1,ms:40}],partial:''},
    {utterances:[],partial:'よろしく'}]);
  assert.deepEqual(out[0],[{type:'partial',key:'c1',text:'明日の',stableChars:null,language:'ja'}]);
  assert.deepEqual(out[1],[{type:'partial',key:'c1',text:'明日の打ち合わせ',stableChars:null,language:'ja'}]);
  assert.deepEqual(out[2],[],'an unchanged partial is not repeated');
  assert.deepEqual(out[3],[{type:'committed',key:'c1',text:'明日の打ち合わせは10時です。',language:'ja',closeReason:'pause'},{type:'endpoint',key:'c1',reason:'pause'}]);
  assert.deepEqual(out[4],[{type:'partial',key:'c2',text:'よろしく',stableChars:null,language:'ja'}]);
});

test('chibi: two utterances in one piece get their own keys, then the next partial',()=>{
  const a=world().STT_LIVE_PROVIDERS.chibi;
  const [out]=feed(a,[{utterances:[{text:'はい。'},{text:''}],partial:'次は'}]);
  assert.deepEqual(out.map(e=>e.type+':'+e.key+':'+(e.type==='endpoint'?e.reason:e.text)),
    ['committed:c1:はい。','endpoint:c1:pause','committed:c2:','endpoint:c2:pause','partial:c3:次は'],
    'an empty utterance still commits, so a card opened by a partial closes with its text');
});

test('chibi: a worker error becomes an error event, and bad JSON is ignored',()=>{
  const a=world().STT_LIVE_PROVIDERS.chibi;
  const out=feed(a,['{not json',{error:'chibi-asr を読み込む前に認識を頼まれました'}]);
  assert.deepEqual(out[0],[]);
  assert.deepEqual(out[1],[{type:'error',key:'',code:'worker',message:'chibi-asr を読み込む前に認識を頼まれました'}]);
  assert.equal(a.classify({code:1011}),'transient');
});

test('ChibiAsrSocket: opens on listening, counts unread audio, closes by dropping the listener',()=>{
  const c=world(),sock=new c.ChibiAsrSocket({pause:0.6}),opened=[],msgs=[],closed=[];
  sock.onopen=()=>opened.push(1);sock.onmessage=(e)=>msgs.push(e.data);sock.onclose=(e)=>closed.push(e.code);
  assert.deepEqual(J(c.posted[0]),['asr',{op:'listen',sid:sock.sid,pause:0.6}]);
  sock.send(new Int16Array(1600).buffer);
  assert.equal(c.posted.length,1,'nothing is sent before the listener is ready');
  c.emit({op:'listening',sid:'other'});assert.equal(sock.readyState,0,'another socket\'s reply is ignored');
  c.emit({op:'listening',sid:sock.sid});assert.equal(sock.readyState,1);assert.equal(opened.length,1);
  sock.send(new Int16Array(1600).buffer);sock.send(new Int16Array(1600).buffer);
  assert.equal(sock.bufferedAmount,6400);assert.equal(c.posted[1][1].op,'push');assert.equal(c.posted[1][1].samples.length,1600);
  c.emit({op:'heard',sid:sock.sid,heard:{utterances:[],partial:'あ'},n:1600});
  assert.equal(sock.bufferedAmount,3200);assert.deepEqual(msgs,['{"utterances":[],"partial":"あ"}']);
  sock.close(1000);
  assert.deepEqual(J(c.posted[c.posted.length-1]),['asr',{op:'drop',sid:sock.sid}]);
  assert.equal(sock.readyState,3);assert.equal(c.subs.length,0,'unsubscribed from the worker');
  c.emit({op:'heard',sid:sock.sid,heard:{utterances:[],partial:'い'},n:1600});assert.equal(msgs.length,1,'nothing after close');
  setTimeout(()=>{assert.deepEqual(closed,[1000]);},0);
});
test('ChibiAsrSocket: a dead worker closes every socket',()=>{
  const c=world(),sock=new c.ChibiAsrSocket({pause:0.6}),closed=[];
  sock.onclose=(e)=>closed.push(e.code);c.emit({op:'listening',sid:sock.sid});
  c.emit({op:'dead',message:'Worker を起動できませんでした'});
  assert.equal(sock.readyState,3,'a dead worker closes every socket');
  setTimeout(()=>{assert.deepEqual(closed,[1011]);},0);
});

test('vendor: the page and the extension ship the same chibi-runtime and worker',()=>{
  const list=(d)=>{const out=[];(function walk(p){for(const n of fs.readdirSync(p)){const f=path.join(p,n);fs.statSync(f).isDirectory()?walk(f):out.push(path.relative(d,f));}})(d);return out.sort();};
  const a=path.join(root,'vendor/chibi-runtime'),b=path.join(root,'extension/vendor/chibi-runtime');
  assert.deepEqual(list(a),list(b));
  for(const f of list(a))assert.ok(fs.readFileSync(path.join(a,f)).equals(fs.readFileSync(path.join(b,f))),'differs: '+f);
  assert.ok(fs.readFileSync(path.join(root,'chibi-worker.mjs')).equals(fs.readFileSync(path.join(root,'extension/chibi-worker.mjs'))),'chibi-worker.mjs differs');
  assert.ok(!list(a).some(f=>/llm/.test(f)),'only asr, tts and yomi are shipped');
});

test('vendor: chibi-runtime 0.6.0 pins each model by revision, size and SHA-256',()=>{
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'vendor/chibi-runtime/package.json'),'utf8'));
  assert.equal(pkg.version,'0.6.0');assert.equal(pkg.license,'Apache-2.0');
  assert.ok(/Apache License/.test(fs.readFileSync(path.join(root,'vendor/chibi-runtime/LICENSE'),'utf8')));
  assert.ok(src.includes("var CHIBI_RUNTIME_VERSION='0.6.0';"),'the app says which runtime it ships');
  const cat=fs.readFileSync(path.join(root,'vendor/chibi-runtime/js/catalog.mjs'),'utf8');
  for(const [name,sha] of [['chibi-asr-int8.gguf','bdf20f38572f970f72bda717acc3f0024db5cf0cf1217483dd848fe472cd50f1'],
    ['chibi-tts-int4.gguf','1679d028b8a70e3fe5838b1b96be94ec3f97dd375dfd7122b038b9cdd1004fe2'],
    ['chibi-yomi-int4.gguf','a3257c28c7c8666c9918bcd59e9865098d94382af58bb515198816bade85a873']]){
    const i=cat.indexOf(name);assert.ok(i>0,name);assert.ok(cat.slice(i,i+200).includes(sha),name+' keeps its SHA-256');
  }
  const fetchJs=fs.readFileSync(path.join(root,'vendor/chibi-runtime/js/fetch.mjs'),'utf8');
  assert.ok(/await verify\(bytes, want, where, file\);\n  await store\?\.put/.test(fetchJs),'a downloaded file is verified before it is cached');
  /* 同梱した wasm を差し替えたら、ここで気づく（版を上げるときは値も上げる）。 */
  const h=(f)=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'vendor/chibi-runtime',f))).digest('hex').slice(0,16);
  assert.equal(h('dist/asr/web/simd/chibi_asr_bg.wasm'),'11d920514e2bc84d');
  assert.equal(h('dist/tts/web/simd/chibi_tts_bg.wasm'),'25cd8696cee0b002');
  assert.equal(h('dist/yomi/web/simd/chibi_yomi_bg.wasm'),'3f37dcf7e67a6d82');
});

/* 読みの登録（chibi-runtime 0.5.0 からの words）。 */
const WORDS=(()=>{const c={String};vm.createContext(c);
  vm.runInContext([lines.find(l=>l.startsWith('var CHIBI_WORDS_MAX=')),block('function chibiWordList(raw){')].join('\n'),c);return (raw)=>J(c.chibiWordList(raw));})();
test('readings: one word a line, hiragana becomes katakana, and full-width marks are accepted',()=>{
  assert.deepEqual(WORDS("深津=フカ'ツ\n\n東雲＝しののめ\r\nDuo Cast = デュオキャスト\n市場\tイチバ\n甲、コー\nサクラ ’サクラ\nｶﾅ=ｶﾅ"),{
    words:[['深津',"フカ'ツ"],['東雲','シノノメ'],['Duo Cast','デュオキャスト'],['市場','イチバ'],['甲','コー'],['サクラ',"'サクラ"],['カナ','カナ']],
    lines:[1,3,4,5,6,7,8],bad:[]});
  assert.deepEqual(WORDS(undefined),{words:[],lines:[],bad:[]});
});
test('readings: lines of another shape are reported by number, and 200 words is the limit',()=>{
  const o=WORDS('深津\n東雲=東雲\n=フカツ\n市場=イチバ');
  assert.deepEqual(o,{words:[['市場','イチバ']],lines:[4],bad:[1,2,3]});
  const many=WORDS(Array.from({length:201},(_,i)=>'語'+i+'番=ゴ').join('\n'));
  assert.equal(many.words.length,200);assert.deepEqual(many.bad,[201]);
});
test('readings: the worker drops unusable words instead of failing the speech, and the log keeps only counts',()=>{
  const w=fs.readFileSync(path.join(root,'chibi-worker.mjs'),'utf8');
  const fn=w.slice(w.indexOf('function usableWords(list) {'),w.indexOf('function onSpeak(m) {'));
  const c={speaker:{reader:{word_error:(a,r)=>(a&&/^[ァ-ヶー]*'?[ァ-ヶー]*$/.test(r)&&r?undefined:'no')}}};
  vm.createContext(c);vm.runInContext(fn,c);
  assert.deepEqual(J(c.usableWords([['深津',"フカ'ツ"],['東雲',"シ'ノ'ノメ"],null,['市場','イチバ']])),{words:[['深津',"フカ'ツ"],['市場','イチバ']],bad:[1,2]});
  assert.deepEqual(J(c.usableWords(undefined)),{words:[],bad:[]});
  assert.ok(/speaker\.speak\(String\(m\.text \|\| ""\), \{ voice, speed, words \}\)/.test(w));
  assert.ok(/words:words\.length,wordsBad:\(m\.badWords\|\|\[\]\)\.length/.test(block('function chibiSpeak(text, lang, seat){')));
});

test('worker: only https (or localhost) folders can replace Hugging Face as the source',()=>{
  const w=fs.readFileSync(path.join(root,'chibi-worker.mjs'),'utf8');
  assert.ok(/u\.protocol !== "https:" && !\/\^\(localhost\|127\\\.0\\\.0\\\.1\)\$\/\.test\(u\.hostname\)/.test(w));
  assert.ok(!/fetch\(/.test(w),'the worker itself fetches nothing but the models, through chibi-runtime');
});

test('extension CSP: wasm-unsafe-eval is the only addition to script-src',()=>{
  const m=JSON.parse(fs.readFileSync(path.join(root,'extension/manifest.json'),'utf8'));
  const csp=m.content_security_policy.extension_pages;
  assert.ok(/script-src 'self' 'wasm-unsafe-eval';/.test(csp));
  assert.ok(!/'unsafe-eval'/.test(csp.replace("'wasm-unsafe-eval'",'')),'no unsafe-eval');
  assert.ok(!/script-src[^;]*https:/.test(csp),'no remote scripts');
});

test('tts: chibi is a Japanese-only provider that can route to the conference output',()=>{
  const t=block('var TTS_PROVIDERS = {');
  const i=t.indexOf('  chibi: {');assert.ok(i>0);
  const c=t.slice(i);
  assert.ok(/jaOnly:true/.test(c)&&/canRouteOutput:true/.test(c)&&/needsKey:null/.test(c));
  const speak=block('function chibiSpeak(text, lang, seat){');
  assert.ok(/if \(lang !== 'ja'\) return ttsFallback\(text, lang, '日本語以外'\);/.test(speak),'non-Japanese text goes to the browser voice');
  assert.ok(/playBlob\(b, finish, 'chibi'\)/.test(speak),'played through the same queue and routing as other providers');
  assert.ok(!/text:|dstText/.test((speak.match(/dlog\([^;]*\);/g)||[]).join('')),'the log keeps lengths, not the text');
});

setTimeout(()=>console.log(JSON.stringify({passed:tests.length,tests},null,2)),20);
