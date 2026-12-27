import assert from 'node:assert/strict'
import test from 'node:test'
import {createAnalysisClient} from '../analysis-client.js'
import {newDraft,sampleScope,withSources,previewDraft} from '../skill-draft.js'
import {prepareSingle,validateSingle} from '../analysis-protocol.js'
import {blank} from '../profile.js'

const genre='课程论文'
const profile=blank()
const route={provider:'test-provider',model:'test-model',effort:'off',maxTokens:2000}
const notice='仅用于接口模拟。'
const row={genre,dimension:'论证',trigger:'待证事实和记载有差距时',action:'先区分记载与推断，再说明证据的边界。',
  exception:'仅润色时保留次序。',evidence:['S1.P1'],counterEvidence:[],confidence:'高',status:'confirmed'}
const response=(body,ok=true)=>({ok,json:async()=>body})
const snapshotReply=(snapshot,candidates=[row])=>{
  const {analysisId,authorId,batchId}=snapshot
  const {plan}=prepareSingle(snapshot)
  const reply=validateSingle(JSON.stringify({analysisId,authorId,batchId,candidates}),plan)
  return {finish:'stop',reply,usage:{totalTokens:1350}}
}

function editor(text='虚构材料。\n待证事实需另作判断。'){
  const sample={id:'archive-001',title:'不提交的标题.md',genre,origin:'本人亲笔',text}
  let draft=withSources(newDraft('mine',genre,profile),{temp:[sample],selected:[sample.id],allowAnalysis:true})
  const scope=sampleScope(draft,profile)
  return {
    get draft(){return draft},
    scope,
    change(fn){draft=fn(draft)},
    run(client,id='test-session'){
      return client.run(id,draft,scope,route,fn=>{draft=fn(draft)})
    }
  }
}

function transport(){
  const calls=[]
  const client=createAnalysisClient(async (path,opts)=>{
    const body=JSON.parse(opts.body)
    const action=path.split('/').at(-1)
    const record={action,path,opts,body}
    calls.push(record)
    if(action==='capabilities')return response({route,notice})
    if(action==='cancel')return response({cancelled:true})
    return new Promise(resolve=>{record.resolve=resolve})
  })
  return {calls,client}
}

test('single analysis uses the same window, anonymous text and exact route, once only',async()=>{
  const {calls,client}=transport()
  const e=editor()
  assert.deepEqual(await client.capabilities('test-session'),{route,notice})
  assert.deepEqual(calls[0].body,{sessionId:'test-session'})
  const work=e.run(client)
  await e.run(client)
  assert.equal(calls.length,2)
  for(const {path,opts,action} of calls){
    assert.equal(path,'/api/write-like-yourself/analysis/'+action)
    assert.equal(opts.credentials,'same-origin')
    assert.equal(opts.mode,'same-origin')
    assert.equal(opts.redirect,'error')
    assert.equal(opts.cache,'no-store')
    assert.equal(opts.headers['X-WLY-Action'],'analysis-v1')
    assert.equal(opts.headers['X-WLY-Window'],calls[0].opts.headers['X-WLY-Window'])
    assert.match(opts.headers['X-WLY-Window'],/^[0-9a-f-]{36}$/)
    assert.doesNotMatch(opts.body,/archive-001|不提交的标题|request|system|prompt/)
  }
  const {body,resolve}=calls[1]
  assert.deepEqual(body,{sessionId:'test-session',route,consent:true,snapshot:{
    text:e.draft.temp[0].text,origin:'本人亲笔',genre,analysisId:e.scope.plan.analysisId,batchId:'B1',authorId:''}})
  const updated={kind:'archive',action:'刚更新的偏好。',status:'confirmed',genre}
  e.change(d=>({...d,rows:[updated],label:'新名字',batch:7,inbox:'手动输入'}))
  resolve(response(snapshotReply(body.snapshot)))
  await work
  const d=e.draft
  assert.equal(d.batch,7)
  assert.equal(d.label,'新名字')
  assert.equal(d.inbox,'手动输入')
  assert.equal(d.undo.inbox,'手动输入')
  assert.equal(d.rows[1],updated)
  assert.deepEqual(d.received,['B1'])
  assert.deepEqual(d.sent,[])
  assert.equal(d.rows[0].confidence,'低')
  assert.equal(d.rows[0].status,'candidate')
  assert.equal(d.direct.totalTokens,1350)
  assert.equal(d.direct.state,'done')
  const {spec}=previewDraft(d,e.scope)
  assert.deepEqual(spec.traits,[])
  assert.deepEqual(spec.rules,[updated.action])
  assert.doesNotMatch(JSON.stringify(spec),/test-provider|test-model|test-session|analysisId|虚构材料/)
})

