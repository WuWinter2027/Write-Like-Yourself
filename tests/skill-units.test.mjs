import test from 'node:test'
import assert from 'node:assert/strict'
import {pickExcerpts, planAnalysis} from '../skill-analysis.js'
import {skillPreview, candidatesFrom, agentRequest} from '../skill-kit.js'

const genre='课程论文'
const plan=planAnalysis({genre,allowAnalysis:true,samples:[
  {genre,origin:'本人亲笔',text:'先界定单位。\n再联系记录。\n未授权的过渡。\n末句范围。'},
  {genre,origin:'反面样本',text:'反例中的断言。'},
  {genre,origin:'认可的代拟稿',text:'仅作辅助。'}
]})
const items = ['S1.P4','S2.P1','S1.P2','S3.P1','S1.P1']
const candidate={genre,dimension:'论证',trigger:'有两种解释时',action:'先分清行为和手续。',exception:'定义明确时',
  evidence:['S1.P1','S1.P2'],counterEvidence:['S2.P1']}
const [t]=candidatesFrom({analysisId:plan.analysisId,batchId:'summary',authorId:'',candidates:[candidate]},plan)
const input={name:'exemplar-test',genre,mode:'personal',evidenceIndex:plan.evidenceIndex,
  traits:[{...t,status:'confirmed',resolution:'仅讨论记录的证明力。'}],keepExcerpts:true,
  excerpts:pickExcerpts(plan,items,true)}
const path='references/exemplars.md'
test('selected contiguous examples preserve original order and cannot bridge gaps, articles or permissions',()=>{
  const {files}=skillPreview(input)
  const text=files[path]
  assert.equal(text,skillPreview({...input,excerpts:[...input.excerpts].reverse()}).files[path])
  assert.equal(text.match(/^## /gm).length,4)
  assert.match(text,/S1.P1–S1.P2.*示范[\s\S]*先界定单位。[\s\S]*再联系记录。/)
  assert.match(text,/## S1.P4 .*示范\n未关联已确认规则/)
  assert.match(text,/## S2.P1 .*反例\n论证 1 反证 S2.P1/)
  assert.match(text,/## S3.P1 .*旁证/)
  assert.deepEqual(input.excerpts.map(e=>e.at),items)
  assert.doesNotMatch(agentRequest(input),/未授权的过渡/)
  assert.doesNotMatch(agentRequest({...input,keepExcerpts:false}),/先界定单位|仅作辅助|反例中的断言/)
  for (const [name,body] of Object.entries(files)) if(name!==path) assert.doesNotMatch(body,/先界定单位|反例中的断言/)
})
test('links share the profile numbering, filtering unconfirmed rules without renumbering other dimensions',()=>{
  const traits=[t,{...input.traits[0],dimension:'句法'},...input.traits,{...input.traits[0],action:'换一句收束。'}]
  const {files}=skillPreview({...input,traits})
  for(const k of ['句法 1','论证 1','论证 2']) assert.ok(files[path].includes(k+' 依据 S1.P1'))
  assert.doesNotMatch(files[path],/论证 3|句法 2/)
  assert.match(files['references/revision-workflow.md'],/跳过要求调序或补充反例的规则/)
})
