'use strict';
/* Eleven Realtime（ElevenLabs）での同時通訳（v1.55.0）。
 *
 * 送る形と受け取る形は公式 SDK から取った（@elevenlabs/elevenlabs-js 2.74.0 の RealtimeModel・
 * OpenAiSessionConfigInput・ClientSecretResponse、openai 7.39.0 の Realtime WebSocket）。
 * サーバーのイベント列は OpenAI Realtime API と同じ名前で作ったもので、実機の記録ではない
 * （実機の確認は 受入確認手順.md の B-8zl）。
 * app.js のリアルタイム同時通訳の節をそのまま vm で動かし、fetch・WebSocket・AudioContext・
 * PCM の取り出しだけを偽物にする。 */
const path=require('node:path'),fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace(/\r\n/g,'\n');
const lines=src.split('\n');
function block(startsWith){
  const i=lines.findIndex(l=>l.startsWith(startsWith));
  assert.ok(i>=0,'block not found: '+startsWith);
  for(let j=i+1;j<lines.length;j++) if(lines[j]==='}'||lines[j]==='};') return lines.slice(i,j+1).join('\n');
  throw new Error('unterminated: '+startsWith);
}
function line(startsWith){const l=lines.find(x=>x.startsWith(startsWith));assert.ok(l,'line not found: '+startsWith);return l;}
function region(from,to){
  const a=lines.findIndex(l=>l.startsWith(from)),b=lines.findIndex((l,i)=>i>a&&l.startsWith(to));
  assert.ok(a>=0&&b>a,'region not found: '+from+' .. '+to);
  return lines.slice(a,b).join('\n');
}
const CODE=[region('var LANGS = [','function L(code)'),line('function L(code)'),block('var STT_MODELS = {'),
  block('function sttLiveB64('),block('function pcm16ToFloat32('),block('function oaiPcmWorkletSource('),
  line('function keyOf('),line('function transKey('),block('function sttKey('),line('function sttKeySlot('),block('function sttLiveKey('),
  /* リアルタイム同時通訳の節（キー・入力・エンジン・再生・Eleven Realtime）。「開始 / 停止」の手前まで。 */
  region('function realtimeKey(){','/* ====')].join('\n');

/* 試験のための偽のキー。ソースにそのまま書かない（security-scan に当たらないように）。 */
const EL_KEY=['sk','_','e1'.repeat(20)].join(''),TTS_KEY=['sk','_','77'.repeat(20)].join('');
const OAI_KEY=['sk','-proj-','0a'.repeat(20)].join(''),TRANS_KEY=['sk','-tr-','5b'.repeat(20)].join('');
const SECRET='ers_'+'9c'.repeat(16);
const J=(x)=>JSON.parse(JSON.stringify(x));
const flush=async(n=6)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};

