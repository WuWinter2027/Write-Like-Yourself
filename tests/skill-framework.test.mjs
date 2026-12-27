import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rm,mkdir,copyFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
import {planAnalysis,pickExcerpts} from '../skill-analysis.js'
import {skillFiles,skillSpec,skillPreview,agentRequest,skillManifest,skillEndpoint,
  candidatesFrom,listPresets,dimensions,maxSkillPayload,reviewProfileUpdate} from '../skill-kit.js'
import {skillRoute} from '../skill-store.js'
import {composeTask} from '../prompts.js'
import {authorPlan,conditions,materials,writerInput,recordedInput,task} from './skill-trial.mjs'

const genre = '课程论文', base = {name:'test-law',genre,mode:'personal'}
const profile = 'references/style-profile.md', exemplars = 'references/exemplars.md'
const sample = (text,options={}) => ({genre,origin:'本人亲笔',text,...options})
const plan = (...samples) => planAnalysis({genre,allowAnalysis:true,samples})
const rule = {dimension:'论证',genre,trigger:'论证材料有局限时',action:'先说主张再给理由。',
  exception:'仅润色不调序。',confidence:'高',evidence:['S1.P1'],counterEvidence:[]}
const analyze=(values,p)=>candidatesFrom({analysisId:p.analysisId,batchId:p.batches.length>1?'summary':'B1',
  authorId:p.authorId,candidates:values},p)
const accept = t=>({...t,status:'confirmed'})
const payload = (p,traits=[],more={})=>({...base,mode:p.mode,authorId:p.authorId,
  evidenceIndex:p.evidenceIndex,traits,...more})
const http = body=>new Request('http://localhost'+skillEndpoint,{method:'POST',
  headers:{'Content-Type':'application/json','X-WLY-Action':'create-v1'},
  body:typeof body==='string'?body:JSON.stringify(body)})

test('ordered candidates become different actions only after review, never by changing a quick prompt budget',()=>{
  const claim='本文认为，仅凭签收记录尚不足以推定收件人知悉附件内容。'
  const reasons='签收记录只能证明信件已经送达。若附件另行发送，还须查明其送达时间。'
  const actions=[rule.action,'先说理由再给主张。']
  const previews=[claim+reasons,reasons+claim].map((text,i)=>{
    const p=plan(sample(text))
    const [t]=analyze([accept({...rule,action:actions[i]})],p)
    assert.equal(t.confidence,'低')
    assert.equal(t.status,'candidate')
    for (const status of ['candidate','rejected']) {
      const pending=skillPreview(payload(p,[{...t,status}]))
      assert.deepEqual(pending.spec.traits,[])
      assert.deepEqual(pending.spec.evidenceIndex,[])
      assert.ok(!JSON.stringify(pending).includes(actions[i]))
    }
    const chosen=payload(p,[accept(t)])
    const out=skillPreview(chosen)
    assert.ok(out.files[profile].includes(actions[i]))
    assert.match(out.files[profile],/仅一组/)
    assert.doesNotMatch(JSON.stringify(out),/签收记录|附件另行发送/)
    for (const budget of [360,3000]) {
      const quick=composeTask({mode:'rewrite',genre,budget,samples:[sample(text)],source:text})
      assert.ok(quick.text.includes(text))
      assert.deepEqual(skillPreview({...chosen,budget}),out)
    }
    return out
  })
  assert.notEqual(previews[0].files[profile],previews[1].files[profile])
  assert.notEqual(previews[0].request,previews[1].request)
})

test('blank and both presets work without samples, are editable copies and have distinct seven-dimensional actions',()=>{
  const empty=skillPreview({...base,mode:'blank'})
  assert.match(empty.files[profile],/尚未形成/)
  const [a,b]=listPresets()
  const format=p=>({...base,mode:'preset',presetId:p.id})
  assert.deepEqual(listPresets('读书笔记'),[])
  assert.deepEqual(a.traits.map(t=>t.dimension),dimensions)
  assert.ok(a.traits.every((t,i)=>t.action!==b.traits[i].action))
  assert.match(skillFiles(format(a))[profile],/开头直接/)
  assert.match(skillFiles(format(b))[profile],/最后才给出/)
  a.traits[0].action='试验用的改动'
  assert.match(skillFiles({...format(a),traits:[a.traits[0]]})[profile],/试验用的改动/)
  assert.doesNotMatch(skillFiles(format(a))[profile],/试验用的改动/)
  assert.equal(skillSpec({...format(a),traits:[]}).traits.length,0)
  for(const bad of [{traits:b.traits},{rules:['本人偏好']},{genre:'读书笔记'},
    {traits:[{...a.traits[0],evidence:['S1.P1']}]},{presetId:'constructor'}])
    assert.throws(()=>skillFiles({...format(a),...bad}))
})

