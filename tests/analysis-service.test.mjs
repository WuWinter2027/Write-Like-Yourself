// No DSH credentials, network or filesystem writes. Exercise the real exact
// route handlers after the desktop/Web bridge's owner-only admission boundary.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setImmediate as tick } from 'node:timers/promises'
import { analysisRoutes, registerAnalysis } from '../analysis-service.js'
import { prepareSingle } from '../analysis-protocol.js'
import { apply, inject } from '../index.js'

const base = '/api/write-like-yourself/analysis/'
const files = ['01-签收记录.md','02-会议纪要.md','03-系统日志.md']
const fixture = i => readFileSync(new URL('../docs/DSH实测/样本/'+files[i],import.meta.url),'utf8')
const snapshot = (i=0) => ({
  analysisId:randomUUID().replaceAll('-',''), genre:'课程论文', authorId:'',
  batchId:'B1', origin:'本人亲笔', text:fixture(i)
})
const candidate = {
  dimension:'论证',genre:'课程论文',trigger:'需要区分事实与推论时',
  action:'改变一项条件，再说明推论范围是否变化。',exception:'范围已明确时省略比较。',
  evidence:['S1.P6'],counterEvidence:[],confidence:'低',status:'auto'
}
const counts = {inputTokens:20,outputTokens:10,totalTokens:36,cacheReadTokens:4,cacheWriteTokens:2,reasoningTokens:3}
const usage = {type:'usage',usage:{...counts,private:'do-not-expose'}}
const delta = text => ({type:'text-delta',index:1,text})
const finish = (kind,failure) => ({type:'finish',reason:{kind,failure}})
const stop = finish('stop')
const receipt = (s,patch={}) => JSON.stringify({
  analysisId:s.analysisId,batchId:'B1',authorId:'',candidates:[candidate],...patch
})
const normal = s => [delta(receipt(s)),usage,stop]

// The fake accepts the SDK's two-phase prepare/dispatch contract. Capture
// every invocation so a rejected test cannot silently make a paid attempt.
function host(t,options={}) {
  const state = {
    window:randomUUID(),id:'live-test-session',session:{provider:'deepseek-account',model:'deepseek-flash',reasoningEffort:'high'},
    sidebar:{provider:'default-provider',model:'default-model'},
    prepared:[],sent:[],sidebarReads:0,capacity:64000,stream:()=>[]
  }
  const ctx = {
    agents:{get:id=>id===state.id?{model:{current:()=>state.session}}:undefined},
    agentDefaultModel:{currentSelection(){state.sidebarReads++;return state.sidebar}},
    llm:{async prepareCall(input,signal,configure) {
      state.prepared.push(input)
      signal.throwIfAborted()
      const {provider,model,...controls}=input
      const config={provider,model,...configure(controls,{reasoning:{efforts:[{id:'off'},{id:'high'}]}})}
      state.onPrepare?.(config)
      return {config:Object.freeze(config),context:{contextWindow:state.capacity},
        stream(request){state.sent.push(request);return state.stream(request)}}
    }}
  }
  const service=analysisRoutes(ctx,options)
  t.after(service.dispose)
  async function post(path,body,{headers={},method='POST',signal,raw}={}) {
    const route=service.routes.find(r=>r.path===base+path)
    const request=new Request('http://dsh.internal'+route.path,{
      method,signal,headers:{host:'127.0.0.1:8443','content-type':'application/json',
        'x-wly-window':state.window,'x-wly-action':'analysis-v1',...headers},
      body:method==='GET'?undefined:raw??JSON.stringify(body)
    })
    const response=await route.fetch(request)
    assert.equal(response.headers.get('cache-control'),'no-store')
    const data=await response.json()
    assert.doesNotMatch(JSON.stringify(data),/do-not-expose/)
    if(!response.ok)assert.equal(Object.hasOwn(data,'reply'),false)
    return {status:response.status,...data}
  }
  async function plan(sessionId=state.id,i=0) {
    const info=await post('capabilities',{sessionId})
    assert.equal(info.status,200,info.error)
    assert.match(info.notice,/计费/)
    assert.match(info.notice,/内存/)
    return {sessionId,route:info.route,snapshot:snapshot(i),consent:true}
  }
  const send=(body,options)=>post('jobs',body,options)
  const cancel=({sessionId,snapshot},options)=>post('cancel',{sessionId,analysisId:snapshot.analysisId},options)
  return Object.assign(state,{post,send,plan,cancel,dispose:service.dispose})
}

