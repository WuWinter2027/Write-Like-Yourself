import test from 'node:test'
import assert from 'node:assert/strict'
import {planAnalysis} from '../skill-analysis.js'
import {isEffective, candidatesFrom, listPresets, skillManifest, skillPreview,
  skillSpec, skillFiles, agentRequest, reviewProfileUpdate} from '../skill-kit.js'
import {skillZip} from '../skill-zip.js'

const genre='课程论文'
const samples=['未授权的作者甲引言。','不同文章的未授权句子。','反面材料只作排除依据。'].map((text,i)=>
  ({text,origin:i===2?'反面样本':'本人亲笔',genre}))
const plan=planAnalysis({samples,genre,allowAnalysis:true})
const rule={genre,source:'sample',dimension:'论证',status:'auto',confidence:'中',
  trigger:'需要厘清推论的适用前提时',action:'只改变一个条件，比较两种解释能否成立。',
  exception:'单纯润色时保留原顺序。',evidence:['S1.P1','S2.P1'],counterEvidence:[],resolution:''}
const base={mode:'personal',genre,name:'paper-auto',traits:[rule],evidenceIndex:plan.evidenceIndex}
const profile='references/style-profile.md'

test('automatic rules are effective independently of manual confirmation, across the same nine files',()=>{
  const result=skillPreview(base)
  const {files,spec,request,entries}=result
  assert.equal(entries.length,9)
  assert.deepEqual(Object.keys(files),skillManifest.map(f=>f.path))
  assert.deepEqual(spec.traits,[rule])
  assert.deepEqual(spec.evidenceIndex.map(d=>d.id),['S1','S2'])
  assert.ok(isEffective(rule))
  assert.equal(spec.keepExcerpts,false)
  assert.deepEqual(spec.excerpts,[])
  assert.match(files[profile],/自动筛选规则版本 1/)
  assert.match(files[profile],/自动采用，未经本人逐条确认，可信度 中/)
  assert.match(files[profile],/S1\.P1（本人亲笔，G1）.*S2\.P1（本人亲笔，G2）/)
  assert.doesNotMatch(files[profile],/已确认采用|只用已确认|尚未形成/)
  assert.match(files['references/exemplars.md'],/未附原句/)
  for(const path of ['SKILL.md','references/writing-workflow.md','references/revision-workflow.md',
    'references/feedback.md','references/evaluation.md'])assert.match(files[path],/自动采用/)
  assert.match(files['references/revision-workflow.md'],/默认只润色/)
  assert.doesNotMatch(JSON.stringify(result),/未授权的作者|未授权句子|反面材料只作|analysisId/)
  assert.deepEqual(skillSpec(spec),spec)
  assert.deepEqual(skillFiles(spec),files)
  assert.equal(request,agentRequest(spec))
  assert.deepEqual(JSON.parse(request.split('\n').at(-1)),files)
  const raw=Buffer.from(skillZip(spec.name,files))
  for(const {path,text} of entries){
    assert.equal(files[path],text)
    assert.ok(raw.includes(Buffer.from(spec.name+'/'+path)))
    assert.ok(raw.includes(Buffer.from(text)))
  }
})

test('a model cannot opt into auto adoption, confirmation, or removal of conflicting evidence',()=>{
  for(const status of ['auto','confirmed']){
    const reply={analysisId:plan.analysisId,authorId:'',batchId:'summary',
      candidates:[{...rule,status,counterEvidence:['S3.P1'],resolution:'已经处理',enabled:true}]}
    const [row]=candidatesFrom(reply,plan)
    assert.equal(row.status,'candidate')
    assert.equal(row.confidence,'低')
    assert.equal(row.resolution,'')
    assert.deepEqual(row.counterEvidence,['S3.P1'])
    assert.equal(isEffective(row),false)
    assert.deepEqual(skillSpec({...base,traits:[row]}).traits,[])
  }
})

test('auto requires this genre, two independent handwritten sources and no contrary evidence',()=>{
  for(const patch of [
    {confidence:'低'},{confidence:'证据不足'},{genre:'通用'},{evidence:['S1.P1']},
    {evidence:['S1.P1','S1.P1']},{counterEvidence:undefined},{counterEvidence:['S3.P1']},
    {source:'manual',evidence:[]},{resolution:'假装本人说明'}, {action:''}
  ])assert.throws(()=>skillSpec({...base,traits:[{...rule,...patch}]}))
  for(const patch of [{group:'G1'},{origin:'本人修改'},{origin:'认可的代拟稿'},{origin:'反面样本'}]){
    const index=base.evidenceIndex.map(d=>d.id==='S2'?{...d,...patch}:d)
    assert.throws(()=>skillSpec({...base,evidenceIndex:index}))
  }
  const authorId='A1'
  const ref={...base,mode:'reference',authorId,
    evidenceIndex:base.evidenceIndex.map(d=>({...d,authorId,origin:'参考文章'})),
    traits:[{...rule,authorId,source:'reference'}]}
  assert.throws(()=>skillSpec(ref))
  const preset=listPresets()[0]
  assert.throws(()=>skillSpec({name:'preset',mode:'preset',genre,presetId:preset.id,
    traits:[{...preset.traits[0],status:'auto'}]}))
})

test('disabled, rejected and candidate rows are omitted without changing confirmed legacy output',()=>{
  const explicit={...rule,status:'confirmed',action:'从材料支持范围开始。'}
  const excluded=[{status:'rejected'},{status:'candidate'},{disabled:true},
    {status:'confirmed',disabled:true},{status:'confirmed',enabled:false}]
    .map((patch,i)=>({...rule,...patch,action:'应省略的动作'+i}))
  assert.ok(excluded.every(t=>!isEffective(t)))
  assert.ok(isEffective(explicit))
  const preview=skillPreview({...base,traits:[explicit,...excluded,rule]})
  assert.deepEqual(preview.spec.traits,[explicit,rule])
  assert.match(preview.files[profile],/已确认采用[\s\S]*自动采用，未经本人逐条确认/)
  assert.doesNotMatch(JSON.stringify(preview),/应省略的动作/)
  assert.ok(preview.warnings.some(w=>w.includes('未写入 5 条')))
  const manual=skillFiles({...base,traits:[explicit]})
  assert.doesNotMatch(JSON.stringify(manual),/自动采用/)
  assert.match(manual[profile],/已确认采用/)
  assert.deepEqual(skillFiles({...base,traits:[explicit,...excluded]}),manual)
})

test('manual revision can retain unchanged auto rows, explicitly confirm, or remove, without silent edits',()=>{
  const next={...base,name:'paper-auto-v2',citation:'随文标记'}
  const revise=traits=>reviewProfileUpdate(base,{...next,traits},{confirm:true}).next
  assert.deepEqual(revise([rule]).traits,[rule])
  assert.deepEqual(revise([]).traits,[])
  const edit={...rule,action:'只比较解释边界。'}
  assert.throws(()=>revise([edit]),/确认/)
  assert.throws(()=>revise([rule,rule]),/确认/)
  assert.throws(()=>revise([{...rule,status:'candidate'}]),/候选/)
  assert.equal(revise([{...edit,status:'confirmed'}]).traits[0].status,'confirmed')
  assert.equal(base.traits[0].status,'auto')
})
