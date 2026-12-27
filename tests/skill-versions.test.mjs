import test from 'node:test'
import assert from 'node:assert/strict'
import {skillFiles,skillPreview,listPresets,workflowVersion} from '../skill-kit.js'
import {newDraft,previewDraft,sampleScope,presetRows,withSources,receiveReply} from '../skill-draft.js'
import {startVersion,restoreVersionRules,compareVersion,confirmVersion,startsPersonal,separateProfile} from '../skill-versions.js'

const genre='课程论文'
const profile={samples:[],rules:[{id:'one',genre,enabled:true,text:'保留原文的条件与例外。'}]}
const rule=action=>({kind:'manual',source:'manual',genre,dimension:'论证',action,
  trigger:'有两种解释时',exception:'仅润色时不调序。',status:'confirmed',evidence:[]})
const draft=(extra={})=>({...newDraft('mine',genre,profile),manualName:'my-paper',...extra})
const preview=d=>previewDraft(d,sampleScope(d,profile))
const saved=d=>({...d,step:'preview',preview:preview(d),saved:{active:true}})

test('a new version keeps the original profile separate and only tracks approved changes',()=>{
  const d=draft({feedback:'仅这次少用短句。',trial:'临时试写内容。',undo:{rows:[]}})
  d.rows.push(rule('先说明共同前提。'),rule('区分事实与推论。'),rule('指出争议所在。'))
  const original=saved(d),backup=structuredClone(original)
  const v=startVersion(original)
  assert.equal(v.step,'rules')
  assert.equal(v.manualName,'my-paper-v2')
  assert.equal(v.profileVersion,2)
  assert.deepEqual([v.trial,v.feedback,v.undo,v.preview,v.saved],['','',null,null,null])
  v.rows[0].action='逐条保留限定语。'
  v.rows[1].exception='资料不齐时不下结论。'
  v.rows[2].disabled=true
  v.rows.pop()
  v.rows.unshift(rule('对照两个前提。'),{...rule('未确认，不应写入。'),status:'candidate'})
  const proposed=preview(v).spec
  const result=compareVersion(v,proposed)
  assert.equal(result.changed,true)
  assert.equal(result.sameName,false)
  assert.deepEqual(result.changes.map(c=>c.type),['修改','修改','停用','删除','新增'])
  assert.equal(result.changes[1].before.action,result.changes[1].after.action)
  const next=confirmVersion(v,proposed)
  assert.equal(next.profileVersion,2)
  assert.deepEqual(next,proposed)
  assert.doesNotMatch(JSON.stringify(next),/versionKey|临时试写|仅这次|未确认|区分事实与推论|指出争议所在/)
  assert.match(skillFiles(next)['references/style-profile.md'],new RegExp('画像版本 2.*流程版本 '+workflowVersion))
  assert.deepEqual(original,backup)
  assert.deepEqual(skillFiles(original.preview.spec),backup.preview.files)
  const again=startVersion({...v,preview:skillPreview(next)})
  assert.equal(again.manualName,'my-paper-v3')
  assert.deepEqual(again.baseline.spec,next)
})

test('a rename alone, same command, source switch or pending raw proposal cannot create a new version',()=>{
  const v=startVersion(saved(draft()))
  const same=preview(v).spec
  assert.equal(compareVersion(v,same).changed,false)
  assert.throws(()=>confirmVersion(v,same),/没有变化/)
  const duplicate={...same,citation:'随文注',name:'my-paper'}
  assert.equal(compareVersion(v,duplicate).sameName,true)
  assert.throws(()=>confirmVersion(v,duplicate),/旧命令/)
  assert.throws(()=>confirmVersion(v,{...same,genre:'读书笔记'}),/来源/)
  assert.throws(()=>confirmVersion(v,{...same,traits:[{...rule('有待确认。'),status:'candidate'}]}),/候选/)
  assert.throws(()=>compareVersion(withSources(v,{selected:[]}),same),/旧版预览/)
  const blank=startVersion(saved({...newDraft('blank',genre,profile),manualName:'blank'}))
  blank.rows.push(rule('首先点明争点。'))
  assert.throws(()=>compareVersion(blank,preview(blank).spec),/空白框架/)
})

test('first personal rule on a blank command can start an independent profile without retyping',()=>{
  const blank=startVersion(saved({...newDraft('blank',genre,profile),manualName:'blank',profileVersion:3}))
  assert.equal(startsPersonal(blank),false)
  assert.throws(()=>separateProfile(blank),/先添加/)
  blank.rows=[rule('首先点明争点。')]
  const fresh=separateProfile(blank)
  assert.equal(fresh.baseline,null)
  const {spec}=preview(fresh)
  assert.equal(spec.mode,'personal')
  assert.equal(spec.profileVersion,1)
  assert.equal(spec.traits[0].action,blank.rows[0].action)
  assert.notEqual(spec.name,blank.baseline.spec.name)
  assert.equal(blank.baseline.spec.profileVersion,3)
})

