// OCR 替身只驗證拍攝與確認流程，不代表手寫模型的實際準確率。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function setup(options = {}) {
  const defaults = {'capture-source':'camera', 'camera-action':'fill', 'crop-x':'10', 'crop-y':'36', 'crop-width':'80', 'crop-height':'28',plate:''};
  const draws = [], calls = [];
  function canvas() { return {style:{},handlers:{},children:[],
    addEventListener(name, cb){this.handlers[name]=cb;},
    replaceChildren(){this.children=[];},append(...children){this.children.push(...children);},
    setAttribute(){},reportValidity(){return true;},focus(){},
    getContext:()=>({drawImage(...args){draws.push(args);},getImageData(){return {data:new Uint8ClampedArray([100,100,100,255])};},putImageData(){}})}; }
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, {...canvas(), value:defaults[id] ?? '', hidden:true, checked:false, readyState:2,
      videoWidth:1280, videoHeight:720, async play() {}});
    return elements.get(id);
  };
  let interval, stopped = false, ended, recognitions=0;
  const sources = [], results=[{text:'FCG - 886'}, {text:'FCG-886'}];
  async function acquire(source) {
    sources.push(source);
    if(options.acquire) return options.acquire(source);
    return {getTracks:()=>[{stop(){stopped=true;}}],getVideoTracks:()=>[{addEventListener(name, cb){ended=cb;}}]};
  }
  const context = { $, busy:false,
    navigator:{mediaDevices:{getUserMedia:()=>acquire('camera'),getDisplayMedia:()=>acquire('screen')}},
    document:{createElement:canvas},
    window:{HandwritingOCR:{async recognize(images,progress){recognitions++;return options.recognize?options.recognize(results,progress):results;},dispose(){}},addEventListener(){}},
    setInterval(cb){interval=cb;},async operate(mode){calls.push({action:mode,plate:$('plate').value});return options.operate ? options.operate(mode) : true;}
  };
  const requests=[];
  const state={spaces:Array(10).fill(null),records:[],used:0,available:10,waiting:[]};
  const sandbox=vm.createContext(context);
  if(options.realApp) {
    context.document.getElementById=$;
    context.fetch=async(path,request={})=>{
      requests.push(path);
      if(path==='/api/status')return {ok:true,json:async()=>structuredClone(state)};
      if(path==='/api/enter') {
        const plate=JSON.parse(request.body).plate;
        const record={plate,space:1,entry_time:'2026-12-30T09:00:00'};
        state.spaces[0]=plate;state.records=[record];state.used=1;state.available=9;
        return {ok:true,json:async()=>({plate,record,position:null})};
      }
      throw new Error('unexpected request '+path);
    };
    vm.runInContext(fs.readFileSync('static/app.js','utf8'),sandbox);
  }
  vm.runInContext(fs.readFileSync('static/camera.js','utf8'),sandbox);
  return {$,results,calls,sources,draws,requests,end:()=>ended(),tick:async()=>{interval();await new Promise(resolve=>setImmediate(resolve));},stopped:()=>stopped,recognitions:()=>recognitions};
}

test('handwritten text requires confirmation before filling plate and never submits',async()=>{
  const s=setup();await s.$('camera-start').handlers.click();await s.$('camera-scan').handlers.click();
  assert.equal(s.$('plate').value,'');assert.equal(s.$('handwriting-plate').value,'FCG-886');
  assert.match(s.$('handwriting-raw').textContent,/FCG - 886/);
  s.$('handwriting-confirm').handlers.click();assert.equal(s.$('plate').value,'FCG-886');
  assert.equal(s.calls.length,0);s.$('camera-stop').handlers.click();assert.ok(s.stopped());
});

test('conflicting readings are visible and selectable rather than silently discarded',async()=>{
  const s=setup();s.results[1].text='FCG-8868';await s.$('camera-start').handlers.click();await s.$('camera-scan').handlers.click();
  assert.equal(s.$('handwriting-options').children.length,2);assert.equal(s.$('handwriting-plate').value,'');
  s.$('handwriting-options').children[0].handlers.click();s.$('handwriting-confirm').handlers.click();
  assert.equal(s.$('plate').value,'FCG-886');assert.equal(s.calls.length,0);
});

