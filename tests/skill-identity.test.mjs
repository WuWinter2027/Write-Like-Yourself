import test from 'node:test'
import assert from 'node:assert/strict'
import {newDraft,sampleScope,withSources,receiveReply,previewDraft} from '../skill-draft.js'
import {blank} from '../profile.js'
import {planAnalysis, pickExcerpts} from '../skill-analysis.js'
import {candidatesFrom, skillPreview} from '../skill-kit.js'

const genre = '课程论文'
const sample = (text, props = {}) => ({genre, origin:'本人亲笔', text, ...props})
const plan = (samples, opts = {}) => planAnalysis({genre, samples, allowAnalysis:true, ...opts})
const reference = (text, authorId = 'A1', session) => plan(
  [sample(text, {origin:'参考文章', authorId})], {mode:'reference', authorId, session})
const trait = (evidence = ['S1.P1'], patch = {}) => ({
  genre, dimension:'论证', trigger:'同一限制可能指向数个行为时',
  action:'分列动作后，检验各自受到哪项限定。', exception:'仅润色时不重排。',
  evidence, counterEvidence:[], confidence:'高', ...patch
})
const receipt = (p, batchId = 'B1', candidates = [trait()]) =>
  ({analysisId:p.analysisId, batchId, authorId:p.authorId, candidates})

test('two reference jobs sharing author, batch, article and paragraph numbers cannot accept each other’s result', () => {
  const a = reference('甲在段首立论。')
  const b = reference('乙在段尾立论。')
  assert.deepEqual(a.evidenceIndex, b.evidenceIndex)
  assert.equal(a.batches[0].id, b.batches[0].id)
  assert.ok(typeof a.analysisId === 'string' && a.analysisId.length)
  assert.notEqual(a.analysisId, b.analysisId)
  const reply = JSON.stringify(receipt(a))
  assert.equal(candidatesFrom(reply, a)[0].authorId, 'A1')
  assert.throws(() => candidatesFrom(reply, b), /任务|过期|本轮|analysisId/)
  assert.throws(() => candidatesFrom(receipt(b), a))
  // Even using the same material to start another job must invalidate the old reply there.
  assert.throws(() => candidatesFrom(reply, reference('甲在段首立论。')))
})

test('a draft session survives remounts, copied inputs and unrelated edits but is not a shared author cache', () => {
  const session = {}
  const samples = [sample('一段。', {id:'local-id', groupId:'local-group'})]
  const a = plan(samples, {session})
  const b = plan(structuredClone(samples), {session, step:'rules', label:'草稿新名'})
  assert.equal(a.analysisId, b.analysisId)
  assert.equal(a.batches[0].request, b.batches[0].request)
  const reply = receipt(a)
  assert.equal(candidatesFrom(reply, b).length, 1)
  const other = plan(samples, {session:{}})
  assert.throws(() => candidatesFrom(reply, other))
  assert.equal(plan(samples, {session}).analysisId, a.analysisId)
  assert.doesNotMatch(JSON.stringify(b), /local-id|local-group/)
})

test('one live session rotates on edits, reordering, regrouping, replacement, genre, origin, batching and author changes', () => {
  const session = {}
  const a = sample('原样。', {id:'a'})
  const b = sample('另文。', {id:'b'})
  const build = (extra = {}) => plan([a,b], {session, ...extra})
  const independent = new Set()
  function fresh(p) {
    assert.ok(!independent.has(p.analysisId))
    independent.add(p.analysisId)
    return p
  }
  const initial = fresh(build())
  const reply = receipt(initial, initial.synthesisId)
  fresh(build({samples:[b,a]}))
  const reorderedBack = fresh(build())
  assert.throws(() => candidatesFrom(reply, reorderedBack))
  a.text = '修改。'  // Same length, same object and same paragraph number.
  fresh(build())
  a.id = 'replacement'
  fresh(build())
  a.groupId = 'new-group'
  fresh(build())
  a.origin = '本人修改'
  fresh(build())
  fresh(build({batchChars:3000}))
  fresh(build({batchChars:3000, samples:[a,b].map(s=>({...s, genre:'读书笔记'})),genre:'读书笔记'}))
  const ref = fresh(reference('一样的材料。','A1',session))
  const next = fresh(reference('一样的材料。','A2',session))
  assert.throws(() => candidatesFrom(receipt(ref), next))
})

