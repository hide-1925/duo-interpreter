/* ストリーミング認識の設定欄（STTマルチプロバイダ開発仕様書 §10）が実ブラウザで生え、
   選んだ Provider の欄だけを出し、既存の保存経路へ相乗りするかを確かめる。
   欄は JS から注入するので index.html の静的 markup では検証できない。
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
    browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream','--no-sandbox','--autoplay-policy=no-user-gesture-required']});
    const page=await browser.newPage();
    const pageErrors=[];page.on('pageerror',e=>pageErrors.push(String(e).slice(0,300)));
    const url='http://127.0.0.1:'+server.address().port;
    await page.goto(url,{waitUntil:'load'});await page.waitForTimeout(1200);

    const r=await page.evaluate(()=>{
      const panel=document.getElementById('sttLivePanel'),out={};
      out.exists=!!panel;out.hiddenForWebSpeech=panel.style.display==='none';
      /* OpenAI を選び、モデルを gpt-live-transcribe にする（画面の onchange と同じ経路）。 */
      const prov=document.getElementById('sttProvider');prov.value='openai';prov.onchange.call(prov);
      fourOSetModel('gpt-live-transcribe');
      out.shownForLive=panel.style.display==='';
      out.openaiRow=document.getElementById('sttLive_openai').style.display==='';
      const sel=document.getElementById('sttLiveDelay');
      out.tag=sel.tagName;out.value=sel.value;
      out.options=[...sel.options].map(o=>[o.value,o.textContent]);
      out.summary=document.getElementById('sttLiveSummary').textContent;
      out.className=panel.className;
      sel.value='high';sel.dispatchEvent(new Event('change'));
      out.after=[CFG.sttLiveDelay,localStorage.getItem('di.sttLiveDelay')];
      out.summaryAfter=document.getElementById('sttLiveSummary').textContent;
      out.sent=STT_LIVE_PROVIDERS.openai.session(new SttLiveHost('openai','A',null,{})).audio.input.transcription.delay;
      /* ほかのモデルに替えると欄は消える。 */
      fourOSetModel('gpt-4o-mini-transcribe');
      out.hiddenForRest=panel.style.display==='none';
      const rn=document.getElementById('sttRetireNote');out.retireOld=[rn.style.display,rn.textContent];
      fourOSetModel('gpt-transcribe');out.retireNew=rn.style.display;out.recField=document.getElementById('fourOField').style.display;
      fourOSetModel('gpt-live-transcribe');
      return out;
    });
    assert.ok(r.exists,'the panel must be injected');tests.push('the streaming settings panel is injected');
    assert.ok(r.hiddenForWebSpeech,'hidden while Web Speech is selected');
    assert.ok(r.shownForLive&&r.openaiRow,'shown for gpt-live-transcribe');
    assert.ok(r.hiddenForRest,'hidden again for a file-based model');
    tests.push('the panel appears only while a streaming model is selected');
    assert.equal(r.retireOld[0],'');assert.match(r.retireOld[1],/gpt-4o-mini-transcribe は OpenAI が 2027-02-26/);assert.equal(r.retireNew,'none');assert.equal(r.recField,'');
    tests.push('a model that will shut down shows its date; gpt-transcribe does not, and has the recording limit');
    assert.equal(r.tag,'SELECT');assert.equal(r.value,'low');
    assert.deepEqual(r.options.map(o=>o[0]),['minimal','low','medium','high','xhigh']);
    assert.deepEqual(r.options.filter(o=>o[1].includes('（既定）')).map(o=>o[0]),['low'],'only the default carries （既定）');
    tests.push('delay is a pull-down with five values and low marked as the default');
    assert.match(r.className,/\badv\b/);assert.match(r.className,/\bpanel-form\b/);
    tests.push('the injected panel uses adv panel-form (設定UI設計指針.md §4)');
    assert.match(r.summary,/delay low/);assert.match(r.summaryAfter,/delay high/);
    assert.deepEqual(r.after,['high','high']);assert.equal(r.sent,'high');
    tests.push('a change reaches CFG, localStorage, the summary and the session that is sent');

    await page.reload({waitUntil:'load'});await page.waitForTimeout(1200);
    const again=await page.evaluate(()=>({value:document.getElementById('sttLiveDelay').value,
      shown:document.getElementById('sttLivePanel').style.display===''}));
    assert.deepEqual(again,{value:'high',shown:true});
    tests.push('the choice survives a reload');

    /* ElevenLabs・AssemblyAI・Soniox（Phase 2〜4）。 */
    const p=await page.evaluate(()=>{
      const out={},prov=document.getElementById('sttProvider');
      const vis=(id)=>{let el=document.getElementById(id);while(el){if(el.style&&el.style.display==='none')return false;el=el.parentElement;}return true;};
      const choice=(prop)=>STT_LIVE_CHOICES[prop];
      for(const id of ['elevenlabs','assemblyai','soniox']){
        prov.value=id;prov.onchange.call(prov);
        const rows=STT_LIVE_PANELS.filter(x=>x.provider===id||x.provider==='common').flatMap(x=>x.rows).filter(r=>r.prop&&!r.input);
        out[id]={panel:vis('sttLivePanel'),own:vis('sttLive_'+id),others:['openai','elevenlabs','assemblyai','soniox'].filter(x=>x!==id).map(x=>vis('sttLive_'+x)),
          chunk:vis('sttLiveRow_sttChunkMs'),model:document.getElementById('sttModel').value,
          fetchHidden:document.getElementById('fetchSttModels').style.display==='none',placeholder:document.getElementById('sttKey').placeholder,
          selects:rows.map(r=>{const el=document.getElementById(r.prop);return {prop:r.prop,tag:el.tagName,
            values:[...el.options].map(o=>o.value),marked:[...el.options].filter(o=>o.textContent.includes('（既定）')).map(o=>o.value),
            expected:choice(r.prop).values.map(v=>v[0]),def:choice(r.prop).def,value:el.value};}),
          summary:document.getElementById('sttLiveSummary').textContent};
      }
      /* Soniox の「組み合わせ」は3つの欄をまとめて変え、個別に変えると「個別に選ぶ」に戻る。 */
      const combo=document.getElementById('sttSonioxPreset');out.comboStart=combo.value;
      combo.value='fast';combo.dispatchEvent(new Event('change'));
      out.fast=[CFG.sttSonioxEndpointLevel,CFG.sttSonioxEndpointSensitivity,CFG.sttSonioxMaxEndpointDelayMs,
        localStorage.getItem('di.sttSonioxEndpointLevel'),document.getElementById('sttSonioxEndpointLevel').value,combo.value];
      out.helloAfterFast=STT_LIVE_PROVIDERS.soniox.performance();
      const lv=document.getElementById('sttSonioxEndpointLevel');lv.value='1';lv.dispatchEvent(new Event('change'));
      out.custom=combo.value;
      combo.value='default';combo.dispatchEvent(new Event('change'));out.backToDefault=[CFG.sttSonioxEndpointLevel,combo.value];
      prov.value='openai';prov.onchange.call(prov);fourOSetModel('gpt-live-transcribe');
      out.openaiChunk=vis('sttLiveRow_sttChunkMs');out.openaiCommon=vis('sttLive_common');
      return out;
    });
    for(const id of ['elevenlabs','assemblyai','soniox']){
      const x=p[id];
      assert.ok(x.panel&&x.own,id+': its own rows are shown');assert.deepEqual(x.others,[false,false,false],id+': no other provider rows');
      assert.ok(x.chunk,id+': the chunk length row is shown for WebSocket providers');
      assert.ok(x.fetchHidden,id+': no model-list fetch button');
      for(const s of x.selects){
        assert.equal(s.tag,'SELECT',s.prop+' must be a pull-down (D-5)');
        assert.deepEqual(s.values,s.expected,s.prop+' options');
        assert.deepEqual(s.marked,[s.def],s.prop+': only the default carries （既定）');
      }
    }
    tests.push('every ElevenLabs, AssemblyAI and Soniox setting is a pull-down with only its default marked');
    assert.equal(p.elevenlabs.model,'scribe_v2_realtime');assert.equal(p.assemblyai.model,'universal-3-5-pro');assert.equal(p.soniox.model,'stt-rt-v5');
    assert.match(p.assemblyai.placeholder,/翻訳欄のキーは使いません/);assert.match(p.elevenlabs.placeholder,/ElevenLabs/);
    assert.match(p.soniox.summary,/Soniox：endpoint_latency_adjustment_level 0/);
    tests.push('choosing a provider selects its default model and explains which key it uses');
    assert.equal(p.comboStart,'default');
    assert.deepEqual(p.fast,['2','0.3','1500','2','2','fast']);
    assert.deepEqual(p.helloAfterFast,{endpoint_latency_adjustment_level:2,endpoint_sensitivity:0.3,max_endpoint_delay_ms:1500});
    assert.equal(p.custom,'custom');assert.deepEqual(p.backToDefault,['0','default']);
    tests.push('the Soniox combination sets its three fields, and an individual change shows 個別に選ぶ');
    assert.equal(p.openaiChunk,false,'gpt-live sends a WebRTC track, not chunks');assert.equal(p.openaiCommon,true);
    tests.push('gpt-live shows the common card-close row but not the chunk length');

    /* 自動フォールバック（§14.3）。OFF が既定で予備の欄は隠れ、ON で予備1〜3と切り替えの順が出る。 */
    const fb=await page.evaluate(()=>{
      const vis=(id)=>{let el=document.getElementById(id);while(el){if(el.style&&el.style.display==='none')return false;el=el.parentElement;}return true;};
      const prov=document.getElementById('sttProvider');prov.value='soniox';prov.onchange.call(prov);
      KEYS['stt:soniox']='k-soniox-1234567890';KEYS['stt:assemblyai']='k-aai-1234567890';delete KEYS['stt:openai'];delete KEYS.openai;
      const out={def:CFG.sttAutoFallback,offRows:['sttFallback1','sttFallback2','sttFallback3'].map(x=>vis('sttLiveRow_'+x)),offOrder:vis('sttFallbackOrder')};
      const sw=document.getElementById('sttAutoFallback');sw.value='on';sw.dispatchEvent(new Event('change'));
      const s1=document.getElementById('sttFallback1');s1.value='assemblyai';s1.dispatchEvent(new Event('change'));
      const s2=document.getElementById('sttFallback2');s2.value='openai';s2.dispatchEvent(new Event('change'));
      out.onRows=['sttFallback1','sttFallback2','sttFallback3'].map(x=>vis('sttLiveRow_'+x));
      out.order=document.getElementById('sttFallbackOrder').textContent;
      out.stored=[localStorage.getItem('di.sttAutoFallback'),localStorage.getItem('di.sttFallback1'),localStorage.getItem('di.sttFallback2')];
      out.options=[...s1.options].map(o=>o.value);
      out.diag=sttLiveFallbackSummary();
      sw.value='off';sw.dispatchEvent(new Event('change'));
      out.backOff=vis('sttLiveRow_sttFallback1');
      prov.value='openai';prov.onchange.call(prov);fourOSetModel('gpt-live-transcribe');
      return out;
    });
    assert.equal(fb.def,'off');assert.deepEqual(fb.offRows,[false,false,false]);assert.equal(fb.offOrder,false);
    tests.push('auto fallback is OFF by default and its backup rows stay hidden');
    assert.deepEqual(fb.onRows,[true,true,true]);
    assert.deepEqual(fb.options,['','openai','elevenlabs','assemblyai','soniox','chibi']);
    assert.equal(fb.order,'切り替えの順：Soniox（選択中） → AssemblyAI → OpenAI gpt-live（キーが無いので飛ばす）');
    assert.deepEqual(fb.stored,['on','assemblyai','openai']);
    assert.equal(fb.diag,'ON / 順 soniox → assemblyai → openai(キーなし) / 切替 なし');
    assert.equal(fb.backOff,false);
    tests.push('ON shows three backup pull-downs and the resulting order, with backups lacking a key marked');

    /* 一時キーの発行経路（§8.3）。既定は直接。Token Broker を選ぶと URL の欄が出て、使えない形は保存しない。 */
    const rt=await page.evaluate(()=>{
      const vis=(id)=>{let el=document.getElementById(id);while(el){if(el.style&&el.style.display==='none')return false;el=el.parentElement;}return true;};
      const prov=document.getElementById('sttProvider');prov.value='soniox';prov.onchange.call(prov);
      const sel=document.getElementById('sttCredentialRoute'),url=document.getElementById('sttBrokerUrl');
      const out={def:CFG.sttCredentialRoute,options:[...sel.options].map(o=>o.value),urlShownDirect:vis('sttLiveRow_sttBrokerUrl'),urlTag:url.tagName+'/'+url.type};
      sel.value='broker';sel.dispatchEvent(new Event('change'));out.urlShownBroker=vis('sttLiveRow_sttBrokerUrl');
      url.value='https://user:pw@broker.example.com/?k=1';url.dispatchEvent(new Event('change'));
      out.bad=[CFG.sttBrokerUrl,localStorage.getItem('di.sttBrokerUrl'),url.value];
      url.value='https://broker.example.com/duo/';url.dispatchEvent(new Event('change'));
      out.good=[CFG.sttBrokerUrl,localStorage.getItem('di.sttBrokerUrl'),url.value];
      out.diag=sttCredentialSummary();out.ready=sttLiveReady('assemblyai');
      out.logged=(window.DIAG&&JSON.stringify(window.DIAG).includes('broker.example.com'))||false;
      sel.value='relay';sel.dispatchEvent(new Event('change'));out.relayDiag=sttCredentialSummary();out.urlShownRelay=vis('sttLiveRow_sttBrokerUrl');
      sel.value='direct';sel.dispatchEvent(new Event('change'));
      prov.value='openai';prov.onchange.call(prov);fourOSetModel('gpt-live-transcribe');
      return out;
    });
    assert.equal(rt.def,'direct');assert.deepEqual(rt.options,['direct','relay','broker']);
    assert.equal(rt.urlShownDirect,false);assert.equal(rt.urlShownBroker,true);assert.equal(rt.urlShownRelay,false);assert.equal(rt.urlTag,'INPUT/url');
    tests.push('the credential route is a pull-down defaulting to direct; the broker URL field shows only for Token Broker');
    assert.deepEqual(rt.bad,['',null,'']);assert.deepEqual(rt.good,['https://broker.example.com/duo','https://broker.example.com/duo','https://broker.example.com/duo']);
    assert.equal(rt.diag,'broker（https://broker.example.com）');assert.equal(rt.ready,true);assert.equal(rt.logged,false);
    assert.equal(rt.relayDiag,'relay（拡張：未接続）');
    tests.push('a broker URL with credentials or a query is not stored; diagnostics show only the broker origin');

    /* 同時通訳のモデルで Eleven Realtime を選ぶ（v1.55.0）。 */
    const er=await page.evaluate(()=>{
      const out={},prov=document.getElementById('sttProvider'),model=document.getElementById('sttModel'),key=document.getElementById('sttKey');
      const vis=(id)=>{const el=document.getElementById(id);return !!el&&el.style.display!=='none';};
      const view=()=>({note:vis('realtimeNote'),eleven:vis('rtElevenNote'),lang:vis('rtElevenField'),cards:vis('rtCardsField'),dir:vis('rtDirField'),
        model:vis('sttModel'),tts:document.getElementById('rtTtsModel').textContent,key:key.value,placeholder:key.placeholder,diag:diagSttTransport()});
      prov.value='realtime';prov.onchange.call(prov);
      out.options=[...model.options].map(o=>o.value).filter(v=>/realtime/.test(v));
      out.openai=view();
      model.value='eleven_realtime_v1_max';model.dispatchEvent(new Event('change'));
      out.eleven=view();out.model=[CFG.sttModel,localStorage.getItem('di.sttm')];
      key.value='test-el-field';key.dispatchEvent(new Event('input'));
      out.keys=[KEYS['stt:elevenlabs']||'',KEYS['stt:realtime']||''];
      const lang=document.getElementById('rtElevenLanguage');out.langDefault=lang.value;
      lang.value='target';lang.dispatchEvent(new Event('change'));
      out.lang=[CFG.rtElevenLanguage,localStorage.getItem('di.rtElevenLang'),diagSttTransport()];
      model.value='gpt-realtime-translate';model.dispatchEvent(new Event('change'));
      out.back=view();
      KEYS['stt:elevenlabs']='';lang.value='source';lang.dispatchEvent(new Event('change'));
      prov.value='openai';prov.onchange.call(prov);fourOSetModel('gpt-live-transcribe');
      return out;
    });
    assert.deepEqual(er.options,['gpt-realtime-translate','eleven_realtime_v1_mini','eleven_realtime_v1_max']);
    assert.deepEqual([er.openai.note,er.openai.eleven,er.openai.lang,er.openai.cards,er.openai.dir,er.openai.model],[true,false,false,true,true,true]);
    assert.equal(er.openai.diag,'OpenAI Realtime WebRTC（同時通訳）');
    tests.push('the realtime provider now shows a model pull-down with gpt-realtime-translate and both Eleven Realtime models');
    assert.deepEqual([er.eleven.note,er.eleven.eleven,er.eleven.lang,er.eleven.cards,er.eleven.dir],[false,true,true,false,true]);
    assert.equal(er.eleven.tts,'eleven_realtime_v1_max');assert.deepEqual(er.model,['eleven_realtime_v1_max','eleven_realtime_v1_max']);
    assert.match(er.eleven.placeholder,/ElevenLabs のキー/);assert.equal(er.eleven.key,'');
    assert.match(er.eleven.diag,/^ElevenLabs Eleven Realtime WebSocket PCM16 24kHz（同時通訳・eleven_realtime_v1_max・会話の言語=話し手）$/);
    tests.push('an Eleven model swaps the notes, hides the time-window cards and shows the conversation-language choice');
    assert.deepEqual(er.keys,['test-el-field',''],'the field writes the ElevenLabs STT slot, not the OpenAI realtime one');
    assert.equal(er.langDefault,'source');assert.deepEqual(er.lang.slice(0,2),['target','target']);assert.match(er.lang[2],/会話の言語=訳す先/);
    assert.equal(er.back.key,'','back on OpenAI the field shows the OpenAI realtime slot again');assert.equal(er.back.note,true);
    tests.push('the key field follows the model (ElevenLabs slot for Eleven, OpenAI slot otherwise) and the language choice is saved');
    assert.deepEqual(pageErrors,[],'no page errors');tests.push('no page errors');
    console.log(JSON.stringify({passed:tests.length,tests},null,2));
  }finally{
    if(browser)await browser.close();
    server.close();
  }
})().catch(err=>{console.error(err);process.exit(1);});
