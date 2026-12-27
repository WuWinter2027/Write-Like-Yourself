import assert from 'node:assert/strict'
import test from 'node:test'
import {blank} from '../profile.js'
import {newDraft,withSources} from '../skill-draft.js'
import {createAnalysisClient} from '../analysis-client.js'
import {groupSamples} from '../auto-analysis.js'

const genre='课程论文'
const route={provider:'fixture',model:'mock',effort:'off',maxTokens:2048}
const caps={route,name:'my-paper',canInstall:true,notice:'模拟回执。'}
const samples=['阴雨延续了十四天，河岸的草木受损。','新仓库需要重新核算地基的荷载。'].map((text,i)=>({
  id:'private-'+i,title:'不上传的标题'+i,origin:'本人亲笔',text,genre
}))
const row={dimension:'论证',genre,trigger:'证据不充分时',action:'先写清材料涉及的事实，再评估推断需要的前提。',
  exception:'只改文字时保留原有论证。',evidence:['S1.P1','S2.P1'],counterEvidence:[],confidence:'中',status:'confirmed'}
const done=({snapshot})=>({state:'done',completed:4,total:4,attempts:4,budget:4,usage:{totalTokens:350},
  reply:{analysisId:snapshot.analysisId,batchId:'summary',authorId:'',candidates:[row]},adopted:[0],reasons:['通过']})
const failure={state:'error',code:'RATE_LIMIT',step:'未完成第 2 批',error:'稍后再试。',retryable:true,
  completed:1,total:4,attempts:2,budget:4,usage:{totalTokens:140}}
const receipt={name:caps.name,active:true}

function setup(handler=({action,body})=>action==='start'?done(body):receipt,delta={},rules=[]){
  const calls=[],sessionId='editor'
  const profile={...blank(),rules}
  let draft={...newDraft('mine',genre,blank()),temp:samples,selected:samples.map(s=>s.id),quick:true,noPrefs:true,...delta}
  const client=createAnalysisClient(async(url,init)=>{
    const body=JSON.parse(init.body)
    const action=url.split('auto-').at(-1)
    const entry={action,body,init}
    calls.push(entry)
    const value=await handler(entry)
    return {ok:!!value?.state||!value?.error,json:async()=>value}
  }).auto
  const setDraft=update=>{
    draft=typeof update==='function'?update(draft):update
    client.sync(draft?new Map([[sessionId,draft]]):new Map(),profile)
  }
  return {calls,setDraft,get draft(){return draft},cancel:()=>client.cancel(sessionId),
    run:(action,cap=caps)=>client.run({sessionId,draft,profile,setDraft,
      inventory:groupSamples(samples,genre),cap,hasCommand:async()=>undefined},action)}
}

test('one click shares only anonymous selected inputs and installs only the screened rows',async()=>{
  const e=setup(undefined,{},[{enabled:true,text:'存档里的旧偏好。',genre}])
  await Promise.all([e.run(),e.run()])
  assert.equal(e.draft.auto.state,'installed')
  assert.equal(e.draft.auto.adopted,1)
  assert.deepEqual(e.draft.saved,{active:true})
  assert.deepEqual(e.calls.map(c=>c.action),['start','install'])
  const [{body},{body:{spec}}]=e.calls
  assert.equal(body.budget,4)
  assert.deepEqual(body.snapshot.samples,samples.map(({text,origin})=>({text,origin})))
  assert.doesNotMatch(JSON.stringify(e.calls.map(c=>c.body)),/旧偏好|private-|标题/)
  assert.deepEqual(spec.rules,[])
  assert.equal(spec.observation,'')
  assert.deepEqual(spec.excerpts,[])
  assert.equal(spec.traits[0].status,'auto')
  assert.equal(spec.label,'我的课程论文')
  assert.doesNotMatch(JSON.stringify(spec),/阴雨|仓库|analysisId/)
})

test('review settings, local rejection, disabled or opposing preferences prevent unattended installation',async()=>{
  for(const [delta,rules] of [[{reviewFirst:true}],[{rows:[{...row,kind:'model',status:'rejected'}]}],
    [{},[{enabled:false,text:'曾经停用。',genre}]],[{},[{enabled:true,text:'不要先写材料。',genre:'通用'}]]]){
    const e=setup(undefined,delta,rules)
    await e.run()
    assert.equal(e.draft.auto.state,'review')
    assert.equal(e.draft.rows[0].status,'candidate')
    assert.equal(e.calls.length,1)
  }
})

