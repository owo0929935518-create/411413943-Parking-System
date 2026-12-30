const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const flush=()=>new Promise(resolve=>setImmediate(resolve));

function setup(options={}) {
  const elements=new Map(),storage=new Map(),requests=[],intervals=[];
  const data={spaces:['FCG-886',null],used:1,available:1,waiting:['WAIT-1'],
    records:[{plate:'FCG-886',space:1,entry_epoch_ms:0}],server_epoch_ms:60000};
  function node(){return {value:'',hidden:true,children:[],handlers:{},textContent:'',className:'',
    addEventListener(name,cb){this.handlers[name]=cb;},append(...children){this.children.push(...children);},replaceChildren(){this.children=[];}};}
  const $=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};
  $('login').hidden=false;
  const doc={hidden:false,handlers:{},getElementById:$,createElement:node,addEventListener(name,cb){this.handlers[name]=cb;}};
  let responder=options.respond || (async()=>({ok:true,status:200,json:async()=>structuredClone(data)}));
  const context={document:doc,sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    performance:{now:()=>0},AbortController,setTimeout(){return 1;},clearTimeout(){},setInterval(cb){intervals.push(cb);},
    fetch:async(path,request)=>{requests.push({path,request});return responder(path,request);}};
  vm.runInNewContext(fs.readFileSync('static/monitor.js','utf8'),context);
  return {$,data,storage,requests,doc,respond(fn){responder=fn;},async login(){ $('access-code').value='sample-private-code';$('login-form').handlers.submit({preventDefault(){}});await flush();},async tick(){intervals[0]();await flush();}};
}

test('authorized monitor renders parking, queue and duration and uses bearer header',async()=>{
  const s=setup();await s.login();
  assert.equal(s.$('dashboard').hidden,false);assert.equal(s.$('used').textContent,1);
  assert.equal(s.$('spaces').children.length,2);assert.equal(s.$('spaces').children[0].children[2].textContent,'FCG-886');
  assert.equal(s.$('records').children[0].children[3].textContent,'1 分鐘');
  assert.equal(s.$('queue').children[0].children[1].textContent,'WAIT-1');
  assert.equal(s.requests[0].request.headers.Authorization,'Bearer sample-private-code');
  assert.ok(s.requests.every(r=>r.path==='/api/status'&&!r.request.method));
});

test('wrong code shows login and is not saved',async()=>{
  const s=setup({respond:async()=>({ok:false,status:401,json:async()=>({error:'unauthorized'})})});await s.login();
  assert.equal(s.$('dashboard').hidden,true);assert.equal(s.storage.size,0);
  const count=s.requests.length;await s.tick();assert.equal(s.requests.length,count);
});

test('connection loss keeps last snapshot and marks it stale',async()=>{
  const s=setup();await s.login();s.respond(async()=>{throw new Error('offline');});await s.tick();
  assert.equal(s.$('spaces').children[0].children[2].textContent,'FCG-886');
  assert.equal(s.$('live-data').className,'stale');assert.equal(s.$('alert').hidden,false);
  s.respond(async()=>({ok:true,status:200,json:async()=>s.data}));await s.tick();
  assert.equal(s.$('alert').hidden,true);assert.equal(s.$('live-data').className,'');
});

test('plate filter is case insensitive and empty results are explicit',async()=>{
  const s=setup();await s.login();s.$('filter').value='fcg';s.$('filter').handlers.input();
  assert.equal(s.$('records').children[0].children[0].textContent,'FCG-886');
  s.$('filter').value='ZZZ';s.$('filter').handlers.input();
  assert.equal(s.$('records').children[0].children[0].colSpan,4);
});

test('logout clears code and stops further polling',async()=>{
  const s=setup();await s.login();s.$('logout').handlers.click();const count=s.requests.length;await s.tick();
  assert.equal(s.requests.length,count);assert.equal(s.storage.size,0);assert.equal(s.$('dashboard').hidden,true);
});

test('late response cannot reopen dashboard after logout',async()=>{
  let resolve;const s=setup();await s.login();s.respond(()=>new Promise(r=>{resolve=r;}));
  s.$('refresh').handlers.click();s.$('logout').handlers.click();
  resolve({ok:true,status:200,json:async()=>s.data});await flush();
  assert.equal(s.$('dashboard').hidden,true);assert.equal(s.storage.size,0);
});