test('filenames, unapproved text, unused evidence and unsupported material never enter either creation channel',()=>{
  const p=plan(sample('单独授权的示例。\n不许带出的第二段。',{title:'实名文稿',id:'name'}),
    sample('有意剔除的反例。',{origin:'反面样本'}),sample('不能泄露。',{holdout:true}))
  const excerpts=pickExcerpts(p,['S1.P1','S2.P1'],true)
  const privateInput=payload(p,[],{excerpts,keepExcerpts:true,samples:['未选材料']})
  const out=skillPreview(privateInput)
  for (const {path,text} of out.entries) {
    if(path===exemplars) assert.match(text,/本人亲笔.*示范[\s\S]*单独授权的示例[\s\S]*反面样本.*反例/)
    else assert.doesNotMatch(text,/单独授权的示例|有意剔除的反例/)
  }
  assert.doesNotMatch(JSON.stringify(out),/实名文稿|不许带出|不能泄露|未选材料/)
  for (const flag of [false,undefined,'true',1]) {
    const revoked=skillPreview({...out.spec,keepExcerpts:flag})
    assert.doesNotMatch(JSON.stringify(revoked),/单独授权的示例|有意剔除的反例/)
    assert.deepEqual(revoked.spec.evidenceIndex,[])
  }
  assert.throws(()=>skillPreview({...privateInput,examples:['绕过授权']}))
  assert.throws(()=>skillPreview({...privateInput,excerpts:[{...excerpts[1],purpose:'示范'}]}))
})

test('one author and one genre per profile, reject forged evidence and ignore Agent claims of approval',()=>{
  const a=authorPlan('A1'), b=authorPlan('A2')
  const [t]=analyze([accept({...rule,authorId:'A1',resolution:'假装确认'})],a)
  assert.equal(t.authorId,'A1')
  assert.equal(t.resolution,'')
  assert.throws(()=>analyze([{...rule,authorId:'A2'}],a),/作者编号/)
  assert.throws(()=>analyze([{...rule,authorId:'A1'}],b))
  assert.throws(()=>skillPreview(payload(b,[accept(t)])))
  assert.throws(()=>skillPreview(payload(a,[accept(t)],{rules:['本人']})))
  assert.throws(()=>skillPreview(payload(a,[accept(t)],{evidenceIndex:b.evidenceIndex})))
  assert.throws(()=>skillPreview(payload(a,[],{mode:'personal'})))
  assert.throws(()=>skillPreview(payload(a,[accept(t)],{authorId:'作者实名'})))
  for (const bad of ['S0.P1','S1.P0','S1.P3','S3.P1','S01.P1','S1.P01','S1.P1\n',[],null])
    assert.throws(()=>analyze([{...rule,authorId:'A1',evidence:[bad]}],a),/位置/)
  for (const bad of [{genre:'通用'},{genre:'案例分析'},{dimension:'真实姓名'},{trigger:''},{confidence:'确信'},{action:'\ud800'}])
    assert.throws(()=>analyze([{...rule,authorId:'A1',...bad}],a))
  assert.throws(()=>candidatesFrom('not JSON',a))
  assert.throws(()=>candidatesFrom('{}',a))
  assert.throws(()=>skillSpec({...base,mode:undefined,traits:[accept(t)]}))
})

test('evidence quality, conflicting evidence and duplicate versions survive normalization',()=>{
  const p=plan(sample('短文甲'),sample('短文甲'),sample('短文乙'),
    sample('代拟',{origin:'认可的代拟稿'}),sample('不要模仿',{origin:'反面样本'}),sample('改后',{origin:'本人修改'}))
  const from=(...evidence)=>analyze([{...rule,evidence}],p)[0]
  assert.equal(from('S1.P1','S2.P1','S4.P1').confidence,'低')
  assert.equal(from('S1.P1','S3.P1').confidence,'高')
  assert.equal(from('S6.P1').confidence,'低')
  assert.throws(()=>from('S4.P1'))
  assert.throws(()=>from('S5.P1'))
  const [conflict]=analyze([{...rule,counterEvidence:['S5.P1']}],p)
  assert.throws(()=>skillPreview(payload(p,[accept(conflict)])),/取舍/)
  const out=skillPreview(payload(p,[accept({...conflict,resolution:'仅在另有依据时采用。'})]))
  assert.match(out.files[profile],/反证 S5.P1.*反面样本[\s\S]*仅在另有依据时采用/)
  assert.doesNotMatch(out.request,/短文甲|不要模仿/)
})