function rejected(result,status,code) {
  assert.equal(result.status,status,result.error)
  assert.equal(result.code,code)
  assert.equal(typeof result.error,'string')
}

test('M0 session uses the displayed model, one isolated message and one validated candidate',async t=>{
  const h=host(t)
  const job=await h.plan()
  assert.equal(h.sent.length,0)
  assert.deepEqual(job.route,{provider:'deepseek-account',model:'deepseek-flash',effort:'high',maxTokens:4096})
  const text=receipt(job.snapshot,{debug:'do-not-expose'})
  h.stream=()=>[
    {type:'block-start',index:0,blockType:'reasoning'},
    {type:'reasoning-delta',index:0,text:'do-not-expose'},
    {type:'block-end',index:0,block:{type:'reasoning',text:'do-not-expose'}},
    {type:'block-start',index:1,blockType:'text'},delta(text.slice(0,30)),delta(text.slice(30)),
    {type:'block-end',index:1,block:{type:'text',text}},usage,stop
  ]
  const result=await h.send(job)
  assert.equal(result.status,200,result.error)
  assert.equal(result.finish,'stop')
  assert.equal(result.parts,2)
  assert.equal(result.reply.analysisId,job.snapshot.analysisId)
  assert.equal(result.reply.candidates[0].status,'candidate')
  assert.deepEqual(result.usage,counts)
  assert.equal(h.sidebarReads,0)
  assert.equal(h.sent.length,1)
  const input=h.sent[0]
  const prepared=prepareSingle(job.snapshot)
  assert.equal(input.system,prepared.system)
  assert.equal(input.purpose,'wly-style-analysis')
  assert.equal(input.model,job.route.model)
  assert.equal(input.provider,job.route.provider)
  assert.equal(input.reasoningEffort,job.route.effort)
  assert.equal(input.maxTokens,job.route.maxTokens)
  for(const k of ['sessionId','tools','toolHistory','history','apiKey'])assert.ok(!Object.hasOwn(input,k))
  assert.equal(input.messages.length,1)
  const [message]=input.messages
  assert.equal(message.role,'user')
  assert.equal(message.source.kind,'user')
  assert.ok(message.id)
  assert.deepEqual(message.content,[{type:'text',text:prepared.requestText}])
  for(const value of [input.messages,message,message.content,message.content[0]])assert.ok(Object.isFrozen(value))
  assert.ok(!JSON.stringify(input).includes(h.id))
  assert.ok(!JSON.stringify(input).includes(files[0]))
  rejected(await h.send(job),409,'DUPLICATE')
  assert.equal(h.sent.length,1)
})

test('M0 sidebar honors its route, accepts all three fixtures separately and preserves empty results',async t=>{
  const h=host(t)
  for(const i of [0,1,2]){
    const job=await h.plan(null,i)
    assert.deepEqual(job.route,{...h.sidebar,effort:'off',maxTokens:1600})
    job.snapshot.text=job.snapshot.text.replace(/\r?\n/g,'\r\n')
    h.stream=()=>[delta(receipt(job.snapshot,{candidates:[]})),stop]
    const result=await h.send(job,{headers:{origin:'http://127.0.0.1:8443','sec-fetch-site':'same-origin'}})
    assert.equal(result.status,200,result.error)
    assert.deepEqual(result.reply.candidates,[])
    assert.deepEqual(result.usage,{})
  }
  assert.equal(h.sent.length,3)
  assert.ok(h.sent.every(r=>r.model===h.sidebar.model))
})

