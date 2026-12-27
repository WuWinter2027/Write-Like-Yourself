import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {arms,followArms,writerInput,style,results,task,followTask,blindPrompt,preferencePrompt,report} from './skill-study2.mjs'
const data=results()
const charCount=s=>s.replace(/\s/gu,'').length

test('study inputs use the same per-task facts, verified treatment, author and context budget, with no evaluation answers',()=>{
  for(const [follow,ids,record] of [[false,arms,data],[true,followArms,data.follow]]) {
    for(const id of ids) {
      const input=writerInput(id,follow)
      assert.ok(input.endsWith(follow?followTask:task))
      for(const ref of data.refs) for(const text of Object.values(ref)) assert.ok(!input.includes(text))
      assert.equal(style(id).length,record.costs[id].chars)
      assert.equal(Buffer.byteLength(style(id)),record.costs[id].bytes)
      assert.equal(createHash('sha256').update(input).digest('hex'),record.costs[id].sha256)
    }
  }
  for(const i of [1,2]) {
    const docs=style('B'+i).split('\n').slice(1).join('\n').split('\n\n---\n\n')
    assert.equal(docs.length,2)
    for(const [n,doc] of docs.entries()) for(const p of doc.split(/\n+/)) {
      for(const type of 'CDF') assert.ok(!style(type+i).includes(p))
      assert.equal(style('E'+i).includes(p),n===0)
      for(const type of 'GI') assert.ok(style(type+i).includes(p))
    }
    const withoutUnits=t=>style(t+i).replace(/references\/exemplars\.md\n#[\s\S]*?\nreferences\/legal-citation\.md\n#/,'')
    assert.equal(withoutUnits('D'),withoutUnits('E'))
    assert.equal(withoutUnits('E'),withoutUnits('G'))
  }
})

test('all synthetic outputs are retained within budget, with long sections, rewrite quotation and pending markers',()=>{
  const limits={H:[145,215],U:[145,215],R:[145,215],P:[85,145],L:[720,1020]}
  for(const arm of arms) {
    const draft=data.texts[arm]
    for(const [t,[min,max]] of Object.entries(limits)){
      const n=charCount(draft[t])
      assert.ok(n>=min && n<=max,arm+t)
    }
    const chapters=draft.L.split(/一、受理|二、表决|三、公开/u).slice(1)
    assert.equal(chapters.length,3)
    for(const chapter of chapters) assert.ok(chapter.trim().split(/\n+/).length>=2)
    assert.match(draft.P,/除非另有决定.*“无需复审”.*\[待核\]/s)
    assert.match(draft.R,/“六月一日前提交申请，附件可在通知后三日内补正”/)
  }
  for(const arm of followArms) for(const t of 'NVW'){
    const n=charCount(data.follow.texts[arm][t])
    assert.ok(n>=145 && n<=215,arm+t)
  }
})

test('reviewers see anonymous manuscripts, every task has one copy per arm and score ties are preserved',()=>{
  for (const [review,keys] of Object.entries(data.keys)){
    const prompt=blindPrompt(data,review)
    assert.doesNotMatch(prompt,/试写|references\/|\/trial|analysisId/)
    for(const t of review) {
      const group=Object.keys(keys).filter(k=>k[0]===t)
      assert.deepEqual(group.map(k=>keys[k]).sort(),[...arms].sort())
      for(const k of group) {
        assert.ok(prompt.includes(data.texts[keys[k]][t]))
        const {a,b,note,risk}=data.ratings[review][k]
        assert.ok([a,b].every(n=>Number.isInteger(n)&&n>=0&&n<=3))
        assert.ok(note && typeof risk==='string')
      }
    }
  }
  assert.equal(report(data).reduce((n,row)=>n+row.agree,0),18)
  assert.equal(report(data)[0].identified,null)
})

test('within-author preference keys match each author and task, including non-winning and flagged manuscripts',()=>{
  for(const [follow,study] of [[false,data.preference],[true,data.follow]]){
    for(const [review,keys] of Object.entries(study.keys)){
      const prompt=preferencePrompt(data,review,follow)
      assert.doesNotMatch(prompt,/references\/|\/trial|analysisId/)
      const id=review.at(-1)
      for(const [t,row] of Object.entries(study.ratings[review])) {
        const pool=Object.keys(keys).filter(k=>k[0]===t)
        const expected=(follow?followArms:arms).filter(a=>a==='A'||a[1]===id)
        assert.deepEqual(pool.map(k=>keys[k]).sort(),expected.sort())
        for(const k of [...row.first,...row.second,...Object.keys(row.risk)])assert.ok(pool.includes(k))
        assert.ok(row.why && row.first.every(k=>!row.second.includes(k)))
      }
    }
  }
})

test('learning archive preserves independent article boundaries and the reviewed decisions remain fixtures only',()=>{
  const study=JSON.parse(readFileSync(new URL('./fixtures/wly-study2.json',import.meta.url),'utf8'))
  for(const id of ['A1','A2']){
    const {requests,replies}=study.learning[id]
    const batches=['B1','B2','summary']
    assert.deepEqual(Object.keys(replies).sort(),batches)
    for(const [i,batch] of batches.entries()){
      const response=replies[batch]
      assert.equal(response.authorId,id)
      assert.equal(response.analysisId,'ARCHIVED-'+id)
      assert.equal(response.batchId,batch)
      assert.ok(requests[i].includes(response.analysisId))
      for(const ref of data.refs) for(const text of Object.values(ref)) assert.ok(!requests[i].includes(text))
    }
    assert.deepEqual(study[id].map(t=>t.action),replies.summary.candidates.map(t=>t.action))
    assert.ok(study[id].every(t=>t.status==='candidate' && t.authorId===id))
  }
})

test('current generation keeps choices separate from the evidence register, with review after drafting',()=>{
  const live=style('E1',true)
  const index=live.indexOf('## 证据索引')
  assert.ok(index>live.indexOf('## 引注') && index>0)
  assert.ok(live.includes('初稿完成后') && live.includes('计量单位') && live.includes('有反证')===false)
  assert.ok(live.includes('S1.P1–S1.P2') && live.includes('论证 1 依据 S1.P1'))
  assert.ok(!live.includes('ARCHIVED-') && !live.includes('analysisId'))
})
