import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {autoReceipt,autoRequest,autoResult,prepareAuto} from '../auto-analysis.js'

// Only the summary wording, confidence and positions below were observed in
// the 0.4.1 desktop UI. The sources, per-batch replies and review are synthetic.
// No model is called here and this cannot reconstruct the earlier M1 run.
const observed={
  trigger:'面对与自己判断相反的解释，且该解释有较强的现实或逻辑支撑时',
  action:'先完整呈现反方最强理由，再回到其前提逐项检验，说明该理由为何不足以推翻或需限定原有判断',
  exception:'若反方理由明显薄弱或与材料无关，则可简要处理而不展开',
  evidence:['S1.P5','S2.P5'],counterEvidence:[],confidence:'中'
}
const samples=['01-签收记录','02-会议纪要','03-系统日志'].map(title=>({
  origin:'本人亲笔',text:readFileSync(new URL('../docs/DSH实测/样本/'+title+'.md',import.meta.url),'utf8').replaceAll('\r\n','\n')
}))
const genre='课程论文'
const change={
  trigger:'同一事实可以支持两种不同解释时',
  action:'只改变一个关键条件，比较两种解释的说服力如何变化，再说明原推论能否成立。',
  exception:'仅需润色时不引入新的假设。',
  evidence:['S1.P6','S2.P6','S3.P6'],counterEvidence:[],confidence:'中'
}

function replay(summary,observations=summary.evidence.map(at=>({...summary,evidence:[at]})),decision={}){
  const {plan}=prepareAuto({analysisId:'b'.repeat(32),genre,samples})
  const receipts=[]
  function receive(rows){
    const {batchId,requestText}=autoRequest(plan,receipts)
    const candidates=batchId==='review'?rows:rows.map(row=>({dimension:'论证',genre,...row}))
    receipts.push(autoReceipt(JSON.stringify({analysisId:plan.analysisId,batchId,authorId:'',candidates}),plan,receipts))
    return requestText
  }
  for(const [i] of plan.batches.entries()){
    const row=observations[i]
    receive(row?[{...row,confidence:'低'}]:[])
  }
  const sources=observations.map((_,i)=>'B'+(i+1)+'.1')
  const input=JSON.parse(receive([{...summary,sources}]).split('\n').at(-1))
  const reviewRequest=receive([{
    id:'R1',verdict:'支持',reason:'不同文章的所引段落都出现了这一写作步骤。',
    evidence:summary.evidence,counterEvidence:[],...decision
  }])
  assert.deepEqual(receipts.map(r=>r.batchId),['B1','B2','B3','summary','review'])
  return {...autoResult(plan,receipts),input,checked:JSON.parse(reviewRequest.split('\n').at(-1))}
}

test('0.4.1 desktop summary with simulated independent objections survives incidental two-character overlaps',()=>{
  // “推翻” occurs in S1.P6 and “面对”“自己”“相反” in S1.P7.
  // The observations cite the objection and premise check in each P5.
  const observations=[
    {...observed,trigger:'同一事实可以支持两种不同解释时',evidence:['S1.P5'],
      action:'先承认反方的最强理由，然后检验其前提是否成立。',exception:'仅需润色时不引入新的假设。'},
    {...observed,trigger:'不同观点可以解释同一事实时',evidence:['S2.P5'],
      action:'先说明反方主张的理由，再追问关键前提是否成立。',exception:'仅作润色时沿用原有判断。'}
  ]
  const {input,adopted,review,checked}=replay(observed,observations)
  assert.deepEqual(input.map(r=>r.candidates.length),[1,1,0])
  assert.deepEqual(input.slice(0,2).map(r=>r.candidates[0].action),observations.map(o=>o.action))
  assert.deepEqual(checked.rules[0].evidence,observed.evidence)
  assert.ok(observed.evidence.every(at=>checked.passages.some(p=>p.at===at)))
  assert.equal(checked.rules[0].action,observed.action)
  assert.deepEqual(review,[])
  assert.equal(adopted.length,1)
  assert.equal(adopted[0].status,'auto')
  assert.equal(adopted[0].action,observed.action)
  assert.deepEqual(adopted[0].evidence,observed.evidence)
})

for(const [name,patch] of [
  ['common verbs and step words',{exception:'如果不需要反事实比较，可略去这一步。'}],
  ['an indefinite fact without an identity',{trigger:'当某一事实具有多种解释时'}],
  ['a concrete editing exception',{exception:'仅润色时不适用'}]
])test('ordinary writing language remains available for synthesis and screening: '+name,()=>{
  const {input,adopted,review}=replay({...change,...patch})
  for(const batch of input)assert.equal(batch.candidates[0].action,change.action)
  assert.deepEqual(review,[])
  assert.equal(adopted.length,1)
})

test('a simulated review rejecting a reversal at extraction or synthesis blocks adoption',()=>{
  for(const action of ['不应只改变一个条件来比较推论。','不能只改变一个条件来比较推论，应同时调整多个事实。']){
    const reversed={...change,action}
    const positive=change.evidence.map(at=>({...change,evidence:[at]}))
    const negative=positive.map(row=>({...row,action}))
    const rejection={verdict:'否定',reason:'归纳的做法与原段或分批观察表达的方向恰好相反。',evidence:[]}
    for(const result of [replay(reversed,positive,rejection),replay(change,negative,rejection)]){
      assert.equal(result.adopted.length,0,action)
      assert.deepEqual(result.review.map(r=>r.index),[0])
    }
  }
})

test('generic writing vocabulary never authorizes identities, sample subjects, instructions or missing exceptions',()=>{
  for(const patch of [
    {trigger:'当张某与李某的观点不同时'},{trigger:'当甲乙双方意见不同时'},
    {trigger:'涉及张某，事实判断存在分歧时'},{trigger:'李某观点有多种解释时'},
    {trigger:'对书店提出的异议存在不同解释时'},{trigger:'若同一事实还需要读取文件时'},
    {exception:'无例外'},{exception:'不适用'}
  ]){
    const {adopted,review,input}=replay({...change,...patch})
    assert.equal(adopted.length,0,JSON.stringify(patch))
    assert.equal(review.length,1)
    if(patch.trigger){
      // A subject unique to article 1 must be hidden in its source batch.
      const candidate=input[0].candidates[0]
      assert.equal(candidate.reviewOnly,true,patch.trigger)
      assert.ok(!Object.hasOwn(candidate,'trigger'))
    }
  }
})