test('M0 denies missing or mismatched admission, explicit consent, window, source and action',async t=>{
  const h=host(t)
  const job=await h.plan()
  for(const headers of [
    {host:'example.org'},{host:'127.0.0.1.evil.test'},{origin:'null'},
    {origin:'http://localhost:8443'},{'sec-fetch-site':'cross-site'},
    {'x-wly-action':'create-v1'},{'x-wly-window':''},{'x-wly-window':randomUUID()},
    {'content-type':'text/plain'}
  ]) rejected(await h.send(job,{headers}),403,'FORBIDDEN')
  rejected(await h.send(job,{method:'GET'}),403,'FORBIDDEN')
  for(const consent of [false,undefined,1,'true'])rejected(await h.send({...job,consent}),403,'FORBIDDEN')
  for(const sessionId of ['another-session',null])rejected(await h.send({...job,sessionId}),403,'FORBIDDEN')
  rejected(await h.post('capabilities',{sessionId:'../../other'}),400,'INVALID_REQUEST')
  rejected(await h.post('capabilities',{sessionId:h.id,text:'extra'}),400,'INVALID_REQUEST')
  for(const patch of [{prompt:'extra'},{url:'external'},{snapshot:{...job.snapshot,system:'extra'}}])
    rejected(await h.send({...job,...patch}),400,'INVALID_REQUEST')
  rejected(await h.send({...job,snapshot:{...job.snapshot,text:job.snapshot.text+'另一份文稿'}}),403,'TEST_ONLY')
  rejected(await h.send(job,{raw:'{'}),400,'INVALID_REQUEST')
  rejected(await h.send(job,{raw:Buffer.from([0xff])}),400,'INVALID_REQUEST')
  rejected(await h.send(job,{headers:{'content-length':'32769'}}),413,'OVERSIZE')
  rejected(await h.send(job,{raw:'文'.repeat(11000)}),413,'OVERSIZE')
  assert.equal(h.prepared.length,1)
  assert.equal(h.sent.length,0)
})

test('M0 refuses missing live session, stale route and insufficient model capacity without fallback',async t=>{
  const h=host(t)
  rejected(await h.post('capabilities',{sessionId:'unloaded'}),409,'NO_MODEL')
  const job=await h.plan()
  const selected=h.session
  for(const patch of [{provider:'other'},{model:'other'},{reasoningEffort:'off'}]){
    h.session={...selected,...patch}
    rejected(await h.send(job),409,'ROUTE_CHANGED')
  }
  h.session=selected
  for(const patch of [{provider:'other'},{model:'other'},{effort:'off'},{maxTokens:9999}]){
    rejected(await h.send({...job,route:{...job.route,...patch}}),409,'ROUTE_CHANGED')
  }
  h.onPrepare=config=>{config.maxTokens++}
  rejected(await h.send(job),409,'ROUTE_CHANGED')
  h.onPrepare=undefined
  h.capacity=32
  rejected(await h.send(await h.plan()),422,'CONTEXT')
  assert.equal(h.sidebarReads,0)
  assert.equal(h.sent.length,0)
})

test('M0 drops a complete reply if the route changed in flight',async t=>{
  const h=host(t)
  const job=await h.plan()
  h.stream=()=>{h.session={...h.session,model:'other'};return normal(job.snapshot)}
  const result=await h.send(job)
  rejected(result,409,'ROUTE_CHANGED')
  assert.deepEqual(result.usage,counts)
  assert.equal(h.sent.length,1)
})

test('M0 rejects partial text, tool calls, incomplete streams and unknown or repeated terminal states',async t=>{
  const cases={
    empty:()=>[],noText:()=>[stop],whitespace:()=>[delta('  '),stop],
    noFinish:msg=>[msg],truncated:msg=>[msg,finish('max-tokens')],
    aborted:msg=>[msg,finish('aborted')],tools:msg=>[msg,finish('tool-calls')],
    toolDelta:msg=>[msg,{type:'tool-call-delta',argumentsDelta:'{}'},stop],
    toolStart:msg=>[msg,{type:'block-start',blockType:'tool-call'},stop],
    toolEnd:msg=>[msg,{type:'block-end',block:{type:'tool-call'}},stop],
    unknown:msg=>[msg,finish('other')],missingReason:msg=>[msg,{type:'finish'}],
    trailing:msg=>[msg,stop,delta('extra')],repeated:msg=>[msg,stop,stop],
    badType:()=>[delta(1),stop],tooLong:()=>[delta('a'.repeat(32769)),stop]
  }
  for(const [name,parts] of Object.entries(cases))await t.test(name,async t=>{
    const h=host(t)
    const job=await h.plan()
    h.stream=()=>parts(delta(receipt(job.snapshot)))
    rejected(await h.send(job),422,'INCOMPLETE')
    assert.equal(h.sent.length,1)
  })
})