test('withdrawal and holdout changes expire a job without reading blocked text, including on regrant', () => {
  const session = {}
  const active = [sample('读到的内容。'),sample('只在第一次提供。')]
  const privateDoc = (holdout=false) => ({genre,origin:'本人亲笔',holdout,get text(){throw Error('正文不得读取')}})
  const p = plan(active,{session})
  const held = plan([active[0],privateDoc(true)],{session})
  assert.notEqual(held.analysisId,p.analysisId)
  const old = receipt(held)
  assert.equal(pickExcerpts(held,['S1.P1'],true).length,1)
  const denied = plan([privateDoc(),privateDoc()],{session,allowAnalysis:false})
  assert.equal(denied.batches.length,0)
  assert.throws(()=>candidatesFrom(old,denied))
  assert.throws(()=>candidatesFrom(old,held),/过期|本轮|重新|任务/)
  assert.throws(()=>pickExcerpts(held,['S1.P1'],true))
  const restored = plan(active,{session})
  assert.notEqual(restored.analysisId,p.analysisId)
  assert.throws(()=>candidatesFrom(receipt(p,'summary'),restored))
  // Changing only consent must invalidate a receipt even for the same object references.
  plan(active,{session,allowAnalysis:false})
  const regranted = plan(active,{session})
  assert.notEqual(regranted.analysisId,restored.analysisId)
  assert.throws(()=>candidatesFrom(receipt(restored,'summary'),regranted))
})

test('batch prompts, auxiliary-only prompts and synthesis carry the active identity and keep rows in order', () => {
  const p = plan([sample('一。\n二。'), sample('反例。',{origin:'反面样本'})])
  assert.equal(p.synthesisId,'summary')
  assert.deepEqual(p.batches.map(b=>b.id),['B1','B2'])
  for(const b of p.batches){
    assert.deepEqual(b.rows, JSON.parse(b.request.split('\n').at(-1)))
    assert.equal(b.analysisId,p.analysisId)
    const promptEnvelope = JSON.parse(b.request.split('\n').at(-2))
    assert.deepEqual(promptEnvelope,receipt(p,b.id,promptEnvelope.candidates))
    assert.ok(b.request.includes(p.analysisId))
    assert.ok(b.request.includes(b.id))
    for(const field of ['analysisId','batchId','authorId','candidates']) assert.ok(b.request.includes(field),field)
  }
  for(const field of [p.analysisId,p.synthesisId,'analysisId','batchId','authorId','candidates']) {
    assert.ok(p.synthesis.includes(field),field)
  }
  const summaryEnvelope = JSON.parse(p.synthesis.split('\n').at(-1))
  assert.deepEqual(summaryEnvelope,receipt(p,'summary',summaryEnvelope.candidates))
  assert.deepEqual(candidatesFrom(receipt(p,'B2',[]),p,{batchId:'B2'}),[])
})

test('single-batch and summary targets are distinct and the selected batch must exist', () => {
  const p = plan([sample('甲。'),sample('乙。')])
  const second = receipt(p,'B2',[trait(['S2.P1'])])
  assert.equal(candidatesFrom(second,p,{batchId:'B2'}).length,1)
  assert.throws(()=>candidatesFrom(second,p,{batchId:'B1'}),/批|B1/)
  assert.throws(()=>candidatesFrom(second,p),/汇总|summary|批/)
  const summary = receipt(p,'summary',[trait(['S1.P1','S2.P1'])])
  assert.equal(candidatesFrom(summary,p)[0].confidence,'高')
  assert.throws(()=>candidatesFrom(summary,p,{batchId:'B1'}),/批|B1/)
  for(const batchId of ['B0','B01','B3','B1 ','B1\n','__proto__']){
    assert.throws(()=>candidatesFrom(receipt(p,batchId,[]),p,{batchId}))
  }
  const single = plan([sample('一篇。')])
  assert.equal(candidatesFrom(receipt(single),single).length,1)
  assert.throws(()=>candidatesFrom(receipt(single,'summary'),single))
  assert.equal(candidatesFrom(receipt(single,'summary'),single,{batchId:'summary'}).length,1)
})

test('positive and negative evidence are bounded to the actual batch, even within a single split article', () => {
  const p = plan([sample('甲'.repeat(3500)+'。\n'+'乙'.repeat(3500)+'。')], {batchChars:1800})
  const first = p.batches[0]
  const last = p.batches.at(-1)
  assert.ok(p.batches.length>2)
  assert.deepEqual([...new Set(first.rows.map(r=>r.at))],['S1.P1'])
  assert.equal(last.to,'S1.P2')
  const read = (...items)=>candidatesFrom(receipt(p,first.id,items),p,{batchId:first.id})
  assert.throws(()=>read(trait(),trait(['S1.P2'])))
  assert.throws(()=>read(trait(['S1.P1'],{counterEvidence:['S1.P2']})))
  assert.equal(read(trait()).length,1)
  const crossed = trait(['S1.P1'],{counterEvidence:['S1.P2']})
  assert.deepEqual(candidatesFrom(receipt(p,'summary',[crossed]),p)[0].counterEvidence,['S1.P2'])
  assert.throws(()=>candidatesFrom(receipt(p,'summary',[trait(['S1.P3'])]),p))
  // S1.P1 alone could describe two adjacent fragments. The batch ID disambiguates them.
  assert.equal(p.batches[1].from,first.from)
  assert.throws(()=>candidatesFrom(receipt(p,first.id),p,{batchId:p.batches[1].id}))
})