test('unrecognized text remains visible for manual correction and invalid edits cannot confirm',async()=>{
  const s=setup();s.results[0].text='F C G ? 886';s.results[1].text='';
  await s.$('camera-start').handlers.click();await s.$('camera-scan').handlers.click();
  assert.match(s.$('handwriting-raw').textContent,/F C G \? 886/);
  s.$('handwriting-plate').value='???';s.$('handwriting-confirm').handlers.click();assert.equal(s.$('plate').value,'');
  s.$('handwriting-plate').value=' fcg - 886 ';s.$('handwriting-confirm').handlers.click();assert.equal(s.$('plate').value,'FCG-886');
});

test('continuous recognition pauses for review and suppresses already confirmed plates',async()=>{
  const s=setup();await s.$('camera-start').handlers.click();s.$('camera-auto').checked=true;
  await s.tick();await s.tick();await s.tick();assert.equal(s.recognitions(),2);assert.equal(s.$('plate').value,'');
  s.$('handwriting-confirm').handlers.click();await s.tick();
  assert.equal(s.$('handwriting-confirm').disabled,true);assert.equal(s.calls.length,0);
});

test('screen source uses selected crop and stops on sharing ended',async()=>{
  const s=setup();s.$('capture-source').value='screen';await s.$('camera-start').handlers.click();
  s.$('crop-x').value='95';s.$('crop-width').value='80';s.$('crop-x').handlers.input();
  await s.$('camera-scan').handlers.click();assert.deepEqual(s.sources,['screen']);
  assert.equal(s.$('capture-result').hidden,false);assert.ok(Math.abs(s.draws[0][3]-64)<.001);
  s.end();assert.ok(s.stopped());assert.equal(s.$('camera-scan').disabled,true);
  s.$('handwriting-confirm').handlers.click();assert.equal(s.$('plate').value,'');
});

test('switching source stops previous stream and disables continuous actions',async()=>{
  const s=setup();await s.$('camera-start').handlers.click();s.$('camera-auto').checked=true;
  s.$('capture-source').value='screen';s.$('capture-source').handlers.change();
  assert.ok(s.stopped());assert.equal(s.$('camera-auto').checked,false);
  await s.$('camera-start').handlers.click();assert.deepEqual(s.sources,['camera','screen']);
});

test('denied permission can be retried',async()=>{
  const s=setup({acquire:async()=>{throw Object.assign(new Error('denied'),{name:'NotAllowedError'});}});
  await s.$('camera-start').handlers.click();assert.equal(s.$('camera-start').disabled,false);assert.equal(s.$('camera-scan').disabled,true);
  await s.$('camera-start').handlers.click();assert.equal(s.sources.length,2);
});

test('stopping or changing crop during OCR discards pending result and progress',async()=>{
  for(const action of ['stop','crop']) {
    let resolve, progress;const s=setup({recognize:(_,cb)=>{progress=cb;return new Promise(r=>{resolve=r;});}});
    await s.$('camera-start').handlers.click();const pending=s.$('camera-scan').handlers.click();
    if(action==='stop')s.$('camera-stop').handlers.click();else s.$('crop-x').handlers.input();
    const status=s.$('camera-status').textContent;progress('stale progress');
    resolve([{text:'FCG-886'}]);await pending;
    assert.equal(s.$('plate').value,'');assert.equal(s.$('handwriting-confirm').disabled,true);
    assert.equal(s.$('camera-status').textContent,status);
  }
});

test('cancelled source acquisition releases a late stream',async()=>{
  let resolve,released=false;const s=setup({acquire:()=>new Promise(r=>{resolve=r;})});
  const pending=s.$('camera-start').handlers.click();s.$('camera-stop').handlers.click();
  resolve({getTracks:()=>[{stop(){released=true;}}]});await pending;
  assert.ok(released);assert.equal(s.$('camera').srcObject,null);
});

test('model failure disables continuous recognition and permits retry',async()=>{
  let failed=false;const s=setup({recognize:async results=>{if(!failed){failed=true;throw new Error('model offline');}return results;}});
  await s.$('camera-start').handlers.click();s.$('camera-auto').checked=true;await s.$('camera-scan').handlers.click();
  assert.equal(s.$('camera-auto').checked,false);assert.equal(s.$('camera-scan').disabled,false);
  await s.$('camera-scan').handlers.click();assert.equal(s.$('handwriting-plate').value,'FCG-886');
});