test('a sidebar cancellation ignores late replies and leaves another session intact',async()=>{
  const {calls,client}=transport()
  const a=editor(),b=editor('另一个窗口。')
  const p=a.run(client,null)
  const q=b.run(client)
  client.sync(new Map([[null,a.draft],['test-session',b.draft]]))
  assert.equal(calls.length,2)
  client.cancel(null)
  assert.equal(calls[0].opts.signal.aborted,true)
  assert.equal(calls[1].opts.signal.aborted,false)
  assert.equal(calls[2].action,'cancel')
  assert.deepEqual(calls[2].body,{sessionId:null,analysisId:a.scope.plan.analysisId})
  calls[0].resolve(response(snapshotReply(calls[0].body.snapshot)))
  calls[1].resolve(response(snapshotReply(calls[1].body.snapshot,[])))
  await Promise.all([p,q])
  assert.equal(a.draft.direct.state,'cancelled')
  assert.deepEqual(a.draft.received,[])
  assert.deepEqual(b.draft.received,['B1'])
  assert.equal(b.draft.direct.added,0)
  assert.equal(b.draft.direct.state,'done')
})

test('changing materials or revoking consent cancels the old job, preserving the new draft',async()=>{
  const {calls,client}=transport()
  const e=editor()
  const p=e.run(client)
  e.change(d=>withSources(d,{selected:[]}))
  const next=e.draft
  client.sync(new Map([['test-session',next]]))
  assert.equal(calls[1].action,'cancel')
  calls[0].resolve(response(snapshotReply(calls[0].body.snapshot)))
  await p
  assert.equal(e.draft,next)
  assert.equal(e.draft.direct,null)
  assert.deepEqual(e.draft.received,[])
  await e.run(client)
  assert.equal(calls.length,2)
})

test('unsupported model, missing disclosure and missing session never select another route',async()=>{
  const {client,calls}=transport()
  assert.ok((await client.capabilities(undefined)).error)
  assert.equal(calls.length,0)
  const other=transport()
  await client.capabilities(null)
  await other.client.capabilities(null)
  assert.notEqual(calls[0].opts.headers['X-WLY-Window'],other.calls[0].opts.headers['X-WLY-Window'])
  for(const bad of [{route,notice:''},{route:{...route,model:''},notice},{error:'无访问权。'}]){
    const broken=createAnalysisClient(async()=>response(bad))
    assert.ok((await broken.capabilities('session')).error)
  }
})

test('no retries or import on truncation, wrong task, extra candidates or a host denial',async()=>{
  for(const change of [r=>{r.finish='length'},r=>{r.reply.analysisId='other'},
    r=>{r.reply.batchId='summary'},r=>{r.reply.authorId='A1'},r=>{r.reply.candidates.push(row)},
    r=>{r.error='没有可用额度。';r.code='NO_CREDIT'}]){
    const {client,calls}=transport()
    const e=editor()
    const p=e.run(client)
    const result=snapshotReply(calls[0].body.snapshot)
    change(result)
    calls[0].resolve(response(result,!result.error))
    await p
    assert.equal(e.draft.direct.state,'error')
    assert.equal(e.draft.direct.totalTokens,1350)
    assert.deepEqual(e.draft.received,[])
    assert.deepEqual(e.draft.rows,[])
    await e.run(client)
    assert.equal(calls.length,1)
  }
})