test('M0 rejects invalid or mismatched model JSON without leaking the response, preserves usage',async t=>{
  const h=host(t)
  for(const patch of [null,{batchId:'B2'},{analysisId:snapshot().analysisId},{authorId:'A9'},
    {candidates:[{...candidate,evidence:['S1.P6 do-not-expose']}]}]){
    const job=await h.plan()
    h.stream=()=>[delta(patch?receipt(job.snapshot,patch):'{"do-not-expose":'),usage,stop]
    const result=await h.send(job)
    rejected(result,422,'INVALID_REPLY')
    assert.deepEqual(result.usage,counts)
  }
  assert.equal(h.sent.length,5)
})

test('M0 surfaces safe provider errors, keeps reported usage and makes no automatic retry',async t=>{
  const h=host(t)
  for(const code of ['ACCOUNT_SIGN_IN_REQUIRED','MISSING_CREDENTIAL','ACCOUNT_QUOTA','RATE_LIMIT','CONTENT_REFUSED']){
    const job=await h.plan()
    h.stream=()=>[delta('do-not-expose'),usage,finish('error',{code,message:'do-not-expose',providerRetryAfterMs:1001})]
    const result=await h.send(job)
    rejected(result,code==='RATE_LIMIT'?429:422,code)
    assert.deepEqual(result.usage,counts)
    if(code==='RATE_LIMIT')assert.match(result.error,/2 秒/)
  }
  assert.equal(h.sent.length,5)
})

test('M0 broken transport does not forward raw exceptions or invent token usage',async t=>{
  const h=host(t)
  const job=await h.plan()
  h.stream=async function*(){
    yield delta(receipt(job.snapshot))
    yield {type:'usage',usage:{inputTokens:2,totalTokens:-3,outputTokens:0.2}}
    throw new Error('do-not-expose')
  }
  const result=await h.send(job)
  rejected(result,422,'MODEL_ERROR')
  assert.deepEqual(result.usage,{inputTokens:2})
  rejected(await h.send(job),409,'DUPLICATE')
  assert.equal(h.sent.length,1)
})

function holdStream(h,job) {
  let markStarted,release
  const started=new Promise(resolve=>{markStarted=resolve})
  const waiting=new Promise(resolve=>{release=resolve})
  h.stream=async function*(){
    yield usage
    markStarted()
    await waiting
    yield delta(receipt(job.snapshot))
    yield stop
  }
  return {started,release}
}

test('M0 two windows on the same session run independently and cannot cancel each other',async t=>{
  const h=host(t)
  const first=await h.plan()
  const pending=holdStream(h,first)
  const a=h.send(first)
  await pending.started
  h.window=randomUUID()
  const second=await h.plan(h.id,1)
  rejected(await h.cancel(first),403,'FORBIDDEN')
  h.stream=()=>normal(second.snapshot)
  const b=await h.send(second)
  assert.equal(b.status,200,b.error)
  assert.equal(b.reply.analysisId,second.snapshot.analysisId)
  pending.release()
  const result=await a
  assert.equal(result.status,200,result.error)
  assert.equal(result.reply.analysisId,first.snapshot.analysisId)
  assert.equal(h.sent.length,2)
})