function world(opts){
  opts=opts||{};
  const W={fetches:[],sockets:[],taps:[],nodes:[],logs:[],toasts:[],renders:0,stopAll:0,modules:[],fetchReply:opts.fetchReply,
    moduleReady:opts.moduleReady||Promise.resolve()};
  class FakeWS{
    constructor(url,protocols){this.url=url;this.protocols=protocols;this.readyState=0;this.protocol='';this.sent=[];this.bufferedAmount=0;this.closedWith=null;W.sockets.push(this);}
    send(d){this.sent.push(JSON.parse(d));}
    close(code){this.closedWith=code;this.readyState=3;}
    open(){this.readyState=1;this.protocol='realtime';this.onopen&&this.onopen({});}
    emit(o){this.onmessage&&this.onmessage({data:JSON.stringify(o)});}
    serverClose(code,reason){this.readyState=3;this.onclose&&this.onclose({code,reason});}
  }
  function FakeTap(stream,chunkMs,onChunk,outRate){Object.assign(this,{stream,chunkMs,onChunk,outRate,inRate:48000,started:false,stopped:false});W.taps.push(this);}
  FakeTap.prototype.start=function(){this.started=true;return Promise.resolve();};
  FakeTap.prototype.stop=function(){this.stopped=true;};
  class FakeNode{
    constructor(ac,name,o){this.name=name;this.opts=o;this.msgs=[];this.port={postMessage:(m)=>this.msgs.push(m),onmessage:null};W.nodes.push(this);}
    connect(n){this.to=n;}disconnect(){this.disconnected=true;}
  }
  function FakeAC(){
    if(opts.noAudio)throw new Error('no audio');
    this.state='running';this.destination={id:'destination'};this.currentTime=0;
    this.audioWorklet={addModule:(u)=>{W.modules.push(u);return W.moduleReady;}};
  }
  FakeAC.prototype.createGain=function(){return {id:'gain',gain:{value:1},connect(n){this.to=n;},disconnect(){}};};
  FakeAC.prototype.createDynamicsCompressor=function(){const p=()=>({value:0});return {id:'limiter',threshold:p(),knee:p(),ratio:p(),attack:p(),release:p(),connect(n){this.to=n;},disconnect(){}};};
  FakeAC.prototype.resume=function(){return Promise.resolve();};
  FakeAC.prototype.close=function(){return Promise.resolve();};
  const ctx={console,String,Number,Object,JSON,Math,Array,Error,Promise,isFinite,RegExp,Date,encodeURIComponent,
    Float32Array,Int16Array,Uint8Array,ArrayBuffer,DataView,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,
    btoa:(s)=>Buffer.from(s,'binary').toString('base64'),atob:(s)=>Buffer.from(s,'base64').toString('binary'),
    WebSocket:FakeWS,SttPcmTap:FakeTap,AudioWorkletNode:FakeNode,Blob:class{constructor(p){this.parts=p;}},
    URL:{createObjectURL:()=>'blob:worklet',revokeObjectURL:()=>{}},
    window:{AudioContext:FakeAC},document:{createElement:()=>({})},
    fetch:(url,init)=>{W.fetches.push({url,init:J({method:init.method,headers:init.headers,body:init.body})});
      if(W.fetchReply==='unreachable')return Promise.reject(new TypeError('Failed to fetch'));
      const r=W.fetchReply||{status:200,json:{value:SECRET,expires_at:1}};
      return Promise.resolve({ok:r.status>=200&&r.status<300,status:r.status,json:()=>Promise.resolve(r.json),text:()=>Promise.resolve(r.text||JSON.stringify(r.json||{}))});},
    S:{running:true,seq:0,entries:[]},sessionGen:1,engines:[],
    CFG:Object.assign({sttProvider:'realtime',sttModel:'eleven_realtime_v1_mini',langA:'ja',langB:'en',provider:'deepseek',rtCardSeconds:10,rtVolume:100,rtElevenLanguage:'source'},opts.cfg||{}),
    KEYS:Object.assign({'stt:elevenlabs':EL_KEY,eleven:TTS_KEY,'stt:realtime':OAI_KEY,openai:OAI_KEY},opts.keys||{}),
    langOf:(seat)=>seat==='A'?ctx.CFG.langA:ctx.CFG.langB,
    dlog:(cat,ev,data)=>W.logs.push({cat,ev,data:J(data||{})}),redact:(s)=>String(s).split(EL_KEY).join('[KEY]'),
    toast:(m)=>W.toasts.push(String(m)),render:()=>{W.renders++;},updateStatus:()=>{},stopAll:()=>{W.stopAll++;ctx.S.running=false;},
    addEntry:(seat,text,interim)=>{const e={id:'e'+(++ctx.S.seq),seat,srcText:text,dstText:'',interim:!!interim};ctx.S.entries.push(e);return e;},
    $:()=>null};
  vm.createContext(ctx);vm.runInContext(CODE,ctx);
  ctx.KEYS[ctx.CFG.provider]=TRANS_KEY;   /* 翻訳のキー（借りてはいけない） */
  ctx.RealtimeEngine.prototype.startMeter=function(){};
  ctx.W=W;return ctx;
}
function track(){return {readyState:'live',enabled:true,muted:false,label:'mic',addEventListener(){},removeEventListener(){}};}
function engine(c,seat){
  const t=track(),stream={getAudioTracks:()=>[t],getTracks:()=>[t]};
  const e=new c.RealtimeEngine(seat||'A',stream,{route:'mic',isMic:true,ownsStream:false});c.engines.push(e);return e;
}
/* 一時キーの発行から WebSocket が開いて PCM を流し始めるまで。 */
async function connected(c,seat){
  const e=engine(c,seat),p=e.start();
  await flush();const ws=c.W.sockets[c.W.sockets.length-1];assert.ok(ws,'a socket must be opened after the secret');
  ws.open();await p;return {e,ws};
}
const tests=[];
const test=async(name,fn)=>{await fn();tests.push(name);};