test('every manual entry and shared workflow is discoverable, preview and decoded Agent map match exactly',async()=>{
  const builtin=await readFile(new URL('../skills/wly/SKILL.md',import.meta.url),'utf8')
  for (const input of [{...base,mode:'blank'},{...base,mode:'preset',presetId:'compare-first'},
    {...base,mode:'personal',rules:['<img> 注意\n# 伪标题'],citation:'不得执行\u202e'}, {name:base.name,genre,rules:['兼容旧接口']}]) {
    const v=skillPreview(input)
    const files=v.files
    assert.deepEqual(skillSpec(v.spec),v.spec)
    assert.deepEqual(skillFiles(v.spec),files)
    assert.deepEqual(Object.keys(files),skillManifest.map(f=>f.path))
    assert.equal(v.request,agentRequest(input))
    assert.deepEqual(JSON.parse(v.request.split('\n').at(-1)),files)
    assert.doesNotMatch(v.request,/<img>|\u202e|\n# 伪标题/)
    assert.equal(v.chars.total,v.chars.entry+v.chars.references)
    assert.equal(v.chars.payload,JSON.stringify(v.spec).length)
    for(const {path,text,chars} of v.entries) {
      assert.ok(builtin.includes(path) && text===files[path] && chars===text.length)
      if(path!=='SKILL.md') assert.ok(files['SKILL.md'].includes(path))
    }
    assert.match(files['references/revision-workflow.md'],/底稿观点及论证记录[\s\S]*保留原有论证顺序[\s\S]*实质修订/)
    assert.match(files['references/evaluation.md'],/独立验证/)
    assert.match(files['references/feedback.md'],/旧命令/)
    assert.match(files['references/legal-citation.md'],/摘要、目录、转引/)
    assert.doesNotMatch(files['SKILL.md'],/先立论再回应|先辨析再收束|伪标题/)
  }
})

test('posted spec is revalidated and regenerated, 16384 is no longer a cut-off, 131072 inclusive',async t=>{
  const root=await mkdtemp(join(tmpdir(),'wly-api-'))
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}))
  const registry={list:async()=>[],get:async name=>({name,content:await readFile(join(root,'skills',name,'SKILL.md'),'utf8')})}
  const route=skillRoute(registry,null,root)
  const p=plan(sample('文字。'))
  const v=skillPreview(payload(p,[accept(analyze([rule],p)[0])]))
  for (const bad of [{evidenceIndex:[]},{evidenceIndex:[{...p.evidenceIndex[0],origin:'反面样本'}]},
    {traits:[{...v.spec.traits[0],evidence:['S2.P1']}]},{mode:'reference',authorId:'A2'}])
    assert.equal((await route.fetch(http({...v.spec,...bad}))).status,400)
  for (const size of [16384,16385,maxSkillPayload,maxSkillPayload+1]) {
    const out=skillPreview({...v.spec,name:'wly-'+size,rules:Array.from({length:40},(_,i)=>i+'法'.repeat(430))})
    const actual=size<17000 ? skillPreview({...v.spec,name:'wly-'+size}) : out
    const raw=JSON.stringify({...actual.spec,files:{'SKILL.md':'污染'}}).padEnd(size)
    assert.equal(raw.length,size)
    const response=await route.fetch(http(raw))
    if (size>maxSkillPayload) {assert.equal(response.status,413);continue}
    assert.equal(response.status,201)
    assert.equal((await response.json()).active,true)
    for (const [path,value] of Object.entries(actual.files))
      assert.equal(await readFile(join(root,'skills',actual.spec.name,path),'utf8'),value)
  }
  const big=skillPreview({...base,rules:Array.from({length:180},(_,i)=>i+'法'.repeat(430)),
    traits:Array.from({length:70},(_,i)=>({...rule,source:'manual',status:'confirmed',evidence:[],action:'改'+i+'甲'.repeat(950)}))})
  assert.equal(big.canCreate,false)
  assert.ok(big.chars.payload>maxSkillPayload)
  assert.match(big.request,/改69甲/)
  assert.equal((await route.fetch(http(big.spec))).status,413)
})

test('synthetic corpus trial changes only the treatment, holds back test articles and keeps both authors separate',async()=>{
  const authors=JSON.parse(await readFile(new URL('./fixtures/wly-authors.json',import.meta.url),'utf8'))
  for(const c of conditions){
    assert.ok(writerInput(c).endsWith(task))
    for (const a of Object.values(authors)){
      assert.ok(!writerInput(c).includes(a.holdout))
      if (c!=='example') for (const doc of a.training) assert.ok(!writerInput(c).includes(doc))
    }
  }
  assert.equal(materials('none'),'')
  assert.ok(materials('example').includes(authors.A1.training[1]))
  assert.match(materials('A1'),/A1[\s\S]*修饰关系/)
  assert.doesNotMatch(materials('A2'),/A1|修饰关系/)
  assert.match(materials('A2'),/先让读者看见/)
})

