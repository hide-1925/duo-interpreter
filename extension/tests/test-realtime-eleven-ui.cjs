/* Eleven Realtime の同時通訳を実ブラウザで通す（v1.55.0）。
   本物の AudioWorklet で 440Hz の音を PCM16・24kHz にして偽の WebSocket へ送り、偽のサーバーが返す
   訳の音声（PCM16・24kHz）を本物の再生用 Worklet で鳴らす。ElevenLabs へは接続しない。
   確かめるのは、一時キーの発行先・接続先とサブプロトコル・送る音声の形（100ms＝4,800バイト）・
   受信から1発話1枚のカードができること・訳の音声が同時通訳の音量の経路から鳴ること・止めたときの終わり方。
   playwright が必要なので gate ではなく E2E 側で回す。 */
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
let chromium;
try{ ({chromium}=require('playwright')); }
catch(err){
  console.error('playwright を解決できません。NODE_PATH=$(npm root -g) を付けて実行してください。');
  process.exit(2);
}
const HTML=fs.readFileSync(path.join(__dirname,'../../index.html'));
const tests=[];

(async()=>{
  const server=http.createServer((q,r)=>{r.setHeader('content-type','text/html; charset=utf-8');r.end(HTML);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch({headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
    const page=await browser.newPage();
    const pageErrors=[];page.on('pageerror',e=>pageErrors.push(String(e).slice(0,300)));
    await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'load'});await page.waitForTimeout(1000);
    const r=await page.evaluate(async()=>{
      const wait=(ms)=>new Promise(res=>setTimeout(res,ms)),out={};
      window.__ws=[];window.__fetch=[];
      window.WebSocket=class{
        constructor(url,protocols){this.url=url;this.protocols=protocols;this.readyState=0;this.sent=[];this.bufferedAmount=0;window.__ws.push(this);
          setTimeout(()=>{this.readyState=1;this.protocol='realtime';if(this.onopen)this.onopen({});},20);}
        send(d){this.sent.push(d);}
        close(code){this.closedWith=code;this.readyState=3;}
        emit(o){if(this.onmessage)this.onmessage({data:JSON.stringify(o)});}
      };
      window.fetch=(url,opts)=>{window.__fetch.push({url:String(url),method:opts&&opts.method,headers:opts&&opts.headers,body:opts&&opts.body});
        return Promise.resolve({ok:true,status:200,headers:{get:()=>''},json:()=>Promise.resolve({value:'eph-secret-abc123',expires_at:1}),text:()=>Promise.resolve('')});};
      const ac=new AudioContext(),osc=ac.createOscillator(),dest=ac.createMediaStreamDestination();
      osc.frequency.value=440;osc.connect(dest);osc.start();
      KEYS['stt:elevenlabs']='account-key-abcdef';
      CFG.sttProvider='realtime';CFG.sttModel='eleven_realtime_v1_mini';CFG.langA='ja';CFG.langB='en';CFG.rtElevenLanguage='source';
      S.running=true;
      realtimePreparePlayback();
      const eng=new RealtimeEngine('A',dest.stream,{route:'mic',isMic:true,ownsStream:false});engines.push(eng);
      await eng.start();
      await wait(900);
      const ws=window.__ws[0],frames=ws.sent.map(s=>JSON.parse(s));
      out.fetch=window.__fetch.map(f=>({url:f.url,method:f.method,headers:f.headers,session:JSON.parse(f.body).session.model}));
      out.url=ws.url;out.protocols=ws.protocols;out.connected=eng.connected;
      out.types=[...new Set(frames.map(f=>f.type))];
      const bytes=frames.map(f=>atob(f.audio).length);out.frameBytes=bytes;
      const last=atob(frames[frames.length-1].audio),u=new Uint8Array(last.length);for(let i=0;i<last.length;i++)u[i]=last.charCodeAt(i);
      const pcm=new Int16Array(u.buffer);out.rms=Math.sqrt(pcm.reduce((s,v)=>s+v*v,0)/pcm.length);
      /* 訳の音声の経路に Analyser をつなぎ、鳴っているかを測る。 */
      const p=RT_PLAYBACK,an=p.ac.createAnalyser();an.fftSize=2048;p.gain.connect(an);
      const level=()=>{const b=new Float32Array(an.fftSize);an.getFloatTimeDomainData(b);return Math.sqrt(b.reduce((s,v)=>s+v*v,0)/b.length);};
      out.before=level();
      const tone=new Int16Array(24000*0.6);for(let i=0;i<tone.length;i++)tone[i]=Math.round(0.4*32767*Math.sin(2*Math.PI*330*i/24000));
      const b64=(a)=>{const v=new Uint8Array(a.buffer,a.byteOffset,a.byteLength);let s='';for(let i=0;i<v.length;i++)s+=String.fromCharCode(v[i]);return btoa(s);};
      ws.emit({type:'session.created',session:{model:'eleven_realtime_v1_mini'}});
      ws.emit({type:'input_audio_buffer.committed',item_id:'i1'});
      ws.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'今日は晴れです。'});
      ws.emit({type:'response.created',response:{id:'r1'}});
      for(let k=0;k<6;k++)ws.emit({type:'response.output_audio.delta',response_id:'r1',delta:b64(tone.subarray(k*2400,(k+1)*2400))});
      ws.emit({type:'response.output_audio_transcript.delta',response_id:'r1',delta:'It is sunny today.'});
      await wait(300);
      out.during=level();out.outputMode=eng.outputMode;out.hasNode=!!(eng.player&&eng.player.node);
      for(let k=6;k<12;k++)ws.emit({type:'response.output_audio.delta',response_id:'r1',delta:b64(tone.subarray(k*2400,(k+1)*2400))});
      ws.emit({type:'response.output_audio.done',response_id:'r1'});
      ws.emit({type:'response.done',response:{id:'r1',status:'completed'}});
      await wait(1600);   /* 1.2 秒の訳が鳴り終わるまで */
      out.after=level();
      const e=S.entries[S.entries.length-1],el=document.querySelector('[data-eid="'+e.id+'"]');
      out.card={src:e.srcText,dst:e.dstText,interim:e.interim,closedBy:e.rtWindow.closedBy,label:el?el.querySelector('.live-rec').textContent:null,
        shown:el?el.textContent.includes('It is sunny today.'):false};
      out.diag=diagSttTransport();
      eng.stop();out.closedWith=ws.closedWith;out.dead=eng.dead;
      out.logs=JSON.stringify(window.DIAG||[]).includes('eph-secret-abc123')||JSON.stringify(window.DIAG||[]).includes('account-key-abcdef');
      return out;
    });
    assert.equal(r.fetch.length,1);
    assert.deepEqual(r.fetch[0],{url:'https://api.elevenlabs.io/v1/convai/realtime/client_secrets',method:'POST',
      headers:{'xi-api-key':'account-key-abcdef','Content-Type':'application/json'},session:'eleven_realtime_v1_mini'});
    assert.equal(r.url,'wss://api.elevenlabs.io/v1/convai/realtime?model=eleven_realtime_v1_mini');
    assert.deepEqual(r.protocols,['realtime','openai-insecure-api-key.eph-secret-abc123']);assert.equal(r.connected,true);
    tests.push('secret from the ElevenLabs issuer, then the socket with the model and only the ephemeral secret');
    assert.deepEqual(r.types,['input_audio_buffer.append']);
    assert.ok(r.frameBytes.length>=5,'about ten 100 ms chunks a second, got '+r.frameBytes.length);
    assert.ok(r.frameBytes.every(b=>b===4800),'every chunk is 100 ms of PCM16 at 24 kHz: '+r.frameBytes.join(','));
    assert.ok(r.rms>1000,'the 440 Hz tone arrives as audio, rms '+r.rms);
    tests.push('the real worklet sends 24 kHz PCM16 in 100 ms input_audio_buffer.append chunks');
    assert.ok(r.before<0.001,'silent before the answer: '+r.before);
    assert.equal(r.hasNode,true);assert.equal(r.outputMode,'gain');
    assert.ok(r.during>0.1,'the answer plays through the realtime gain: '+r.during);
    assert.ok(r.after<0.001,'and stops when it ends: '+r.after);
    tests.push('the translated PCM plays through the realtime volume path and ends with the answer');
    assert.deepEqual(r.card,{src:'今日は晴れです。',dst:'It is sunny today.',interim:false,closedBy:'response',label:'✓ 訳し終わり',shown:true});
    tests.push('one card per turn with the source transcript and the translation, closed by response.done');
    assert.match(r.diag,/Eleven Realtime WebSocket PCM16 24kHz/);assert.equal(r.closedWith,1000);assert.equal(r.dead,true);
    assert.equal(r.logs,false,'neither the key nor the secret is in the log');
    tests.push('stop closes the socket with 1000; diagnostics name the transport and hold no key or secret');
    assert.deepEqual(pageErrors,[],'no page errors');tests.push('no page errors');
    console.log(JSON.stringify({passed:tests.length,tests},null,2));
  }finally{
    if(browser)await browser.close();
    server.close();
  }
})().catch(err=>{console.error(err);process.exit(1);});
