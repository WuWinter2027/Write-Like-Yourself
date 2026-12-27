import test from 'node:test'
import assert from 'node:assert/strict'
import {active,newDraft,presetRows,sampleScope,withSources,receiveReply,previewDraft,syncArchive} from '../skill-draft.js'
import {progress,readReply,targetId} from '../analysis-inbox.js'
import {listPresets,skillManifest,maxSkillPayload} from '../skill-kit.js'
import {blank} from '../profile.js'

const genre='课程论文'
const sample=(id,text,extra={})=>({genre,id,text,origin:'本人亲笔',title:'私密标题'+id,...extra})
const claim='本文认为，仅凭签收记录尚不足以推定收件人知悉附件内容。'
const reason='签收记录只能证明信件已经送达。'
const limit='若附件另行发送，还须查明其送达时间。'
const first=claim+reason+limit
const profile={...blank(),samples:[sample('one',first),sample('two',reason+limit+claim),
  sample('third','不参与的案例材料。',{genre:'案例分析'})],rules:[
  {genre,id:'x',text:'先限定范围再提出观点。',enabled:true},
  {genre:'通用',id:'y',text:'区分事实和假设。',enabled:true},
  {genre:'通用',id:'z',text:'不启用的规则。',enabled:false},
  {genre:'读书笔记',id:'q',text:'其他文体的规则。',enabled:true}
]}
const candidate={genre,dimension:'论证',action:'先作有限判断，再说明证据的作用。',
  trigger:'需要评价论据时',exception:'仅润色时不改变顺序。',evidence:['S1.P1'],confidence:'高',status:'confirmed'}
const draft=(mode='mine',opts={})=>({...newDraft(mode,genre,profile,opts),label:'像小林一样写作'})
const scope=d=>sampleScope(d,profile)
const preview=d=>previewDraft(d,scope(d))
const read=(id='one')=>({...draft(),selected:[id],allowAnalysis:true})
function reply(d,candidates=[candidate],extra={}){
  const plan=scope(d).plan
  return JSON.stringify({analysisId:plan.analysisId,batchId:targetId(d,plan),authorId:d.authorId,candidates,...extra})
}
const bring=(d,row=candidate)=>receiveReply({...d,inbox:reply(d,[row])},scope(d).plan).rows[0]
const output=d=>JSON.stringify(preview(d))

test('four starts isolate profile preferences, names and samples without mutating the archive',()=>{
  const before=structuredClone(profile)
  assert.equal(preview(draft('blank')).spec.mode,'blank')
  const mine=draft()
  assert.deepEqual(preview(mine).spec.rules,[profile.rules[0].text,profile.rules[1].text])
  assert.equal(preview(mine).spec.name,'write-like-xiao-lin')
  assert.equal(preview({...mine,manualName:'manual-name',label:'改名'}).spec.name,'manual-name')
  assert.throws(()=>preview({...mine,manualName:'../wly'}),/命令名/)
  for(const d of [draft('blank'),draft('reference'),draft('preset',{presetId:'thesis-first'})]){
    assert.equal(preview(d).spec.rules.length,0)
    assert.doesNotMatch(output(d),/先限定范围|区分事实和假设|私密标题/)
  }
  assert.deepEqual(profile,before)
})

test('selection alone grants neither analysis nor retention and holdout covers unselected versions',()=>{
  const d=withSources(draft(),{selected:['one','two','third']})
  assert.equal(scope(d).samples.length,2)
  assert.equal(scope(d).plan.batches.length,0)
  assert.match(preview(d).spec.observation,/亲笔2篇/)
  assert.doesNotMatch(output(d),/签收记录|私密标题/)
  const group={one:{groupId:'v1',holdout:true},two:{groupId:'v1'}}
  const held={...d,allowAnalysis:true,metadata:group,selected:['two']}
  assert.deepEqual(scope(held).plan.batches,[])
  assert.equal(scope(held).stats.brief,'')
  const linked={...d,allowAnalysis:true,metadata:{...group,one:{groupId:'v1'}}}
  assert.equal(scope(linked).stats.primary,1)
  assert.equal(scope(linked).plan.batches.length,2)
})