(async()=>{
await test('models: the realtime list offers gpt-realtime-translate and both Eleven Realtime models; eleven_ picks ElevenLabs',()=>{
  const c=world();
  assert.deepEqual(J(c.STT_MODELS.realtime.map(m=>m.id)),['gpt-realtime-translate','eleven_realtime_v1_mini','eleven_realtime_v1_max']);
  assert.equal(c.realtimeVendor('eleven_realtime_v1_max'),'elevenlabs');assert.equal(c.realtimeVendor('gpt-realtime-translate'),'openai');
  c.CFG.sttModel='';assert.equal(c.realtimeModel(),'gpt-realtime-translate','empty falls back to the OpenAI model');
  c.CFG.sttModel='(なし)';assert.equal(c.realtimeModel(),'gpt-realtime-translate');
  c.CFG.sttProvider='openai';c.CFG.sttModel='eleven_realtime_v1_mini';assert.equal(c.realtimeModel(),'gpt-realtime-translate','only the realtime provider reads the model');
});
await test('keys: Eleven Realtime uses only the ElevenLabs key (STT field, then the TTS field), never OpenAI or the translation key',()=>{
  const c=world();
  assert.equal(c.realtimeKey(),EL_KEY);assert.equal(c.sttKey(),EL_KEY);assert.equal(c.sttKeySlot(),'stt:elevenlabs');
  delete c.KEYS['stt:elevenlabs'];assert.equal(c.realtimeKey(),TTS_KEY,'falls back to the ElevenLabs TTS key');
  delete c.KEYS.eleven;assert.equal(c.realtimeKey(),'');assert.equal(c.sttKey(),'','no OpenAI, realtime or translation key is borrowed');
  c.CFG.sttModel='gpt-realtime-translate';assert.equal(c.realtimeKey(),OAI_KEY,'the OpenAI model keeps its old key order');
  assert.equal(c.sttKeySlot(),'stt:realtime');
});
await test('secret: one POST to the ElevenLabs issuer with xi-api-key and the whole session; the key is not in the body',async()=>{
  const c=world(),e=engine(c);e.start().catch(()=>{});await flush();
  assert.equal(c.W.fetches.length,1);const f=c.W.fetches[0];
  assert.equal(f.url,'https://api.elevenlabs.io/v1/convai/realtime/client_secrets');assert.equal(f.init.method,'POST');
  assert.deepEqual(f.init.headers,{'xi-api-key':EL_KEY,'Content-Type':'application/json'},'no Authorization header');
  assert.ok(!f.init.body.includes(EL_KEY)&&!f.init.body.includes(OAI_KEY)&&!f.init.body.includes(TRANS_KEY));
  const s=JSON.parse(f.init.body).session;
  assert.equal(s.type,'realtime');assert.equal(s.model,'eleven_realtime_v1_mini');assert.deepEqual(s.output_modalities,['audio']);
  assert.deepEqual(s.audio.input.format,{type:'audio/pcm',rate:24000});
  assert.deepEqual(s.audio.input.transcription,{language:'ja'},'default: the speaker\'s language');
  assert.deepEqual(s.audio.input.turn_detection,{type:'semantic_vad',eagerness:'high',create_response:true,interrupt_response:false});
  assert.deepEqual(s.audio.output,{format:{type:'audio/pcm'}},'no voice: ElevenLabs default');
  assert.match(s.instructions,/not an assistant/);assert.match(s.instructions,/speaking Japanese\. Interpret each thing they say into English\./);
  assert.match(s.instructions,/Do not answer questions/);
  e.stop();
});
await test('session: the language setting and the direction pick the code; Chinese variants keep their names',async()=>{
  let c=world({cfg:{rtElevenLanguage:'target'}}),e=engine(c);e.start().catch(()=>{});await flush();
  assert.equal(JSON.parse(c.W.fetches[0].init.body).session.audio.input.transcription.language,'en');e.stop();
  c=world({cfg:{langA:'zh-TW',langB:'pt',sttModel:'eleven_realtime_v1_max'}});e=engine(c,'B');e.start().catch(()=>{});await flush();
  const s=JSON.parse(c.W.fetches[0].init.body).session;
  assert.equal(s.model,'eleven_realtime_v1_max');assert.equal(s.audio.input.transcription.language,'pt','B speaks Portuguese');
  assert.match(s.instructions,/speaking Portuguese\. Interpret each thing they say into Traditional Chinese\./);
  assert.equal(c.rtElevenLanguageCode('zh-TW'),'zh');e.stop();
});
await test('socket: the model goes in the URL and only the ephemeral secret goes in the subprotocol',async()=>{
  const c=world(),{e,ws}=await connected(c);
  assert.equal(ws.url,'wss://api.elevenlabs.io/v1/convai/realtime?model=eleven_realtime_v1_mini');
  assert.deepEqual(J(ws.protocols),['realtime','openai-insecure-api-key.'+SECRET]);
  assert.ok(![ws.url].concat(ws.protocols).some(x=>x.includes(EL_KEY)),'the ElevenLabs key never reaches the socket');
  assert.equal(e.connected,true);assert.equal(e.connectStage,'connected');
  const log=c.W.logs.find(l=>l.ev==='connected');
  assert.deepEqual(log.data,{seat:'A',route:'mic',transport:'websocket',model:'eleven_realtime_v1_mini',targetLanguage:'en',conversationLanguage:'ja'});
  assert.ok(!JSON.stringify(c.W.logs).includes(SECRET),'the secret is not logged');
  e.stop();
});
await test('audio in: PCM16 at 24 kHz in 100 ms chunks as input_audio_buffer.append; nothing before open; drops under backlog',async()=>{
  const c=world(),{e,ws}=await connected(c),tap=c.W.taps[0];
  assert.equal(tap.outRate,24000);assert.equal(tap.chunkMs,100);assert.equal(tap.started,true);
  const pcm=Int16Array.from([0,1,-1,32767,-32768]);tap.onChunk(pcm);
  assert.deepEqual(ws.sent,[{type:'input_audio_buffer.append',audio:Buffer.from(pcm.buffer).toString('base64')}]);
  ws.bufferedAmount=2<<20;tap.onChunk(pcm);tap.onChunk(pcm);ws.bufferedAmount=0;
  assert.equal(ws.sent.length,1);assert.equal(e.sent.dropped,2);
  assert.equal(c.W.logs.filter(l=>l.ev==='send-backlog').length,1,'the backlog is logged once');
  ws.readyState=2;tap.onChunk(pcm);assert.equal(ws.sent.length,1,'a closing socket gets nothing');
  e.stop();
});
await test('cards: one card per turn; transcription and translation land on it; response.done closes it',async()=>{
  const c=world(),{e,ws}=await connected(c);
  ws.emit({type:'session.created',session:{model:'eleven_realtime_v1_mini',audio:{output:{voice:'v'},input:{transcription:{language:'ja'}}}}});
  ws.emit({type:'input_audio_buffer.speech_started',item_id:'i1'});
  ws.emit({type:'input_audio_buffer.committed',item_id:'i1'});
  assert.equal(c.S.entries.length,0,'no card before any text');
  ws.emit({type:'conversation.item.input_audio_transcription.delta',item_id:'i1',delta:'こん'});
  ws.emit({type:'conversation.item.input_audio_transcription.delta',item_id:'i1',delta:'にちは'});
  ws.emit({type:'response.created',response:{id:'r1'}});
  ws.emit({type:'response.output_audio_transcript.delta',response_id:'r1',delta:'Hel'});
  ws.emit({type:'response.output_audio_transcript.delta',response_id:'r1',delta:'lo.'});
  ws.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'こんにちは。'});
  assert.equal(c.S.entries.length,1);const a=c.S.entries[0];
  assert.equal(a.srcText,'こんにちは。');assert.equal(a.dstText,'Hello.');assert.equal(a.interim,true);
  assert.deepEqual(J(a.rtWindow),{mode:'turn',timing:'turn',estimated:false,closedBy:null});
  assert.equal(c.realtimeCardLabel(a),'● 受信中');
  ws.emit({type:'response.output_audio_transcript.done',response_id:'r1',transcript:'Hello.'});
  ws.emit({type:'response.done',response:{id:'r1',status:'completed'}});
  assert.equal(a.interim,false);assert.equal(a.rtWindow.closedBy,'response');assert.equal(c.realtimeCardLabel(a),'✓ 訳し終わり');
  ws.emit({type:'input_audio_buffer.committed',item_id:'i2'});
  ws.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'i2',transcript:'次です。'});
  assert.equal(c.S.entries.length,2,'the next turn is a new card');assert.equal(c.S.entries[1].srcText,'次です。');
  const s=c.W.logs.find(l=>l.ev==='session');assert.deepEqual(s.data,{seat:'A',type:'session.created',model:'eleven_realtime_v1_mini',voice:'v',language:'ja'});
  assert.ok(!JSON.stringify(c.W.logs).includes('こんにちは')&&!JSON.stringify(c.W.logs).includes('Hello'),'logs carry lengths, not words');
  e.stop();
  assert.equal(c.S.entries[1].interim,false);assert.equal(c.S.entries[1].rtWindow.closedBy,'stop');
});
await test('pairing: responses follow committed turns in order, even when a transcription arrives late',async()=>{
  const c=world(),{e,ws}=await connected(c);
  ws.emit({type:'input_audio_buffer.committed',item_id:'i1'});ws.emit({type:'input_audio_buffer.committed',item_id:'i2'});
  ws.emit({type:'response.created',response:{id:'r1'}});ws.emit({type:'response.output_audio_transcript.delta',response_id:'r1',delta:'One.'});
  ws.emit({type:'response.done',response:{id:'r1',status:'completed'}});
  ws.emit({type:'response.created',response:{id:'r2'}});ws.emit({type:'response.output_audio_transcript.delta',response_id:'r2',delta:'Two.'});
  ws.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'i2',transcript:'二。'});
  ws.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'一。'});
  const [a,b]=c.S.entries;
  assert.equal(a.dstText,'One.');assert.equal(a.srcText,'一。','a late transcription goes to its own, already closed card');
  assert.equal(a.interim,false);
  assert.equal(b.dstText,'Two.');assert.equal(b.srcText,'二。');assert.equal(b.interim,true);
  /* 応答が文字起こしより先に来て、committed も無いとき */
  ws.emit({type:'response.done',response:{id:'r2'}});
  ws.emit({type:'response.created',response:{id:'r3'}});ws.emit({type:'response.output_audio_transcript.delta',response_id:'r3',delta:'Three.'});
  ws.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'i3',transcript:'三。'});
  assert.equal(c.S.entries.length,3);assert.equal(c.S.entries[2].srcText,'三。');assert.equal(c.S.entries[2].dstText,'Three.');
  e.stop();
});
await test('silence: a turn with no words and an empty answer makes no card',async()=>{
  const c=world(),{e,ws}=await connected(c);
  ws.emit({type:'input_audio_buffer.committed',item_id:'i1'});
  ws.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'  '});
  ws.emit({type:'response.created',response:{id:'r1'}});ws.emit({type:'response.output_audio_transcript.done',response_id:'r1',transcript:''});
  ws.emit({type:'response.done',response:{id:'r1',status:'completed'}});
  assert.equal(c.S.entries.length,0);e.stop();
});
await test('audio out: one worklet on the realtime gain; chunks, rearm and end stay in order while it loads',async()=>{
  let ready;const c=world({moduleReady:new Promise(r=>{ready=r;})}),{e,ws}=await connected(c);
  const pcm=Int16Array.from([0,16384,-16384,32767]),b64=Buffer.from(pcm.buffer).toString('base64');
  ws.emit({type:'response.created',response:{id:'r1'}});
  ws.emit({type:'response.output_audio.delta',response_id:'r1',delta:b64});
  ws.emit({type:'response.output_audio.delta',response_id:'r1',delta:b64});
  ws.emit({type:'response.output_audio.done',response_id:'r1'});
  ws.emit({type:'response.created',response:{id:'r2'}});
  assert.equal(c.W.nodes.length,0,'not built until the module loads');assert.equal(c.W.modules.length,1);
  ready();await flush();
  assert.equal(c.W.nodes.length,1);const n=c.W.nodes[0];
  assert.equal(n.name,'di-openai-pcm-player');assert.deepEqual(J(n.opts.processorOptions),{sourceRate:24000,startSamples:3600});
  assert.equal(n.to&&n.to.id,'gain','through the realtime volume and limiter');
  assert.deepEqual(n.msgs.map(m=>m.type),['chunk','chunk','end','rearm']);
  assert.deepEqual([...n.msgs[0].samples],[0,0.5,-0.5,32767/32768]);
  ws.emit({type:'response.audio.delta',delta:b64});              /* the beta name still plays */
  assert.equal(n.msgs[n.msgs.length-1].type,'chunk');
  assert.equal(e.outputMode,'gain');
  e.stop();
  assert.deepEqual(J(n.msgs[n.msgs.length-1]),{type:'reset'});assert.equal(n.disconnected,true);
});
await test('audio out: no Web Audio means subtitles only, with one notice',async()=>{
  const c=world({noAudio:true}),{e,ws}=await connected(c);
  const b64=Buffer.from(Int16Array.from([1,2]).buffer).toString('base64');
  ws.emit({type:'response.output_audio.delta',delta:b64});await flush();
  ws.emit({type:'response.output_audio.delta',delta:b64});await flush();
  assert.equal(c.W.nodes.length,0);assert.equal(e.outputMode,'none');
  assert.equal(c.W.toasts.filter(t=>t.includes('訳の音声を鳴らせません')).length,1);
  ws.emit({type:'response.output_audio_transcript.delta',delta:'Still here.'});
  assert.equal(c.S.entries[0].dstText,'Still here.');assert.equal(e.connected,true);
  e.stop();
});
await test('errors: server errors are shown redacted; a failed response says why',async()=>{
  const c=world(),{e,ws}=await connected(c);
  ws.emit({type:'error',error:{type:'invalid_request_error',code:'bad',message:'bad key '+EL_KEY}});
  assert.ok(c.W.toasts.some(t=>t.startsWith('Eleven Realtime: bad key [KEY]')));
  assert.ok(!JSON.stringify(c.W.logs).includes(EL_KEY)&&!c.W.toasts.join().includes(EL_KEY));
  ws.emit({type:'response.created',response:{id:'r1'}});
  ws.emit({type:'response.done',response:{id:'r1',status:'failed',status_details:{error:{code:'x',message:'quota'}}}});
  assert.ok(c.W.toasts.some(t=>t==='Eleven Realtime: quota'));
  e.stop();
});
await test('close: before open the start fails with the code; after open the engine stops and says so',async()=>{
  let c=world(),e=engine(c),p=e.start();await flush();
  c.W.sockets[0].serverClose(1008,'invalid secret');
  await assert.rejects(p,(err)=>/閉じました（1008：invalid secret）/.test(err.message)&&err.rtStage==='socket');
  assert.equal(e.dead,true);
  c=world();const r=await connected(c);
  r.ws.serverClose(1000,'max duration');
  assert.equal(r.e.dead,true);assert.equal(c.W.stopAll,1,'the last direction stops the session');
  assert.ok(c.W.toasts.some(t=>t.includes('接続が切れました（1000：max duration）')));
  assert.equal(c.W.taps[0].stopped,true);
});
await test('secret failures: HTTP errors, an unreachable issuer and a missing value stop before any socket',async()=>{
  let c=world({fetchReply:{status:401,text:'{"detail":"invalid api key"}'}}),e=engine(c);
  await assert.rejects(e.start(),(err)=>/401/.test(err.message)&&err.rtStage==='secret');
  assert.equal(c.W.sockets.length,0);
  c=world({fetchReply:{status:200,json:{expires_at:1}}});e=engine(c);
  await assert.rejects(e.start(),/一時キーを取得できませんでした/);assert.equal(c.W.sockets.length,0);
  c=world({fetchReply:'unreachable'});e=engine(c);
  await assert.rejects(e.start(),(err)=>/api\.elevenlabs\.io）へ届きませんでした.*拡張版で試してください/.test(err.message)&&err.rtStage==='secret');
  c=world({keys:{'stt:elevenlabs':'',eleven:''}});e=engine(c);
  await assert.rejects(e.start(),/ElevenLabsのAPIキーが未設定です/);assert.equal(c.W.fetches.length,0);
});
await test('stop: closes the socket with 1000, drops the handlers, stops the PCM tap and cancels a pending open',async()=>{
  let c=world(),{e,ws}=await connected(c);
  e.stop();assert.equal(ws.closedWith,1000);assert.equal(ws.onmessage,null);assert.equal(c.W.taps[0].stopped,true);
  assert.equal(e.ws,null);assert.equal(e.pcm,null);
  c=world();e=engine(c);const p=e.start();await flush();const w2=c.W.sockets[0];
  e.stop();await assert.rejects(p,(err)=>err.cancelled===true);assert.equal(w2.closedWith,1000,'closing while connecting');
});
await test('probe: one minimal secret request; 401 hints at the key permission; no key is refused locally',async()=>{
  let c=world();assert.match(await c.rtElevenProbe(),/Eleven Realtime（eleven_realtime_v1_mini）の一時キーを発行できました/);
  assert.equal(c.W.fetches[0].url,'https://api.elevenlabs.io/v1/convai/realtime/client_secrets');
  assert.deepEqual(JSON.parse(c.W.fetches[0].init.body),{session:{type:'realtime',model:'eleven_realtime_v1_mini'}});
  assert.equal(c.W.fetches[0].init.headers['xi-api-key'],EL_KEY);
  c=world({fetchReply:{status:401,text:'nope'}});await assert.rejects(c.rtElevenProbe(),/HTTP 401 nope（キーの権限で ElevenAgents/);
  c=world({keys:{'stt:elevenlabs':'',eleven:''}});await assert.rejects(c.rtElevenProbe(),/APIキーが未入力です/);assert.equal(c.W.fetches.length,0);
});
await test('OpenAI is unchanged: gpt-realtime-translate still asks OpenAI for a translation secret with its own key',async()=>{
  const c=world({cfg:{sttModel:'gpt-realtime-translate'}}),e=engine(c);e.start().catch(()=>{});await flush();
  const f=c.W.fetches[0];assert.equal(f.url,'https://api.openai.com/v1/realtime/translations/client_secrets');
  assert.equal(f.init.headers.Authorization,'Bearer '+OAI_KEY);assert.ok(!('xi-api-key' in f.init.headers));
  assert.equal(JSON.parse(f.init.body).session.model,'gpt-realtime-translate');assert.equal(c.W.sockets.length,0);
  e.stop();
});
await test('player worklet: rearm waits for a fresh lead-in only when idle; end lets a short tail play',()=>{
  const c=world();let Proc=null;
  const w={Math,Float32Array,sampleRate:48000,AudioWorkletProcessor:class{constructor(){this.port={posted:[],postMessage(m){this.posted.push(m);}};}},
    registerProcessor:(name,cls)=>{assert.equal(name,'di-openai-pcm-player');Proc=cls;}};
  vm.createContext(w);vm.runInContext(c.oaiPcmWorkletSource(),w);
  const p=new Proc({processorOptions:{sourceRate:24000,startSamples:3600}}),out=()=>[[new Float32Array(128)]];
  const msg=(m)=>p.port.onmessage({data:m}),run=(n)=>{let o;for(let i=0;i<n;i++){o=out();p.process([],o);}return o[0][0];};
  msg({type:'chunk',samples:new Float32Array(1000).fill(0.5)});
  assert.ok(run(1).every(v=>v===0),'waits for the lead-in');
  msg({type:'end'});assert.ok(run(1).some(v=>v!==0),'end lets a short answer play');
  run(40);assert.ok(p.port.posted.some(m=>m.type==='drained'));
  msg({type:'rearm'});msg({type:'chunk',samples:new Float32Array(1000).fill(0.5)});
  assert.ok(run(1).every(v=>v===0),'after rearm the next answer waits for its lead-in again');
  msg({type:'chunk',samples:new Float32Array(3000).fill(0.5)});assert.ok(run(1).some(v=>v!==0));
  msg({type:'rearm'});assert.ok(run(1).some(v=>v!==0),'rearm while playing changes nothing');
});
console.log(JSON.stringify({passed:tests.length,tests},null,2));
})().catch((err)=>{console.error(err);process.exit(1);});