test('a declined retry never increases the budget or usage, and accepted retries resume by id only',async()=>{
  const queue=[failure,{code:'RATE_LIMIT',error:'仍在限流。'},{code:'BUSY',error:'忙碌。'},
    {...failure,budget:5,completed:3,attempts:5,step:'未完成独立复核',usage:{totalTokens:480}},
    {...failure,budget:6,completed:3,attempts:6,step:'未完成独立复核',retryable:false,usage:{totalTokens:510}}]
  const e=setup(()=>queue.shift())
  await e.run()
  for(let i=0;i<2;i++){
    await e.run('resume')
    const {budget,retryable,completed,attempts,usage}=e.draft.auto
    assert.deepEqual([budget,retryable,completed,attempts,usage.totalTokens],[4,true,1,2,140])
  }
  await e.run('resume')
  await e.run('resume')
  await e.run('resume')
  assert.equal(e.draft.auto.usage.totalTokens,510)
  assert.equal(e.draft.auto.retryable,false)
  assert.deepEqual(e.calls.map(c=>c.body.budget),[4,5,5,5,6])
  for(const {body,action} of e.calls.slice(1)){
    assert.equal(action,'resume')
    assert.deepEqual(body,{sessionId:'editor',analysisId:e.draft.auto.analysisId,consent:true,route,budget:body.budget})
  }
})

test('resetting the failed draft releases host input, revisiting it in place keeps retry available',async()=>{
  for(const drop of [()=>null,d=>withSources(d,{selected:[]})]){
    const e=setup(()=>failure)
    await e.run()
    const {analysisId}=e.draft.auto
    e.setDraft(d=>({...d,quick:false}))
    assert.equal(e.calls.length,1)
    e.setDraft(drop)
    e.setDraft(null)
    assert.deepEqual(e.calls.map(c=>c.action),['start','cancel'])
    assert.deepEqual(e.calls[1].body,{analysisId,sessionId:'editor'})
  }
})

test('cancellation ignores late data even if transport fails to interrupt the original request',async()=>{
  let resolve
  const e=setup(({action})=>action==='start'?new Promise(ok=>{resolve=ok}):{})
  const work=e.run()
  e.cancel()
  resolve(done(e.calls[0].body))
  await work
  assert.equal(e.calls[0].init.signal.aborted,true)
  assert.equal(e.draft.auto.state,'cancelled')
  assert.deepEqual(e.draft.rows,[])
  assert.deepEqual(e.calls.map(c=>c.action),['start','cancel'])
})

test('a lost install response is checked read-only, including while the original write is still in progress',async()=>{
  let original
  const e=setup(({action,body})=>{
    if(action==='start')return original=done(body)
    if(action==='install')throw Error('断联')
    if(action==='status')return e.calls.length===3?original:{state:'installed',receipt}
  })
  await e.run()
  assert.equal(e.draft.auto.state,'unknown')
  await e.run('status')
  assert.equal(e.draft.auto.state,'unknown')
  await e.run('status')
  assert.equal(e.draft.auto.state,'installed')
  assert.deepEqual(e.calls.map(c=>c.action),['start','install','status','status'])
})

test('a conflict retries installation only, and unavailable local writes leave ZIP files',async()=>{
  const e=setup(({action,body})=>action==='start'?done(body):body.spec.name==='my-paper'?
    {error:'同名。',code:'CONFLICT'}:{name:'my-paper-2',active:false})
  await e.run()
  assert.equal(e.draft.auto.state,'conflict')
  await e.run('install',{...caps,name:'my-paper-2'})
  assert.equal(e.draft.auto.state,'installed')
  assert.equal(e.draft.preview.spec.name,'my-paper-2')
  assert.deepEqual(e.calls.map(c=>c.action),['start','install','install'])
  const offline=setup()
  await offline.run('start',{...caps,canInstall:false})
  assert.equal(offline.draft.auto.state,'export')
  assert.equal(Object.keys(offline.draft.preview.files).length,9)
  assert.equal(offline.calls.length,1)
})

function emptySummary(body){
  const result=done(body)
  const batchReplies=[1,2].map(i=>({...result.reply,batchId:'B'+i,
    candidates:[{...row,evidence:['S'+i+'.P1']}]}))
  return {...result,reply:{...result.reply,candidates:[]},adopted:[],reasons:[],batchCounts:[1,1],batchReplies}
}