test('same statistics, distinct ordered text and distinct reviewed methods',()=>{
  const a=read(),b=read('two')
  assert.equal(scope(a).stats.brief,scope(b).stats.brief)
  assert.ok(scope(a).plan.batches[0].request.includes(first))
  assert.ok(scope(b).plan.batches[0].request.includes(reason+limit+claim))
  const t=bring(a)
  assert.equal(t.status,'candidate')
  assert.equal(t.confidence,'低')
  for(const row of [t,{...t,status:'rejected'},{...t,status:'confirmed',disabled:true}]){
    assert.equal(active(row),false)
    assert.ok(!output({...a,rows:[row]}).includes(row.action))
  }
  const A=preview({...a,rows:[{...t,status:'confirmed'}]})
  const other={...candidate,action:'先给出理由，最后归纳结论。'}
  const B=preview({...b,rows:[{...bring(b,other),status:'confirmed'}]})
  assert.ok(A.files['references/style-profile.md'].includes(candidate.action))
  assert.ok(B.files['references/style-profile.md'].includes(other.action))
  assert.doesNotMatch(JSON.stringify([A,B]),/签收记录|私密标题/)
})

test('returning candidates validates this plan, handles code fences and cannot count duplicates twice',()=>{
  const a=read()
  const text=reply(a,[candidate,candidate])
  const inbox='\x60\x60\x60json\n'+text+'\n\x60\x60\x60'
  const delta=receiveReply({...a,inbox},scope(a).plan)
  assert.equal(delta.rows.length,a.rows.length+1)
  assert.throws(()=>receiveReply({...a,...delta,inbox},scope(a).plan),/重复导入/)
  assert.throws(()=>bring(a,{...candidate,evidence:['S2.P1']}),/不属于/)
  assert.throws(()=>bring({...a,allowAnalysis:false}),/授权/)
  assert.throws(()=>receiveReply({...a,inbox:'{invalid}'},scope(a).plan),/JSON/)
})

test('conflicts require a boundary and sample echoes do not bypass the excerpt control',()=>{
  const a={...read(),selected:['one','two'],batch:2}
  const t={...bring(a,{...candidate,counterEvidence:['S2.P1']}),status:'confirmed'}
  assert.throws(()=>preview({...a,rows:[t]}),/相反证据/)
  const row={...t,resolution:'只在允许重组时适用。'}
  assert.match(output({...a,rows:[row]}),/只在允许重组时适用/)
  for(const field of ['action','trigger','exception','resolution']){
    assert.throws(()=>preview({...a,rows:[{...row,[field]:'引用了 '+reason}]}),/原句/)
  }
  assert.throws(()=>preview({...a,citation:reason}),/引注.*原句/)
  const short={...draft(),temp:[sample('s','短句。')],selected:['s'],allowAnalysis:true}
  assert.throws(()=>preview({...short,rows:[{...bring(short),action:'短句。',status:'confirmed'}]}),/原句/)
  const cited={...short,temp:[sample('s','甲案已撤诉。案件申请书经当事人签署并由代理人提交。')]}
  for(const action of ['短句示例‘甲案已撤诉。’','先叙明甲案已撤诉。然后交代理由。','引用「甲案已撤诉」']){
    assert.throws(()=>preview({...cited,rows:[{...bring(cited),action,status:'confirmed'}]}),/原句/)
  }
})

test('unrelated archive additions leave a working draft alone, changed sources and rules invalidate their own results',()=>{
  const d=read()
  const rows=[{...bring(d),status:'confirmed'},...d.rows]
  const current={...d,rows,undo:d.rows,step:'preview',preview:preview({...d,rows})}
  const added={...profile,samples:[...profile.samples,sample('other','另一份材料。')]}
  assert.equal(syncArchive(current,profile,added),current)
  const revised={...added,rules:added.rules.slice(1)}
  const next=syncArchive(current,added,revised)
  assert.equal(next.preview,null)
  assert.equal(next.step,'rules')
  assert.equal(next.rows[0],rows[0])
  assert.deepEqual(preview(next).spec.rules,[profile.rules[1].text])
  const removed=syncArchive(next,revised,{...revised,samples:[]})
  assert.equal(removed.step,'sources')
  assert.equal(removed.allowAnalysis,false)
  assert.equal(removed.undo,null)
  assert.deepEqual(removed.selected,[])
  assert.equal(removed.rows.length,1)
  assert.doesNotMatch(JSON.stringify(removed),/签收记录|先作有限判断/)
})