test('M0 cancellation binds both window and session, interrupts one active stream and ignores late success',async t=>{
  const h=host(t)
  const job=await h.plan()
  const pending=holdStream(h,job)
  const response=h.send(job)
  await pending.started
  rejected(await h.send(job),409,'DUPLICATE')
  rejected(await h.send({...job,snapshot:snapshot(1)}),429,'BUSY')
  rejected(await h.cancel(job,{headers:{'x-wly-window':randomUUID()}}),403,'FORBIDDEN')
  rejected(await h.cancel({...job,sessionId:null}),403,'FORBIDDEN')
  assert.equal(h.sent[0].signal.aborted,false)
  assert.equal((await h.cancel(job)).cancelled,true)
  assert.equal(h.sent[0].signal.aborted,true)
  const result=await response
  rejected(result,409,'CANCELLED')
  assert.deepEqual(result.usage,counts)
  pending.release()
  await tick()
  rejected(await h.send(job),409,'DUPLICATE')
  assert.equal(h.sent.length,1)
})

test('M0 cancellation arriving before submission blocks dispatch',async t=>{
  const h=host(t)
  const job=await h.plan()
  assert.equal((await h.cancel(job)).cancelled,true)
  rejected(await h.send(job),409,'DUPLICATE')
  assert.equal(h.sent.length,0)
})

test('M0 timeout, panel disconnect and service disposal stop a stalled provider',async t=>{
  for(const reason of ['timeout','disconnect','dispose'])await t.test(reason,async t=>{
    const h=host(t,{timeout:reason==='timeout'?40:5000})
    const job=await h.plan()
    const pending=holdStream(h,job)
    const controller=new AbortController()
    const response=h.send(job,{signal:controller.signal})
    await pending.started
    if(reason==='disconnect')controller.abort()
    if(reason==='dispose')h.dispose()
    // AbortSignal.timeout is unref'ed. Keep the process alive while waiting
    // and fail promptly if the service incorrectly waits for a late reply.
    const guard=setTimeout(pending.release,1200)
    try{
      const result=await response
      if(reason==='timeout')rejected(result,422,'TIMEOUT')
      else rejected(result,409,'CANCELLED')
      assert.equal(h.sent[0].signal.aborted,true)
      assert.deepEqual(result.usage,counts)
    }finally{clearTimeout(guard);pending.release();await tick()}
    assert.equal(h.sent.length,1)
  })
})

test('M0 caps attempts per minute and requires refreshed consent context after expiry',async t=>{
  let now=0
  const h=host(t,{now:()=>now})
  const job=await h.plan()
  for(let i=0;i<6;i++){
    const snapshotNow=snapshot()
    h.stream=()=>normal(snapshotNow)
    assert.equal((await h.send({...job,snapshot:snapshotNow})).status,200)
  }
  rejected(await h.send(job),429,'BUSY')
  now+=60001
  h.stream=()=>normal(job.snapshot)
  assert.equal((await h.send(job)).status,200)
  now+=16*60000
  rejected(await h.send({...job,snapshot:snapshot()}),403,'FORBIDDEN')
  assert.equal(h.sent.length,7)
})

test('M0 optional injection keeps /wly and the manual local creator independent of analysis availability',async()=>{
  assert.deepEqual(inject,['skills'])
  const routes=[]
  let provider
  const scope={connection:{fetch:{register:r=>routes.push(r)}},webServer:{host:'127.0.0.1'},effect:fn=>fn()}
  apply({skills:{registerProvider:make=>{provider=make({})}},
    inject(deps,start){if(deps.every(key=>key in scope))start(scope)}})
  assert.equal((await provider.list())[0].name,'wly')
  assert.match((await provider.get()).content,/WLY|文风/i)
  assert.deepEqual(routes.map(r=>r.path),['/api/write-like-yourself/skills'])
  const all={...scope,agents:{},llm:{},agentDefaultModel:{}}
  registerAnalysis({inject:(_deps,start)=>start({...all,webServer:{host:'0.0.0.0'}})})
  assert.equal(routes.length,1)
  registerAnalysis({inject:(_deps,start)=>start(all)})
  assert.deepEqual(routes.slice(1).map(r=>r.path).sort(),['cancel','capabilities','jobs'].map(x=>base+x))
  assert.ok(routes.slice(1).every(r=>r.methods.length===1&&r.methods[0]==='POST'))
})