test('blank view never publishes an automatic photo or opens review',async()=>{
  const s=setup();s.results.forEach(r=>r.text='');await s.$('camera-start').handlers.click();
  assert.equal(s.$('camera-auto').checked,true);
  await s.tick();await s.tick();await s.tick();
  assert.equal(s.$('capture-result').hidden,true);assert.equal(s.$('handwriting-review').hidden,true);
  assert.equal(s.calls.length,0);
});

test('stable detected text takes one automatic photo and enters with recognized plate',async()=>{
  const s=setup();s.$('camera-action').value='enter';await s.$('camera-start').handlers.click();
  await s.tick();assert.equal(s.$('capture-result').hidden,true);assert.equal(s.calls.length,0);
  await s.tick();assert.equal(s.$('capture-result').hidden,false);
  assert.deepEqual(s.calls,[{action:'enter',plate:'FCG-886'}]);
  await s.tick();await s.tick();assert.equal(s.calls.length,1);
});

test('changing or disappearing text resets automatic capture agreement',async()=>{
  const s=setup();s.$('camera-action').value='enter';await s.$('camera-start').handlers.click();
  await s.tick();s.results.forEach(r=>r.text='ABC-123');await s.tick();assert.equal(s.calls.length,0);
  s.results.forEach(r=>r.text='');await s.tick();s.results.forEach(r=>r.text='ABC-123');
  await s.tick();assert.equal(s.calls.length,0);await s.tick();
  assert.deepEqual(s.calls,[{action:'enter',plate:'ABC-123'}]);
});

test('ambiguous automatic capture pauses for correction before parking',async()=>{
  const s=setup();s.results[1].text='FCG-888';s.$('camera-action').value='enter';
  await s.$('camera-start').handlers.click();await s.tick();await s.tick();await s.tick();
  assert.equal(s.$('capture-result').hidden,false);assert.equal(s.calls.length,0);assert.equal(s.recognitions(),2);
  s.$('handwriting-plate').value='FCG-886';await s.$('handwriting-confirm').handlers.click();
  assert.deepEqual(s.calls,[{action:'enter',plate:'FCG-886'}]);
});

test('failed entry is not automatically retried',async()=>{
  const s=setup({operate:async()=>false});s.$('camera-action').value='enter';
  await s.$('camera-start').handlers.click();await s.tick();await s.tick();await s.tick();
  assert.equal(s.calls.length,1);assert.match(s.$('camera-status').textContent,/失敗/);
  assert.equal(s.$('handwriting-confirm').disabled,false);
});

test('manual capture also uses selected entry or exit action',async()=>{
  for(const action of ['enter','leave']) {
    const s=setup();s.$('camera-action').value=action;await s.$('camera-start').handlers.click();
    await s.$('camera-scan').handlers.click();assert.deepEqual(s.calls,[{action,plate:'FCG-886'}]);
  }
});

test('disabling auto capture while detection is running discards the pending photo',async()=>{
  let resolve;const s=setup({recognize:results=>new Promise(r=>{resolve=()=>r(results);})});
  await s.$('camera-start').handlers.click();const pending=s.tick();
  s.$('camera-auto').checked=false;s.$('camera-auto').handlers.change();resolve();await pending;
  assert.equal(s.$('capture-result').hidden,true);assert.equal(s.calls.length,0);
});

test('automatic capture invokes real app operation and redraws occupied parking space',async()=>{
  const s=setup({realApp:true});s.$('camera-action').value='enter';
  await s.$('camera-start').handlers.click();await s.tick();await s.tick();
  assert.equal(s.requests.filter(path=>path==='/api/enter').length,1);
  assert.equal(s.$('spaces').children[0].className,'spot busy');
  assert.equal(s.$('spaces').children[0].children.find(c=>c.className==='plate').textContent,'FCG-886');
  assert.equal(s.$('available').textContent,9);assert.equal(s.$('used').textContent,1);
  await s.tick();assert.equal(s.requests.filter(path=>path==='/api/enter').length,1);
});