test('removing archived material while comparing discards the previous version and revoked preferences',()=>{
  const d=read()
  const v={...d,step:'compare',profileVersion:4,baseline:{spec:preview(d).spec},comparison:{},
    rows:d.rows.map((r,i)=>({...r,versionKey:'r'+i}))}
  const now={...profile,rules:profile.rules.slice(1)}
  assert.equal(syncArchive(v,profile,now),v)
  const next=syncArchive(v,now,{...now,samples:[]})
  assert.equal(next.step,'sources')
  assert.equal(next.baseline,null)
  assert.equal(next.profileVersion,1)
  assert.deepEqual(next.rows,[d.rows[1]])
})

test('revoking retention or changing the source invalidates every derived output and undo state',()=>{
  const a=read()
  const retained={...a,keepExcerpts:true,positions:['S1.P1'],rows:[...a.rows,{...bring(a),status:'confirmed'}]}
  const saved=preview(retained)
  assert.ok(saved.request.includes(first))
  assert.ok(saved.files['references/exemplars.md'].includes(first))
  const revoke={...retained,keepExcerpts:false}
  assert.doesNotMatch(output(revoke),/签收记录|私密标题/)
  const next=withSources({...retained,preview:saved,inbox:'旧候选',undo:retained.rows,sent:['B1']},{selected:['two']})
  assert.deepEqual(next.rows,a.rows)
  assert.deepEqual([next.preview,next.undo,next.allowAnalysis,next.positions,next.sent,next.inbox],[null,null,false,[],[],''])
  assert.doesNotMatch(output(next),/签收记录|先作有限判断|旧候选/)
})

test('author groups reject other or unlabelled responses and never inherit a personal rule',()=>{
  const d={...draft('reference'),selected:['r'],allowAnalysis:true,
    temp:[sample('r','参考作者临时材料。',{origin:'参考文章',authorId:'A1'})]}
  const suggestion={...candidate,authorId:'A1'}
  const rule=bring(d,suggestion)
  assert.equal(rule.source,'reference')
  assert.equal(rule.authorId,'A1')
  assert.doesNotMatch(output({...d,rows:[{...rule,status:'confirmed'}]}),/先限定范围|参考作者临时材料/)
  assert.throws(()=>bring(d,{...suggestion,authorId:'A2'}),/作者/)
  assert.equal(bring(d).authorId,'A1')
  assert.throws(()=>receiveReply({...d,inbox:reply(d,[],{authorId:undefined})},scope(d).plan),/缺少任务信息/)
  assert.match(scope({...d,authorId:'A2'}).error,/作者/)
  const next=draft('reference',{authorId:'A2'})
  assert.deepEqual([next.rows,next.temp,next.selected,next.preview],[[],[],[],null])
  assert.equal(preview({...next,rows:[{...candidate,source:'manual',kind:'manual',authorId:'A2',evidence:[]}]}).spec.traits[0].source,'manual')
})

test('preset changes, disabling, and restore operate on a fresh copy with no new genre defaults',()=>{
  const presetId='thesis-first',d=draft('preset',{presetId})
  const orig=structuredClone(d.rows)
  d.rows[0].action='这条写法只存在于副本。'
  d.rows[1].disabled=true
  assert.match(output(d),/只存在于副本/)
  assert.equal(preview(d).spec.traits.length,orig.length-1)
  const rows=presetRows(listPresets(genre)[0])
  assert.deepEqual(rows,orig)
  assert.doesNotMatch(output(draft('preset',{presetId:'compare-first'})),/只存在于副本/)
  assert.throws(()=>newDraft('preset','案例分析',profile,{presetId}),/预设/)
})

