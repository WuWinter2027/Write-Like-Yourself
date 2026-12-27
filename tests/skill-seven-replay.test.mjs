import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {recorded} from './dsh-seven-replay.mjs'
import {mergeAutoResult} from '../auto-client.js'
import {blank} from '../profile.js'
import {newDraft,sampleScope,previewDraft} from '../skill-draft.js'
import {skillManifest} from '../skill-kit.js'
import {showcase} from './skill-showcase.mjs'

// These are the exact prompts read by the five separate assessment contexts.
// Regenerate the experiment if a prompt changes; an older answer does not
// constitute a live evaluation of a different question.
const digests=[
  '1d088c494bff39c4ed7d4e1a3f792a3571daa6a7d996b1809a0f4d177b7c4db3',
  'a15447361102664201ea135f88bc4980af1b61d022ec85cc074b05de4e8e085e',
  'ff3900fa5f830edcfa625fb1c6ae20b9f8b24c55b7247f35d79df7ee8e09ab21',
  'e977a04ab723512f1308e7e80473bd84375dda0531debb57bd2e62e0485e7c16',
  '9d76e9aab2dd049dd23aada67c32b7d524ad8e663eafd542ce0467516cca2d9d'
]
const data=input=>JSON.parse(input.requestText.split('\n').at(-1))

test('three fictional papers reproduce all five isolated inputs and 21 complete review passages',()=>{
  const {inputs,record}=recorded()
  assert.deepEqual(inputs.map(p=>p.batchId),['B1','B2','B3','summary','review'])
  assert.deepEqual(inputs.map(p=>createHash('sha256').update(p.system+'\n\n'+p.requestText).digest('hex')),digests)
  assert.deepEqual(record.map(r=>r.candidates.length),[10,10,10,14,14])
  const {passages,rules}=data(inputs[4])
  assert.equal(passages.length,21)
  assert.equal(rules.length,14)
  assert.deepEqual(new Set(rules.map(r=>r.dimension)),new Set(['论证','篇章','段落','句法','词汇','语气','引注']))
  assert.ok(rules.every(r=>!('sources' in r || 'confidence' in r || 'status' in r)))
  assert.deepEqual(data(inputs[3]).flatMap(b=>b.candidates.filter(c=>c.reviewOnly).map(c=>c.id)),['B1.10'])
})

test('independent reservations and single-source evidence remain outside the active profile',()=>{
  const {result,record,preview}=recorded()
  const decisions=record[4].candidates
  assert.equal(decisions.filter(r=>r.verdict==='支持').length,8)
  assert.deepEqual(result.adopted.map(t=>t.dimension),['论证','篇章','句法'])
  assert.deepEqual(result.review.map(t=>t.index+1),[1,3,4,5,6,8,9,11,12,13,14])
  assert.deepEqual(result.review.flatMap(t=>t.counterEvidence??[]),['S3.P5','S2.P5'])
  const text=Object.values(preview.files).join('\n')
  for(const {reason} of decisions)assert.ok(!text.includes(reason))
  for(const {index} of result.review)assert.ok(!text.includes(record[3].candidates[index].action))
  for(const i of [1,6,9])assert.ok(text.includes(record[3].candidates[i].action))
  assert.equal((text.match(/未指定，不推断。/g)??[]).length,4)
  assert.ok(result.adopted.every(t=>t.status==='auto'))
})

test('offline reader preserves the entire Markdown of each of the nine generated files',()=>{
  const {preview,result}=recorded()
  const html=showcase({name:preview.spec.name,files:preview.files,source:'测试',model:'独立上下文',counts:result.adopted.length})
  const original=Array.from(html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g),m=>m[1]
    .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&#39;',"'")
    .replaceAll('&#13;','\r').replaceAll('&amp;','&'))
  assert.equal(original.length,9)
  assert.deepEqual(original,skillManifest.map(f=>preview.files[f.path]))
  assert.doesNotMatch(html,/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)=/i)
})

test('one-click draft imports fourteen observations and previews the same nine files with only three effective rules',t=>{
  const {snapshot,result,preview}=recorded()
  // Scope deterministic identity to this fixture only, exactly like replaying
  // a captured request. Production sessions still allocate fresh random ids.
  const {analysisId,genre,samples}=snapshot
  const random=t.mock.method(globalThis.crypto,'getRandomValues',buf=>{
    assert.equal(buf.length,16)
    buf.set(Buffer.from(analysisId,'hex'))
    return buf
  })
  const profile=blank(),temp=samples.map((s,i)=>({...s,id:'paper-'+i,genre}))
  const draft={...newDraft('mine',genre,profile),temp,selected:temp.map(s=>s.id),allowAnalysis:true,
    quick:true,auto:{},manualName:preview.spec.name,label:preview.spec.label,profileVersion:1}
  const scope=sampleScope(draft,profile)
  random.mock.restore()
  assert.equal(scope.plan.analysisId,analysisId)
  const {reply,review,diagnostics}=result
  const held=new Map(review.map(r=>[r.index,r.reason]))
  const merged=mergeAutoResult(draft,scope,JSON.parse(JSON.stringify({
    reply,diagnostics,batchCounts:diagnostics.map(d=>d.total),omittedCount:0,
    adopted:reply.candidates.flatMap((_,i)=>held.has(i)?[]:[i]),
    reasons:reply.candidates.map((_,i)=>held.get(i)||'通过')
  })),profile)
  assert.equal(merged.rows.length,14)
  assert.equal(merged.auto.adopted,3)
  assert.equal(merged.rows.filter(r=>r.status==='candidate').length,11)
  assert.deepEqual(previewDraft(merged,scope).files,preview.files)
})