test('a reviewed summary may contain fourteen rows and each batch up to ten, never more',async()=>{
  for(const [batchCount,summaryCount,expected] of [[10,14,'review'],[11,14,'error'],[10,15,'error']]){
    const e=setup(({body})=>{
      const result=done(body)
      result.reply.candidates=Array.from({length:summaryCount},(_,i)=>({...row,action:row.action+'第'+(i+1)+'项。'}))
      return {...result,adopted:[],reasons:[],batchCounts:[batchCount,10]}
    })
    await e.run()
    assert.equal(e.draft.auto.state,expected)
    assert.equal(e.draft.rows.length,expected==='review'?14:0)
    assert.equal(e.calls.length,1)
  }
})

test('diagnostics survive installation and an empty summary without affecting adoption or the skill payload',async()=>{
  const diagnostics=[1,1].map(total=>({total,withheld:0,eligible:1}))
  for(const empty of [false,true]){
    const e=setup(({action,body})=>action==='start'?
      {...(empty?emptySummary(body):done(body)),batchCounts:[1,1],diagnostics}:receipt)
    await e.run()
    assert.deepEqual(e.draft.auto.diagnostics,diagnostics)
    assert.equal(e.draft.auto.state,empty?'review':'installed')
    assert.equal(e.draft.auto.adopted,empty?0:1)
    assert.equal(e.draft.auto.emptySummary,empty)
    assert.equal(e.calls.length,empty?1:2)
    assert.doesNotMatch(JSON.stringify(e.calls.map(c=>c.body)),/diagnostics|eligible|withheld/)
  }
})

test('inconsistent or non-numeric diagnostics do not reach the editor or installation',async()=>{
  const ok={total:1,withheld:0,eligible:1}
  for(const diagnostics of [null,{},[],[ok],[ok,ok,ok], [ok,null],
    ...[{eligible:2},{eligible:0.5},{eligible:-1},{withheld:1},{total:2},
      {total:'1'},{withheld:null},{extra:'untrusted-claim'}].map(patch=>[ok,{...ok,...patch}])]){
    const e=setup(({body})=>({...done(body),batchCounts:[1,1],diagnostics}))
    await e.run()
    assert.equal(e.draft.auto.state,'error')
    assert.equal(e.draft.auto.diagnostics,undefined)
    assert.doesNotMatch(e.draft.auto.error,/untrusted-claim/)
    assert.deepEqual(e.draft.rows,[])
    assert.equal(e.calls.length,1)
  }
})

test('empty summary retains only validated batch candidates in order and never installs or resends',async()=>{
  for(const empty of [true,false]){
    const e=setup(({body})=>{
      const result=emptySummary(body)
      if(empty){result.batchReplies[0].candidates=[];result.batchCounts[0]=0}
      return result
    })
    await e.run()
    assert.equal(e.draft.auto.state,'review')
    assert.equal(e.draft.auto.batchPending,empty?1:2)
    assert.equal(e.draft.auto.adopted,0)
    assert.deepEqual(e.draft.received,['B1','B2','summary'])
    assert.deepEqual(e.draft.rows.map(r=>r.fromBatch),empty?['B2']:['B1','B2'])
    assert.ok(e.draft.rows.every(r=>r.status==='candidate'))
    assert.equal(e.draft.preview,null)
    await e.run()
    await e.run('install')
    assert.equal(e.calls.length,1)
  }
})

test('any invalid batch or final identity rejects the entire empty-summary fallback',async()=>{
  for(const change of [r=>r.batchReplies.pop(),r=>r.batchReplies.reverse(),r=>{r.batchCounts[1]=0},
    r=>{r.batchCounts[1]=-1},r=>{r.adopted=[0]},r=>{r.reply.analysisId='old'},
    r=>{r.batchReplies[1].candidates[0].evidence=['S1.P1']},r=>{r.batchReplies[1].authorId='A2'}]){
    const e=setup(({body})=>{const result=emptySummary(body);change(result);return result})
    await e.run()
    assert.equal(e.draft.auto.state,'error')
    assert.deepEqual(e.draft.received,[])
    assert.deepEqual(e.draft.rows,[])
    assert.equal(e.calls.length,1)
  }
})
test('excluded rules stay out of the editor and do not trigger empty-summary recovery',async()=>{
  for(const omittedCount of [1,-1,1.5,15,'1']){
    const e=setup(({body})=>{
      const d=done(body)
      d.reply.candidates=[]
      return {...d,omittedCount,adopted:[],batchCounts:[1,1],reasons:['原依据全部受质疑。']}
    })
    await e.run()
    assert.equal(e.draft.auto.state,omittedCount===1?'review':'error')
    assert.equal(e.draft.rows.length,0)
    assert.ok(!e.draft.auto.emptySummary)
    assert.equal(e.calls.length,1)
  }
})