test('preview reflects the shared manifest and reports over-limit payload without cutting files',()=>{
  const d={...read(),selected:['long','tail'],keepExcerpts:true,positions:['S1.P1','S2.P1'],
    temp:[sample('long','"'.repeat(99999)),sample('tail','丙'.repeat(20000))]}
  const out=preview(d)
  assert.deepEqual(out.entries.map(e=>e.path),skillManifest.map(e=>e.path))
  assert.equal(out.chars.entry+out.chars.references,out.chars.total)
  assert.equal(out.chars.payload,JSON.stringify(out.spec).length)
  assert.ok(out.chars.payload>maxSkillPayload)
  assert.equal(out.canCreate,false)
  assert.ok(out.files['references/exemplars.md'].includes(d.temp[1].text))
  assert.equal(preview({...d,positions:[]}).canCreate,true)
})

test('the original task survives remounts and archive copies, but not identical author and paragraph aliases',()=>{
  const makeRef=text=>withSources(draft('reference'),{temp:[sample('r',text,{origin:'参考文章',authorId:'A1'})],
    selected:['r'],allowAnalysis:true})
  const a=makeRef(first),b=makeRef(reason+limit+claim),plan=scope(a).plan
  const shuffled=sampleScope({...a,step:'rules',label:'编辑中'},structuredClone(profile)).plan
  assert.equal(shuffled,plan)
  const inbox=reply(a)
  assert.equal(receiveReply({...a,inbox},shuffled).rows[0].status,'candidate')
  for(const changed of [makeRef(first),b,withSources(a,{allowAnalysis:true})]){
    const other=scope(changed).plan
    assert.notEqual(other.analysisId,plan.analysisId)
    assert.equal(other.authorId,plan.authorId)
    assert.equal(other.batches[0].from,plan.batches[0].from)
    assert.throws(()=>receiveReply({...changed,inbox},other),/另一轮分析/)
  }
})

test('refuse stale, ambiguous or incomplete returns and recognise a single chat response without guessing fields',()=>{
  const a=read(),data=reply(a),wrap='\x60\x60\x60'
  const fenced=wrap+'json\n'+data+'\n'+wrap
  for(const inbox of [data,fenced,'分析如下。\n'+fenced+'\n结束。','分析如下。\n'+data]){
    assert.deepEqual(readReply(inbox),JSON.parse(data))
  }
  for(const inbox of [data+data,fenced+fenced,wrap+'json\n'+data,JSON.stringify([candidate]),'[]',
    data.slice(0,-1),reply(a,[],{analysisId:undefined}),'{}','null','1'.repeat(1000001)]){
    assert.throws(()=>receiveReply({...a,inbox},scope(a).plan))
  }
})

test('submission, self-reported delivery, empty replies, batch scope and summary are independent',()=>{
  const d={...read(),selected:['one','two'],placed:['B1'],sent:['B2']}
  const plan=scope(d).plan
  assert.deepEqual(progress(d,plan).waiting,['B1'])
  const empty=receiveReply({...d,inbox:reply(d,[])},plan)
  assert.equal(progress({...d,...empty},plan).returned,1)
  assert.equal(progress({...d,...empty},plan).marked,1)
  assert.deepEqual(empty.rows,d.rows)
  assert.throws(()=>receiveReply({...d,inbox:reply(d,[],{batchId:'summary'})},plan),/当前需要 B1/)
  assert.throws(()=>receiveReply({...d,inbox:reply(d,[],{batchId:'B2'})},plan),/当前需要 B1/)
  assert.throws(()=>bring(d,{...candidate,evidence:['S2.P1']}),/不属于 B1/)
  assert.throws(()=>bring(d,{...candidate,counterEvidence:['S2.P1']}),/不属于 B1/)
  const summary={...d,batch:2}
  const both={...candidate,evidence:['S1.P1','S2.P1']}
  const data=receiveReply({...summary,inbox:reply(summary,[both])},plan)
  const next={...summary,...data,rows:data.rows.map(r=>({...r,status:'confirmed'}))}
  assert.equal(next.rows[0].fromBatch,'summary')
  assert.doesNotMatch(output(next),/analysisId|batchId|fromBatch|analysisSession|versionKey/)
  assert.equal(output(next).includes(plan.analysisId),false)
  assert.deepEqual(data.undo.received,[])
  const fresh=withSources(next,{allowAnalysis:true})
  assert.deepEqual([fresh.received,fresh.sent,fresh.placed,fresh.batch,fresh.inbox,fresh.undo],[[],[],[],0,'',null])
  assert.equal(fresh.rows.some(r=>r.fromBatch),false)
})
