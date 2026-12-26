'use strict';
/* OpenAI の文字起こしモデルの受入試験。whisper-1 と gpt-4o 系は 2027-02-26 に提供が終わる（公式の deprecations）。
 * 後継の gpt-transcribe は、言語を language ではなく languages、用語を keywords、文脈を prompt で受け取る。 */
const path=require('node:path'),fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace(/\r\n/g,'\n');
const lines=src.split('\n');
function block(startsWith){
  const i=lines.findIndex(l=>l.startsWith(startsWith));
  assert.ok(i>=0,'block not found: '+startsWith);
  for(let j=i;j<lines.length;j++) if(lines[j]==='}'||lines[j]==='};'||lines[j]==='];') return lines.slice(i,j+1).join('\n');
  throw new Error('unterminated: '+startsWith);
}
const line=(p)=>{const l=lines.find(l=>l.startsWith(p));assert.ok(l,'line not found: '+p);return l;};
const plain=(x)=>JSON.parse(JSON.stringify(x));
function world(o={}){
  const sent=[],saved={};
  function FormData(){this.fields=[];}
  FormData.prototype.append=function(k,v){this.fields.push([k,v]);};
  const ctx={console,String,Object,JSON,Math,Promise,Error,Array,Date,FormData,
    CFG:Object.assign({langA:'ja',langB:'en',sttProvider:'openai',sttModel:'gpt-transcribe',glossary:[],ctx:''},o.cfg||{}),
    S:{autoMode:!!o.auto},micSeats:()=>['A','B'],STT_LIVE_PROVIDERS:{},
    STT_BASE:{openai:'https://stt.example/v1'},sttKey:()=>'k',chk:(r)=>r,dlog:()=>{},
    persistSetting:(k,v)=>{saved[k]=v;},
    fetch:(url,opt)=>{sent.push(opt.body.fields);return Promise.resolve({text:'ok',languages:[]});}};
  vm.createContext(ctx);
  vm.runInContext([block('var LANGS = ['),line('function L(code)'),block('var STT_MODELS = {'),block('function normList('),line('function firstId('),
    line('function defaultSttModel('),block('function openaiSttRetireDate('),line('var OPENAI_STT_FIXED'),block('function openaiSttRetiredFix('),
    block('function openaiSttRetireNote('),block('function openaiSttSorted('),block('function classifyModels('),block('function fourOFileModel(').split('\n').slice(0,2).join('\n'),
    block('function sttAutoDetect('),block('function sttCall(')].join('\n'),ctx);
  const send=async(lang,ro)=>{await ctx.sttCall({type:'audio/webm'},lang,ro||{});const f=sent[sent.length-1];
    return (k)=>plain(f.filter(x=>x[0]===k).map(x=>x[1]));};
  return {ctx,saved,send};
}
const tests=[];const test=async(n,f)=>{await f();tests.push(n);};
(async()=>{
await test('the default is gpt-transcribe, and every model that will shut down says so',()=>{
  const {ctx}=world();
  assert.equal(ctx.defaultSttModel('openai'),'gpt-transcribe');
  ctx.STT_MODELS.openai.forEach(m=>assert.equal(/2027-02-26/.test(m.note),!!ctx.openaiSttRetireDate(m.id),m.id));
  assert.equal(ctx.openaiSttRetireDate('gpt-live-transcribe'),'');
  assert.equal(ctx.openaiSttRetireDate('gpt-4o-mini-transcribe-2025-12-15'),'2027-02-26');
  assert.equal(ctx.openaiSttRetireDate('gpt-4o-mini-transcribe-2025-03-20'),'2027-01-20');
  assert.equal(ctx.openaiSttRetireDate('whisper-large-v3'),'','Groq models are not affected');
});
await test('gpt-transcribe gets languages, keywords and the context, never language or a task instruction',async()=>{
  const get=await world({cfg:{ctx:'四半期の予算会議',glossary:[{s:'深津'},{s:'<b>'},{s:'a\nb'},{s:'x'.repeat(51)},{s:' AC-42 '}]}}).send('ja');
  assert.deepEqual(get('languages[]'),['ja']);assert.deepEqual(get('language'),[]);
  assert.deepEqual(get('keywords[]'),['深津','AC-42'],'a word the API rejects is left out');
  assert.deepEqual(get('prompt'),['四半期の予算会議']);
});
await test('with AUTO both languages are sent; Chinese keeps its script; no context means no prompt',async()=>{
  const w=world({auto:true,cfg:{langB:'zh-TW'}}),get=await w.send('ja');
  assert.deepEqual(get('languages[]'),['ja','zh-tw']);assert.deepEqual(get('prompt'),[]);
  const same=await world({auto:true,cfg:{langB:'ja'}}).send('ja');assert.deepEqual(same('languages[]'),['ja']);
});
await test('the older models are still sent the way they accept',async()=>{
  const get=await world({cfg:{sttModel:'gpt-4o-mini-transcribe',glossary:[{s:'深津'}]}}).send('ja');
  assert.deepEqual(get('language'),['ja']);assert.deepEqual(get('languages[]'),[]);assert.deepEqual(get('keywords[]'),[]);
  assert.match(get('prompt')[0],/Terminology: 深津/);
});
await test('a saved model stays until its shutdown date, then becomes gpt-transcribe',()=>{
  const before=Date.parse('2027-02-25T23:59:59Z'),after=Date.parse('2027-02-26T00:00:00Z');
  const w=world({cfg:{sttModel:'gpt-4o-mini-transcribe'}});
  assert.equal(w.ctx.openaiSttRetiredFix(before),false);assert.equal(w.ctx.CFG.sttModel,'gpt-4o-mini-transcribe');
  assert.match(w.ctx.openaiSttRetireNote(),/2027-02-26/);
  assert.equal(w.ctx.openaiSttRetiredFix(after),true);assert.equal(w.ctx.CFG.sttModel,'gpt-transcribe');assert.equal(w.saved.sttModel,'gpt-transcribe');
  assert.equal(w.ctx.openaiSttRetireNote(),'');
  const live=world({cfg:{sttModel:'gpt-live-transcribe'}});assert.equal(live.ctx.openaiSttRetiredFix(after),false);
  const groq=world({cfg:{sttProvider:'openrouter',sttModel:'whisper-1'}});assert.equal(groq.ctx.openaiSttRetiredFix(after),false);
  assert.match(world({cfg:{sttModel:'gpt-4o-transcribe-diarize'}}).ctx.openaiSttRetireNote(),/話者分離はありません/);
});
await test('a fetched list puts current models first and leaves out models that cannot transcribe a recording',()=>{
  const {ctx}=world();
  const c=ctx.classifyModels(['whisper-1','gpt-4o-mini-transcribe-2025-12-15','gpt-4o-transcribe','gpt-live-transcribe','gpt-transcribe','gpt-realtime-whisper','gpt-live-1.2','gpt-live-1','gpt-5.6-luna']);
  assert.deepEqual(plain(c.chat).map(m=>m.id),['gpt-5.6-luna'],'gpt-live-1.x is a voice conversation model, not a translation model');
  const s=plain(ctx.openaiSttSorted(c.stt));
  assert.deepEqual(s.map(m=>m.id),['gpt-transcribe','gpt-live-transcribe','gpt-4o-transcribe','whisper-1','gpt-4o-mini-transcribe-2025-12-15']);
  assert.match(s[4].note,/2027-02-26/);
});
await test('gpt-transcribe uses the recording limit and the tail carry, directly and through OpenRouter',()=>{
  const {ctx}=world();
  assert.equal(ctx.fourOFileModel('gpt-transcribe'),true);assert.equal(ctx.fourOFileModel('gpt-4o-transcribe-diarize'),true);
  assert.equal(ctx.fourOFileModel('gpt-live-transcribe'),false);assert.equal(ctx.fourOFileModel('whisper-1'),false);
  ctx.CFG.sttProvider='openrouter';assert.equal(ctx.fourOFileModel('openai/gpt-transcribe'),true);assert.equal(ctx.fourOFileModel('gpt-transcribe'),false);
});
console.log(JSON.stringify({test:'openai-stt',passed:tests.length,tests}));
})().catch(e=>{console.error(e);process.exit(1);});