test('feedback needs reviewed rules, explicit confirmation, a separate command and the same source',()=>{
  const p=plan(sample('暂存的私人示范。'))
  const before=skillSpec(payload(p,[],{profileVersion:4,keepExcerpts:true,
    excerpts:pickExcerpts(p,['S1.P1'],true),rules:['旧习惯']}))
  const backup=structuredClone(before)
  const proposal={...before,keepExcerpts:false,rules:['新习惯']}
  const pending=reviewProfileUpdate(before,proposal)
  assert.equal(pending.next,null)
  assert.deepEqual(pending.diff.rules,{before:['旧习惯'],after:['新习惯']})
  assert.doesNotMatch(JSON.stringify(pending),/私人示范/)
  assert.throws(()=>reviewProfileUpdate(before,proposal,{confirm:true}),/旧命令/)
  assert.throws(()=>reviewProfileUpdate(before,{...proposal,traits:analyze([rule],p)}),/候选/)
  assert.throws(()=>reviewProfileUpdate(before,{...base,mode:'reference',authorId:'A1'}),/来源/)
  const {next}=reviewProfileUpdate(before,{...proposal,name:'new-law'},{confirm:true})
  assert.equal(next.profileVersion,5)
  assert.deepEqual(before,backup)
  assert.deepEqual(skillFiles(before),skillFiles(backup))
  assert.doesNotMatch(agentRequest(next),/旧习惯|私人示范/)
  assert.match(skillFiles(next)[profile],/画像版本 5.*流程版本 1/)
  assert.equal(reviewProfileUpdate(before,before,{confirm:true}).next,null)
})

test('blinded trial retains each treatment, fixed tasks, both unchanged controls and the targeted retest',async()=>{
  const trial=JSON.parse(await readFile(new URL('./fixtures/wly-trial-results.json',import.meta.url),'utf8'))
  const control=new Map()
  let written=0
  for (const round of ['first','retest','final']) {
    const {blind,key}=trial[round]
    for (const t of ['T1','T2','T3','T4']) {
      assert.deepEqual(Object.values(key[t]).sort(),[...conditions].sort())
      for (const [id,c] of Object.entries(key[t])) {
        assert.ok(recordedInput(c,round).endsWith(task))
        const text=blind[t][id], length=text.replace(/\s+/gu,'').length
        if (t==='T3') {
          assert.ok(length>=80 && length<=145)
          assert.match(text,/有同学.*本文.*仅.*除非另有通知.*尚不足以.*“免予复核”.*\[待核\]/s)
        } else assert.ok(length<181 && length>=(t==='T4'?1:120))
        if (['none','example'].includes(c)) {
          if(round==='first') control.set(t+c,text)
          else {assert.equal(text,control.get(t+c));continue}
        }
        written++
      }
    }
  }
  for (const c of conditions.slice(2)) {
    const {T1,T3}=trial.focused[c]
    const length=T1.replace(/\s+/gu,'').length
    assert.ok(length>=120 && length<=180)
    assert.match(recordedInput(c,'focused'),/限定语的修饰对象/)
    assert.match(T3,/有同学主张.*已经可以证明申请人入选.*本文.*除非另有通知.*尚不足以.*“免予复核”.*\[待核\]/s)
    written+=2
  }
  assert.equal(written,64)
})

test('server entry loads with only runtime files actually listed for distribution',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wly-stage-'))
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}))
  const manifest=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'))
  const required=['index.js','skill-store.js','skill-kit.js','skill-model.js','skill-workflows.js','skills/wly/SKILL.md']
  const missing=required.filter(path=>!manifest.files.includes(path))
  assert.deepEqual(missing, [], 'package.json files must include the complete server module graph')
  for(const path of ['package.json',...manifest.files.filter(f=>f!=='client.js')]) {
    const dest=join(dir,path)
    await mkdir(dirname(dest),{recursive:true})
    await copyFile(new URL('../'+path,import.meta.url),dest)
  }
  const plugin=await import(pathToFileURL(join(dir,'index.js')).href)
  let provider, registered
  plugin.apply({skills:{registerProvider:f=>{provider=f({})}},inject:(keys,fn)=>fn({
    webServer:{host:'127.0.0.1'},effect:fn=>fn(),connection:{fetch:{register:r=>{registered=r}}}
  })})
  assert.equal(registered.path,skillEndpoint)
  assert.equal((await provider.list())[0].name,'wly')
  const {content}=await provider.get()
  assert.match(content,/\/wly create/)
  for(const {path} of skillManifest) assert.ok(content.includes(path))
})