test('preset reset pairs rules by dimension and the order is stable after inserting or disabling rows',()=>{
  const fresh=()=>presetRows(listPresets(genre)[0])
  const rows=fresh()
  rows[0].action='修改过的副本。'
  rows[2].disabled=true
  const preset={...newDraft('preset',genre,profile,{presetId:'thesis-first'}),rows,manualName:'preset-a'}
  const v=startVersion(saved(preset))
  v.rows=fresh()
  const proposed=preview(v).spec
  const {changes}=compareVersion(v,proposed)
  assert.deepEqual(changes.map(c=>c.type),['修改','新增'])
  assert.equal(changes[0].before.action,'修改过的副本。')
  assert.equal(changes[1].after.dimension,rows[2].dimension)
  assert.equal(confirmVersion(v,proposed).traits.length,rows.length)
})

test('comparisons show excerpt positions alone, and revocation carries no excerpt into the next preview',()=>{
  const d=draft({selected:['s'],temp:[{id:'s',text:'这句只出现在获准留存的原文中。',origin:'本人亲笔',genre}],
    allowAnalysis:true,keepExcerpts:true,positions:['S1.P1']})
  const v=startVersion(saved(d))
  assert.equal(v.analysisSession,d.analysisSession)
  assert.deepEqual(v.positions,d.positions)
  v.positions=[]
  v.keepExcerpts=false
  const proposed=preview(v).spec
  const result=compareVersion(v,proposed)
  assert.deepEqual(result.diff.excerpts,{before:['S1.P1'],after:[]})
  assert.deepEqual(result.changes,[])
  const next=confirmVersion(v,proposed)
  assert.doesNotMatch(JSON.stringify([result,skillPreview(next)]),/只出现在获准留存/)
})

test('restoring and undoing a version keep receipt markers paired with their candidates',()=>{
  const d=draft({selected:['a','b'],allowAnalysis:true,temp:[
    {id:'a',genre,origin:'本人亲笔',text:'甲在段首立论。'},
    {id:'b',genre,origin:'本人亲笔',text:'乙在段尾立论。'}
  ]})
  const {plan}=sampleScope(d,profile)
  const bringBack=(v,batch)=>{
    const {id,rows}=plan.batches[batch]
    const candidate={genre,dimension:'论证',trigger:'有两种解释时',action:'分别说明其依据。',
      exception:'仅润色时不调序。',evidence:[rows[0].at],counterEvidence:[],confidence:'高'}
    const inbox=JSON.stringify({analysisId:plan.analysisId,authorId:plan.authorId,batchId:id,candidates:[candidate]})
    return {...v,batch,...receiveReply({...v,batch,inbox},plan)}
  }
  const v=startVersion(saved(bringBack(d,0)))
  const updated=bringBack({...v,sent:['B1','B2'],keepExcerpts:true,positions:['S2.P1']},1)
  const restored={...updated,...restoreVersionRules(updated)}
  assert.deepEqual(restored.rows,v.rows)
  assert.deepEqual(restored.received,['B1'])
  assert.deepEqual(restored.sent,['B1','B2'])
  assert.deepEqual(restored.positions,['S2.P1'])
  assert.equal(sampleScope(restored,profile).plan.analysisId,plan.analysisId)
  assert.throws(()=>bringBack(restored,0),/已带回/)
  assert.deepEqual(bringBack(restored,1).rows,updated.rows)
  const undone={...restored,...restored.undo,undo:null}
  assert.deepEqual(undone.rows,updated.rows)
  assert.deepEqual(undone.received,['B1','B2'])
  assert.throws(()=>bringBack(undone,1),/已带回/)
})

test('version suggestions respect long command names and the maximum supported version',()=>{
  for(const name of ['a'.repeat(64),'b'.repeat(61)+'-v2','c'.repeat(60)+'-abc']){
    const d=startVersion(saved(draft({manualName:name})))
    assert.notEqual(d.manualName,name)
    assert.ok(d.manualName.length<=64)
    assert.match(preview(d).spec.name,/-v2$/)
  }
  assert.throws(()=>startVersion(saved(draft({profileVersion:Number.MAX_SAFE_INTEGER}))),/上限/)
  assert.throws(()=>startVersion(draft()),/完整预览/)
})

test('removing one of two identical archive preferences does not falsely report a deletion',()=>{
  const d=draft()
  d.rows.push({...d.rows[0],archiveId:'two',genre:'通用'},
    {...d.rows[0],archiveId:'three',action:'第三条偏好。'})
  const v=startVersion(saved(d))
  v.rows.shift()
  v.rows.at(-1).action='修订的第三条偏好。'
  const {changes}=compareVersion(v,preview(v).spec)
  assert.deepEqual(changes.map(c=>c.type),['修改'])
})