test('old arrays, missing fields, malformed identities and conflicting author claims are rejected atomically', () => {
  const p = reference('甲文章。')
  const full = receipt(p)
  for (const field of Object.keys(full)) {
    const partial = {...full}
    delete partial[field]
    assert.throws(()=>candidatesFrom(partial,p))
    for(const bad of [null,42,false,{},[full[field]]]){
      assert.throws(()=>candidatesFrom({...full,[field]:bad},p),field)
    }
  }
  for(const old of [[],[trait()],JSON.stringify([trait(['S1.P1'],{authorId:'A1'})])])
    assert.throws(()=>candidatesFrom(old,p),/任务|对象|编号|身份|格式|旧/)
  assert.throws(()=>candidatesFrom({...full,authorId:'A2'},p),/作者/)
  assert.throws(()=>candidatesFrom({...full,candidates:[trait(),trait(['S1.P1'],{authorId:'A2'})]},p),/作者/)
  assert.throws(()=>candidatesFrom(receipt(p,'B1',[trait(['S1.P1'],{batchId:'summary'})]),p),/批/)
  const older = reference('前次样本。')
  assert.throws(()=>candidatesFrom(receipt(p,'B1',[trait(['S1.P1'],{analysisId:older.analysisId})]),p),/任务/)
  assert.equal(candidatesFrom({...full,candidates:[trait(['S1.P1'],{authorId:'A1'})]},p).length,1)
  const own = plan([sample('本人文章。')])
  const {authorId,...noAuthor} = receipt(own)
  assert.equal(authorId,'')
  assert.throws(()=>candidatesFrom(noAuthor,own))
  assert.throws(()=>candidatesFrom({...noAuthor,authorId:'A1'},own),/作者/)
})

test('receipt metadata stays out of the final package and cannot confirm a trait or resolve a conflict', () => {
  const p = reference('独立示范。\n独立反证。')
  const untrusted = trait(['S1.P1'],{counterEvidence:['S1.P2'],status:'confirmed',resolution:'模型声称已解决'})
  const [candidate] = candidatesFrom(JSON.stringify(receipt(p,'B1',[untrusted])),p)
  assert.equal(candidate.status,'candidate')
  assert.equal(candidate.resolution,'')
  const preview = t => skillPreview({name:'reviewed',genre,mode:p.mode,authorId:p.authorId,evidenceIndex:p.evidenceIndex,traits:[t]})
  assert.deepEqual(preview(candidate).spec.traits,[])
  assert.throws(()=>preview({...candidate,status:'confirmed'}),/取舍|相反/)
  const out = preview({...candidate,status:'confirmed',resolution:'只在存在多项行为时使用。'})
  assert.ok(out.files['references/style-profile.md'].includes(candidate.action))
  assert.ok(!JSON.stringify(out).includes(p.analysisId))
  assert.doesNotMatch(JSON.stringify(out),/analysisId|batchId|模型声称已解决|独立示范|独立反证/)
})

test('an old plan plus its matching receipt cannot be injected into another draft, even before the other plan is loaded',()=>{
  const profile=blank()
  const referenceDraft=text=>({...newDraft('reference',genre,profile,{authorId:'A1'}),
    label:'参考',allowAnalysis:true,selected:['same'],temp:[sample(text,{origin:'参考文章',authorId:'A1',id:'same'})]})
  const a=referenceDraft('旧文。'), b=referenceDraft('新文。')
  const scope=sampleScope(a,profile), p=scope.plan, inbox=JSON.stringify(receipt(p))
  assert.throws(()=>receiveReply({...b,inbox},p),/另一轮/)
  assert.throws(()=>previewDraft({...b,positions:['S1.P1'],keepExcerpts:true},scope),/另一轮/)
  assert.equal(receiveReply({...a,inbox},p).rows[0].status,'candidate')
  const other=sampleScope(b,profile).plan
  const denied=withSources(a,{allowAnalysis:false})
  assert.equal(p.current,false)
  assert.equal(other.current,true)
  assert.throws(()=>pickExcerpts(p,['S1.P1'],true))
  assert.throws(()=>candidatesFrom(inbox,p))
  assert.equal(sampleScope(denied,profile).plan.batches.length,0)
})
