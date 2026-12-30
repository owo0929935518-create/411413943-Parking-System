const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function bridge() {
  const workers=[],timers=new Map();let timerId=0;
  class Worker {
    constructor(url,options){this.url=url;this.options=options;this.sent=[];workers.push(this);}
    postMessage(data,transfers){this.sent.push({data,transfers});}
    terminate(){this.terminated=true;}
  }
  const context={window:{},Worker,setTimeout(cb){const id=++timerId;timers.set(id,cb);return id;},clearTimeout(id){timers.delete(id);}};
  vm.runInNewContext(fs.readFileSync('static/handwriting.js','utf8'),context);
  const canvas={width:1,height:1,getContext:()=>({getImageData:()=>({data:new Uint8ClampedArray([0,0,0,255])})})};
  return {ocr:context.window.HandwritingOCR,workers,timers,canvas};
}

test('bridge transfers image pixels to module worker and delivers progress and results',async()=>{
  const s=bridge(),progress=[];
  const pending=s.ocr.recognize([s.canvas],p=>progress.push(p));const w=s.workers[0];
  assert.equal(w.url,'/handwriting-worker.js');assert.equal(w.options.type,'module');
  const sent=w.sent[0];assert.equal(sent.transfers[0],sent.data.images[0].data.buffer);
  w.onmessage({data:{id:sent.data.id,type:'progress',message:'loading'}});
  w.onmessage({data:{id:sent.data.id,type:'result',results:[{text:'FCG-886'}]}});
  assert.deepEqual(await pending,[{text:'FCG-886'}]);assert.deepEqual(progress,['loading']);assert.equal(s.timers.size,0);
});

test('model error rejects the job and allows another request',async()=>{
  const s=bridge();const first=s.ocr.recognize([s.canvas]),w=s.workers[0];
  w.onmessage({data:{id:w.sent[0].data.id,type:'error',message:'download failed'}});
  await assert.rejects(first,/download failed/);
  const second=s.ocr.recognize([s.canvas]);w.onmessage({data:{id:w.sent[1].data.id,type:'result',results:[]}});
  assert.deepEqual(await second,[]);assert.equal(s.timers.size,0);
});

test('worker crash clears jobs and recreates worker on retry',async()=>{
  const s=bridge(),pending=s.ocr.recognize([s.canvas]);s.workers[0].onerror();
  await assert.rejects(pending,/模型無法載入/);assert.ok(s.workers[0].terminated);
  const second=s.ocr.recognize([s.canvas]);assert.equal(s.workers.length,2);
  s.ocr.dispose();await assert.rejects(second,/取消/);assert.equal(s.timers.size,0);
});

test('timeout terminates inference and rejects pending requests',async()=>{
  const s=bridge(),pending=s.ocr.recognize([s.canvas]);[...s.timers.values()][0]();
  await assert.rejects(pending,/逾時/);assert.ok(s.workers[0].terminated);assert.equal(s.timers.size,0);
});

function modelWorker(factory) {
  const messages=[],calls=[],requests=[];
  const labels=['','F','C','G','-','8','6',' '];
  const self={postMessage(message){messages.push(message);}};
  class Tensor {constructor(type,data,dims){Object.assign(this,{type,data,dims});}}
  const ort={env:{wasm:{}},Tensor,InferenceSession:{async create(...args){calls.push(args);return factory(...args);}}};
  const context={self,ort,fetch:async url=>{
    requests.push(url);return {ok:true,json:async()=>labels,arrayBuffer:async()=>new ArrayBuffer(4)};
  }};
  const source=fs.readFileSync('static/handwriting-worker.js','utf8').replace(/^import[^\n]+\n/,'');
  vm.runInNewContext(source,context);
  return {messages,calls,requests,ort,prepareInput:context.prepareInput,decode:context.decode,
    run:(id)=>self.onmessage({data:{id,images:[{data:new Uint8ClampedArray(4),width:1,height:1}]}})};
}

function scores(ids,classes=8) {
  const data=new Float32Array(ids.length*classes);ids.forEach((id,t)=>data[t*classes+id]=1);
  return {dims:[1,ids.length,classes],data};
}
function session() {
  return {inputNames:['x'],outputNames:['y'],async run(feeds){
    assert.equal(feeds.x.dims[1],3);assert.equal(feeds.x.dims[2],48);
    return {y:scores([1,2,3,4,5,0,5,6])};
  }};
}

test('worker loads PP-OCRv5 once and decodes model outputs without fake confidence',async()=>{
  const s=modelWorker(async()=>session());
  await s.run(1);await s.run(2);
  assert.equal(s.calls.length,1);assert.equal(s.calls[0][1].executionProviders[0],'wasm');
  assert.ok(s.requests.some(url=>url.includes('PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b')));
  assert.equal(s.ort.env.wasm.numThreads,1);
  const result=s.messages.find(m=>m.id===2&&m.type==='result');
  assert.equal(result.results[0].text,'FCG-886');assert.equal(result.results[0].confidence,undefined);
});

test('worker retries initialization after a failed model download',async()=>{
  let count=0;const s=modelWorker(async()=>{if(++count===1)throw new Error('offline');return session();});
  await s.run(1);assert.equal(s.messages.at(-1).type,'error');
  await s.run(2);assert.equal(s.calls.length,2);assert.equal(s.messages.at(-1).results[0].text,'FCG-886');
});

test('preprocessing uses BGR normalization and neutral padding',()=>{
  const s=modelWorker(async()=>session());
  const input=s.prepareInput({data:new Uint8ClampedArray([255,0,0,255]),width:1,height:1});
  assert.equal(input.dims.join(','),'1,3,48,320');
  const plane=48*320;
  assert.equal(input.data[0],-1);assert.equal(input.data[plane],-1);assert.equal(input.data[plane*2],1);
  assert.equal(input.data[100],0);
  assert.throws(()=>s.prepareInput({width:1,height:1,data:new Uint8ClampedArray(3)}),/格式/);
});

test('CTC merges repeated tokens while preserving letters separated by blank tokens',()=>{
  const s=modelWorker(async()=>session());
  assert.equal(s.decode(scores([1,1,0,2,2,0,2],3),['','A','8']),'A88');
  assert.throws(()=>s.decode(scores([1],3),['','A']),/字典/);
});
