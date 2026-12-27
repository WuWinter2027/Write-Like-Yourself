import css from './panel.css'
import icon from './icon.png'
import batchCss from './batch.css'
import { BatchImport } from './BatchImport.jsx'
import { summarize } from './digest.js'
import { analyzeStyle, reviewDraft } from './core.js'
import { composeTask, sections } from './prompts.js'
import { readSampleFile, supportedFiles } from './import.js'
import { SkillBuilder } from './SkillBuilder.jsx'
import { createAnalysisClient } from './analysis-client.js'
import { syncArchive } from './skill-draft.js'
import builderCss from './builder.css'
import deliveryCss from './delivery.css'
import sourcesCss from './sources.css'
import versionsCss from './versions.css'
import { origins, genres, maxLength, parse, key, blank, commit, relevant } from './profile.js'

const { useState, useRef, useMemo, useEffect, useSyncExternalStore } = React
const modes = {
  rewrite: '按文风改写', write: '按材料起草', learn: '学习文风',
  review: '审查论证', feedback: '学习我的修改', challenge: '导师追问'
}
const hints = {
  rewrite: '粘贴待改的原文。修改幅度由你决定。',
  write: '写下题目、自己的观点、可用的材料和出处。尚未确定的立场可以留空。',
  learn: '粘贴一段有代表性的亲笔文字，或从右侧勾选已保存的样本。',
  review: '粘贴原文，可在下方另附新稿。只审查，不改写。',
  feedback: '粘贴修改前的句子，再在下方填入你亲手修改的版本。',
  challenge: '粘贴你最想检验的一段论证，每次只追问一个关键前提。'
}
const tabs = ['快速提示词','文风档案','对照审读','创建 Skill','数据管理']
const newTask = () => ({mode:'rewrite',source:'',learning:'',learningNotes:'',notes:'',after:'',level:'文风润色',chosen:[],useRules:true,excerpt:false,learnExcerpt:true,budget:360,learnBudget:900,part:0})
const defaultSample = () => ({origin:origins[0],title:'',text:''})
const sampleDemo = [
  '作者认为，原则上，单凭这份记录尚不足以证明甲已经知情。至于乙是否收到通知，仍有待核实。[待核]',
  '本文认为，这份记录足以证明甲已经知情。乙已经收到通知。'
]
const uid = () => Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('')
function Mark({size=20}) {
  return <img src={icon} alt="" draggable={false} width={size} height={size} style={{borderRadius:'24%',display:'block'}}/>
}
function entry(ctx) {
  let active = null
  const notify = new Set()
  const update = v => {active = v; for (const fn of notify) fn()}
  const subscribe = fn => {notify.add(fn); return () => notify.delete(fn)}
  function Trigger({sessionId,wide}){
    return <button type="button" title="Write Like Yourself · 文风写作台" aria-label="Write Like Yourself" onClick={()=>update({sessionId})}
      style={{display:'inline-flex',alignItems:'center',justifyContent:'center',gap:8,border:0,background:'transparent',color:'inherit',cursor:'pointer',padding:'6px',borderRadius:7,minWidth:28,fontSize:13}}>
      <Mark/>{wide && '文风写作台'}
    </button>
  }
  function insert(sessionId, text, checkDraft=false) {
    try {
      if (!sessionId || active?.sessionId!==sessionId || !text.trim()) return false
      const session = ctx.sessions.scope(sessionId)
      const binding = ctx.sessions.binding(sessionId)
      const convo = session?.get('conversation')
      if (!binding || !convo) return false
      // Check only the W button's bound input, at the user's request.
      // Never collect conversation messages or persist the existing text.
      if(checkDraft){
        let snapshot
        try{snapshot=convo.input.for(session)?.draftSnapshot}catch{}
        if(typeof snapshot?.text!=='string')return 'unknown'
        if(snapshot.text.includes(text))return 'duplicate'
        if(snapshot.text.trim()||snapshot.references?.length)return 'occupied'
      }
      const result = convo.input.requestDraftInitialization(binding,{prompt:text,whenDraftExists:'append'})
      if (result !== 'applied') return false
      try {convo.input.for(session).focus()} catch {}
      return true
    } catch {return false}
  }
  async function sessionHasSkill(sessionId, name){
    if(!sessionId)return undefined
    try{
      const result=await ctx.remote.skills.list({sessionId},AbortSignal.timeout(3000))
      if(result.ok)return result.value.skills.some(s=>s.name.toLowerCase()===name)
    }catch{}
    return undefined
  }
  function Host(){
    const target = useSyncExternalStore(subscribe,()=>active)
    return <Panel target={target} close={()=>update(null)} insert={insert} sessionHasSkill={sessionHasSkill}/>
  }
  const add = (name,id,order,render) => ctx.slots.inject(name,()=>ctx.slots.register(
    {name,id:'wly.'+id,order,label:()=> 'Write Like Yourself'},render))
  add('conversation.input.left','compose',35,p=><Trigger sessionId={p.sessionId??undefined}/>)
  add('sidebar.footer.action','side',40,p=><Trigger sessionId={null} wide={p?.wide===true}/>)
  add('shell.overlay','dialog',65,()=><Host/>)
}
export function createPlugin(){return {inject:['slots','sessions','remote','remote.skills'],apply:entry}}

function Upload({onLoad,onError,backup=false}){
  const ref=useRef(null)
  const [busy,setBusy]=useState(false)
  const change=async e=>{
    const file=e.target.files?.[0]
    e.target.value=''
    if(!file)return
    setBusy(true)
    try {
      if(backup && file.size>8000000)throw Error('备份文件过大。')
      const text=backup ? await file.text() : await readSampleFile(file)
      if(!backup && text.length>maxLength)throw Error('请将正文分成不超过 10 万字符的片段。')
      onLoad(text)
    }catch(err){onError(err.message)}
    finally{setBusy(false)}
  }
  return <>
    <input ref={ref} hidden type="file" onChange={change} accept={backup?'.json':supportedFiles}/>
    <button className="wl-link" disabled={busy} onClick={()=>ref.current.click()}>{busy?'正在读取…':backup?'导入备份':'导入文档'}</button>
  </>
}
function Stats({value}){
  const result=useMemo(()=>analyzeStyle(value),[value])
  const positive=result.markers.filter(m=>m.count)
  if(!value.trim())return null
  return <section className="wl-stats"><strong>样本观察</strong>
    <p>正文 {result.chars} 字 · {result.paragraphs} 段 · {result.sentences} 句 · 句长中位数 {result.medianSentence} 字</p>
    {positive.map(m=><details key={m.label}><summary>{m.label} · {m.count} 句</summary><p>{m.example}</p></details>)}
    <small>已尝试排除引语与参考文献。词句统计仅供观察，不会自动写入偏好。</small>
  </section>
}
function LocalLearning({samples,onAccept,prefs}){
  const [open,setOpen]=useState(false)
  const analysis=useMemo(()=>open?summarize(samples):null,[open,samples])
  const self=samples.filter(s=>s.origin===origins[0])
  return <div className="wl-local">
    <div className="wl-row">
      <strong>亲笔样本 · {self.length} 份</strong>
      <button className="wl-outline" disabled={!self.length} onClick={()=>setOpen(!open)}>{open?'收起归纳':'本地归纳'}</button>
    </div>
    <small>在本机统计当前文体的亲笔样本，不占用对话上下文。</small>
    {analysis&&<>
      <p>{analysis.overview||'暂时没有足够的正文可供统计。'}</p>
      <small>{analysis.suggestions.length?'下列建议由用词线索推测，可能不符合你的习惯。点「编辑」后可修改并确认。':'重复线索不足，建议增加样本，或在写作台选择「学习文风」。'}</small>
      {analysis.suggestions.map(s=><article key={s.text}>
        <small>{s.evidence}</small>
        <div className="wl-row"><span>{s.text}</span>
          {prefs.some(r=>r.text===s.text)?<small>已保存</small>:<button className="wl-link" onClick={()=>onAccept(s.text)}>编辑偏好 →</button>}
        </div>
      </article>)}
    </>}
  </div>
}
function load(){
  try{
    const raw=localStorage.getItem(key)
    return {profile:parse(raw),raw}
  }catch{return {profile:blank(),raw:null,error:'无法读取本地档案。请检查存储权限或备份，暂时仍可使用写作台。'}}
}
function Panel({target,close,insert,sessionHasSkill}){
  const ref=useRef(null)
  const fileRef=useRef(null)
  const [batch,setBatch]=useState(null)
  const [acknowledged,setAcknowledged]=useState(false)
  const [db,setDB]=useState(load)
  const [tab,setTab]=useState(0)
  const [genre,setGenre]=useState(genres[0])
  const [drafts,setDrafts]=useState({})
  const [samples,setSamples]=useState({})
  const [rules,setRules]=useState({})
  const [comparisons,setComparisons]=useState({})
  const [msg,notify]=useState('')
  const [preview,setPreview]=useState('')
  // Keep the in-progress Skill in window memory during a DSH round trip.
  // It never enters the archive, its backup, or a quick prompt.
  const [skillDrafts,setSkillDrafts]=useState(()=>new Map())
  const [analysis]=useState(()=>createAnalysisClient())
  useEffect(()=>analysis.sync(skillDrafts,db.profile),[analysis,skillDrafts,db.profile])
  useEffect(()=>()=>analysis.sync(new Map()),[analysis])
  const [creating,setCreating]=useState(false)
  const skillSession=target?.sessionId
  const skill=skillDrafts.get(skillSession)
  function setSkill(next){
    setSkillDrafts(previous=>{
      const map=new Map(previous)
      const value=typeof next==='function'?next(map.get(skillSession)):next
      if(value)map.set(skillSession,value)
      else map.delete(skillSession)
      return map
    })
  }
  const latest=useRef(db)
  function updateArchive(next){
    const before=latest.current
    latest.current=next
    setDB(next)
    if(before.raw===next.raw)return
    setSkillDrafts(previous=>new Map([...previous].map(([id,draft])=>
      [id,syncArchive(draft,before.profile,next.profile)])))
  }
  const [confirm,ask]=useState(null)
  const [opened,setOpened]=useState('')
  const task=drafts[genre] || newTask()
  const learning=task.mode==='learn'
  const sourceKey=learning?'learning':'source'
  const notesKey=learning?'learningNotes':'notes'
  const limitKey=learning?'learnBudget':'budget'
  const excerptKey=learning?'learnExcerpt':'excerpt'
  const chunks=useMemo(()=>task.source.length>4000 ? sections(task.source) : [],[task.source])
  const canSplit=chunks.length>1 && ['write','rewrite','challenge'].includes(task.mode)
  const pair=comparisons[genre] || {before:'',after:'',result:null}
  const sample=samples[genre] || defaultSample()
  const rule=rules[genre] || {text:'',genre}
  const patch=(set,old,delta)=>set(map=>({...map,[genre]:{...(map[genre]||old),...delta}}))
  const edit=delta=>patch(setDrafts,task,delta)
  const compare=delta=>patch(setComparisons,pair,{result:null,...delta})
  const editSample=delta=>patch(setSamples,sample,delta)
  const editRule=delta=>patch(setRules,rule,delta)
  const profile=db.profile
  const prefs=profile.rules.filter(s=>s.genre===genre||s.genre==='通用')
  const library=profile.samples.filter(s=>s.genre===genre)
  const chosen=relevant(profile,genre,task.chosen,task.useRules)
  const changeTab=i=>{setTab(i);notify('');setPreview('');ask(null);setOpened('')}
  const exit=()=>{
    setBatch(null)
    setDrafts(d=>Object.fromEntries(Object.entries(d).map(([g,v])=>[g,{...v,chosen:[]}])))
    setPreview('');ask(null);notify('');close()
  }
  useEffect(()=>{
    if(!target)return
    const current=load()
    if(db.raw!==current.raw&&skill?.mode==='mine')notify('档案已变更，请核对 Skill 的选材与偏好。')
    if(skill&&skill.genre!==genre)setGenre(skill.genre)
    updateArchive(current)
    ref.current?.showModal()
    const onStorage=e=>{
      if(e.key!==key&&e.key!==null)return
      setPreview('');ask(null);updateArchive(load());setOpened('')
      setDrafts(d=>Object.fromEntries(Object.entries(d).map(([g,v])=>[g,{...v,chosen:[]}])))
      notify('其他窗口的档案已变更，已重新载入。请重新核对本次参考和本人 Skill 选材。')
    }
    window.addEventListener('storage',onStorage)
    return ()=>window.removeEventListener('storage',onStorage)
  },[target])
  useEffect(()=>{if(ref.current)ref.current.scrollTop=0},[tab,genre,preview,confirm,batch])
  useEffect(()=>{
    if(!msg)return
    const timer=setTimeout(()=>notify(''),6000)
    return ()=>clearTimeout(timer)
  },[msg])
  if(!target)return null
  function protect(message,doIt){
    notify('')
    ask({message,doIt})
  }
  function save(next,text='档案已保存。'){
    try{
      const saved=commit(localStorage,db.raw,next)
      updateArchive(saved)
      if(syncArchive(skill,db.profile,saved.profile)!==skill)text+=' 请核对 Skill 草稿中的选材与偏好。'
      notify(text)
      return true
    }
    catch(e){notify(e.name==='QuotaExceededError'?'存储空间不足。请先导出备份，再删除部分样本。':e.message);return false}
  }
  function forgetTransient(){
    setSkillDrafts(new Map());setDrafts({});setSamples({});setRules({});setComparisons({});setOpened('');setPreview('')
  }
  function changeGenre(next){
    const apply=()=>{setGenre(next);setSkill(skill&&!skill.quick?{mode:'start',genre:next,step:'start'}:null);notify('');setOpened('')}
    if(skill&&skill.mode!=='start')protect('切换文体会清除正在编辑的 Skill、临时样本和授权，保留档案和已创建的文件。继续吗？',apply)
    else apply()
  }
  function placeTask(text,onPlaced){
    function finish(ok){
      if(ok!==true){notify('未能写入目标对话，请复制任务后粘贴。');return false}
      onPlaced?.()
      exit()
      return true
    }
    const result=insert(target.sessionId,text,true)
    if(result==='duplicate'){notify('这份任务已在当前输入框中。请关闭面板核对草稿，无需重复放入。');return false}
    if(result==='occupied'||result==='unknown'){
      protect((result==='occupied'?'当前对话已有草稿或引用。':'无法核对当前对话是否有草稿。')+
        '继续会把任务追加到末尾，不会发送。仍要追加吗？',()=>finish(insert(target.sessionId,text)))
      return false
    }
    return finish(result)
  }
  function exportData(){
    const blob=new Blob([JSON.stringify(profile)],{type:'application/json'})
    const url=URL.createObjectURL(blob)
    const a=document.createElement('a')
    a.href=url;a.download='wly-profile-'+new Date().toISOString().slice(0,10)+'.json'
    a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
    notify('已请求下载。请确认文件已保存，备份含明文样本。')
  }
  function prepare(action=task.mode,content,copyNow=false){
    const portion=content==null && canSplit && task.part>0 && task.part<=chunks.length ? task.part : 0
    let source=content??(portion?chunks[portion-1]:task[sourceKey])
    if(content==null&&['review','feedback'].includes(action)&&task.after.trim()){
      source='【原文】\n'+source+'\n【'+(action==='feedback'?'本人改稿':'新稿')+'】\n'+task.after
    }
    if(!source.trim() && !(action==='learn'&&chosen.samples.length) && !(action==='feedback'&&task.notes.trim())){
      notify('先提供正文、题目或用于学习的样本。');return
    }
    const material=content==null ? {...chosen,notes:task[notesKey]} : {rules:[],samples:[],notes:''}
    if(action==='learn'&&content==null&&source.trim()) {
      material.samples=[{title:'本次提供的样本',text:source,origin:task.origin||origins[0]},...chosen.samples]
      source=''
    }
    const prompt=composeTask({...material,source,mode:action,genre,level:task.level,
      part:portion?portion+'/'+chunks.length:'',budget:task[limitKey],excerpts:task[excerptKey]})
    if(copyNow && !prompt.selected && !prompt.omitted.length && prompt.text.length<=8000){
      copy(prompt.text,()=>{setAcknowledged(false);setPreview(prompt)})
      return
    }
    setAcknowledged(false);setPreview(prompt);notify('')
  }
  async function copy(text,onFailure){
    try{await navigator.clipboard.writeText(text);notify('已复制，可粘贴至目标对话。');return true}
    catch{
      onFailure?.()
      requestAnimationFrame(()=>Array.from(ref.current?.querySelectorAll('textarea[readonly]')||[]).find(el=>el.value===text)?.select())
      notify('剪贴板不可用，请选中文本后手动复制。')
      return false
    }
  }
  const replaceText=(current,next,apply)=>current.trim()?protect('导入会替换这个文本框里的内容，继续吗？',()=>apply(next)):apply(next)
  const toggle=id=>edit({chosen:task.chosen.includes(id)?task.chosen.filter(i=>i!==id):[...task.chosen,id]})
  const addBatch=added=>{
    const next={...profile,samples:[...profile.samples,...added]}
    if(save(next,'已添加 '+added.length+' 份样本。可选「本地归纳」查看共同写法。'))setBatch(null)
  }
  function captureFiles(files){
    const list=Array.from(files)
    if(list.length){notify('');setBatch(list)}
  }
  const needsCheck=preview && (preview.omitted.length>0 || preview.missingStats || preview.text.length>8000)
  const blockTransfer=preview && ((!preview.usableLearning) || (needsCheck&&!acknowledged))
  function materials(){
    return <aside className="wl-side">
      <div className="wl-row"><h3>本次参考</h3><button className="wl-link" onClick={()=>changeTab(1)}>管理档案 ↗</button></div>
      <label className="wl-limit">附加内容上限
        <select aria-label="附加内容上限" value={task[limitKey]} onChange={e=>edit({[limitKey]:Number(e.target.value)})}>
          {[360,600,900,1600,3000].map(n=><option value={n} key={n}>{n} 字符</option>)}
        </select>
      </label>
      <small>仅限制提示词中的说明、偏好与样本信息。正文和本次要求另计，不影响 Skill。</small>
      {prefs.length>0&&<label className="wl-check"><input type="checkbox" checked={task.useRules} onChange={e=>edit({useRules:e.target.checked})}/>使用已确认偏好 · {prefs.filter(r=>r.enabled).length}</label>}
      {chosen.rules.length>0&&<ul>{chosen.rules.map((r,i)=><li key={i}>{r}</li>)}</ul>}
      <div className="wl-rule"/>
      <div className="wl-row"><strong>文风样本 · {chosen.samples.length}/{library.length}</strong>
        {!!library.length&&<button className="wl-link" onClick={()=>edit({chosen:chosen.samples.length===library.length?[]:library.map(s=>s.id)})}>{chosen.samples.length===library.length?'取消全选':'全选'}</button>}</div>
      {(learning||!!library.length)&&<label className="wl-check"><input type="checkbox" checked={task[excerptKey]} onChange={e=>edit({[excerptKey]:e.target.checked})}/>允许附少量摘句</label>}
      {(learning||!!library.length)&&<small>{task[excerptKey]?'只取有限片段，发送前请核对预览。':'只用亲笔样本的统计，不带原句、文件名或标题。'}</small>}
      {library.map(s=><label className="wl-check" key={s.id}><input type="checkbox" checked={task.chosen.includes(s.id)} onChange={()=>toggle(s.id)}/><span>{s.title}<small>{s.origin} · {s.text.length} 字符</small></span></label>)}
      {!library.length&&<><p>{learning?'也可直接粘贴一段临时样本。':'无需建档，直接填写内容即可起草、润色或审查。'}</p>
        <button className="wl-outline" onClick={()=>changeTab(1)}>＋ 添加首份样本</button></>}
      <div className="wl-rule"/>
      {!!library.length&&<small>未勾选的档案样本不会参与本次任务。</small>}
      <button className="wl-link" onClick={()=>changeTab(2)}>试试原稿与改稿对照 →</button>
    </aside>
  }
  function writer(){
    const dual=['review','feedback'].includes(task.mode)
    return <>
      <div className="wl-quick-intro">
        <div><h3>快速生成提示词</h3><small>{task.mode==='rewrite'?'临时润色一段？粘贴原文，直接复制任务，无需建档。':'适合临时写作与审阅。可复制任务或放入 DSH 输入框。'}</small></div>
        <button className="wl-link" onClick={()=>changeTab(3)}>长期写论文？{skill?'继续编辑':'创建'} Skill →</button>
      </div>
      <div className="wl-grid"><section>
      <div className="wl-row wl-top">
        <select aria-label="写作任务" value={task.mode} onChange={e=>{edit({mode:e.target.value});notify('')}}>
          {Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
        {task.mode==='rewrite'&&<select aria-label="修改幅度" value={task.level} onChange={e=>edit({level:e.target.value})}>
          {['文风润色','结构优化','实质修订'].map(l=><option key={l}>{l}</option>)}
        </select>}
        {task.mode==='learn'&&<select aria-label="本次样本来源" value={task.origin||origins[0]} onChange={e=>edit({origin:e.target.value})}>
          {origins.map(s=><option key={s}>{s}</option>)}</select>}
      </div>
      {learning&&<small>这里仅使用统计与少量摘句。要按原文顺序逐篇分析，请选「创建 Skill」。</small>}
      {task.mode==='rewrite'&&<small>{({'文风润色':'只改措辞和句式，保留原有立场、理由与结构。','结构优化':'允许调整段落与顺序，保留原有立场和理由。','实质修订':'允许补强论据或调整结论，要求单列改动与依据。'})[task.level]}</small>}
      <div className="wl-row"><strong>{task.mode==='write'?'题目与材料':task.mode==='learn'?'临时样本':'原文'}</strong>
        <Upload onError={notify} onLoad={v=>replaceText(task[sourceKey],v,text=>edit({[sourceKey]:text,part:0}))}/></div>
      <textarea aria-label="写作内容" className={dual?'':'wl-long'} value={task[sourceKey]} placeholder={hints[task.mode]} onChange={e=>edit({[sourceKey]:e.target.value,part:0})}/>
      <div className="wl-row"><small>Word、PDF、TXT、MD、RTF</small><small>{task[sourceKey].length.toLocaleString()} 字符</small></div>
      {canSplit&&<div className="wl-row"><strong>长文分段</strong>
        <select aria-label="长文分段" value={task.part} onChange={e=>edit({part:Number(e.target.value)})}>
          <option value={0}>保留全文</option>
          {chunks.map((p,i)=><option key={i} value={i+1}>第 {i+1}/{chunks.length} 段 · {p.length} 字符</option>)}
        </select>
        <small>每次只放入所选范围。原文保留在上方。</small></div>}
      {dual&&<textarea aria-label="改稿" value={task.after} placeholder={task.mode==='feedback'?'我的改稿，也可只在下方说明我想改哪里。':'新稿（选填）'} onChange={e=>edit({after:e.target.value})}/>}
      <label>本次要求 <span>选填</span><textarea className="wl-short" aria-label="本次要求" placeholder={learning?'例如，重点看我如何引入争点、评价别人的主张。':'例如，保留我的反例，分别说明学者的主张和我的评价。'} value={task[notesKey]} onChange={e=>edit({[notesKey]:e.target.value})}/></label>
      <div className="wl-row"><button className="wl-link" onClick={()=>protect('清空当前文体的写作内容、附注和本次勾选？保留文风档案。',()=>edit({...newTask(),origin:origins[0]}))}>清空本次内容</button>
        <div className="wl-quick-actions">
          {!learning&&!chosen.samples.length&&<button className="wl-outline" onClick={()=>prepare(task.mode,undefined,true)}>直接复制</button>}
          <button className="wl-primary" onClick={()=>prepare()}>预览任务 →</button>
        </div></div>
    </section>{materials()}</div></>
  }
  function addSample(){
    if(!sample.text.trim())return notify('请先粘贴样本文字或导入文件。')
    if(sample.text.length>maxLength)return notify('请先分段，每份样本限 10 万字符。')
    if(library.some(s=>s.text.trim()===sample.text.trim()))return notify('这段样本已经在当前文体的档案里。')
    const item={...sample,id:uid(),genre,title:sample.title.trim()||genre+'样本 '+(library.length+1)}
    if(save({...profile,samples:[...profile.samples,item]},'已保存。回到写作台勾选后才能带入对话。'))editSample(defaultSample())
  }
  function addRule(){
    if(!rule.text.trim())return notify('请先写下你确认的偏好。')
    const item={...rule,id:rule.id||uid(),text:rule.text.trim(),enabled:true}
    if(profile.rules.some(r=>r.id!==item.id&&r.genre===item.genre&&r.text===item.text))return notify('相同的偏好已存在。')
    const next=[...profile.rules.filter(r=>r.id!==item.id),item]
    if(save({...profile,rules:next},'已确认并启用这条偏好。'))editRule({id:null,text:'',genre})
  }
  function archive(){
    return <div className="wl-grid wl-half"><section>
      <div className="wl-row wl-top"><h3>样本库 · {library.length}</h3>
        <input hidden ref={fileRef} type="file" multiple aria-label="批量选择样本" accept={supportedFiles} onChange={e=>{captureFiles(e.target.files);e.target.value=''}}/>
        <button className="wl-primary" onClick={()=>fileRef.current.click()}>批量导入</button>
      </div>
      <div className="wl-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();captureFiles(e.dataTransfer.files)}}>
        拖入多份文档或点击「批量导入」
        <small>支持 DOC、DOCX、文字版 PDF、TXT、MD 和 RTF。扫描件请先识别文字。</small>
      </div>
      <div className="wl-row"><input type="text" aria-label="样本标题" maxLength={100} placeholder="样本简称（选填）" value={sample.title} onChange={e=>editSample({title:e.target.value})}/>
        <select aria-label="样本来源" value={sample.origin} onChange={e=>editSample({origin:e.target.value})}>{origins.map(o=><option key={o}>{o}</option>)}</select></div>
      <textarea aria-label="样本内容" placeholder="选一段能看出论证过程的文字。请先去掉当事人、学号等个人信息。" value={sample.text} onChange={e=>editSample({text:e.target.value})}/>
      <div className="wl-row"><small>仅保存到当前客户端的本地存储</small><button className="wl-primary" onClick={addSample}>保存样本</button></div>
      {sample.text&&<Stats value={sample.text}/>}
      {!!library.length&&<LocalLearning key={genre} samples={library} prefs={prefs} onAccept={text=>{
        const start=()=>{editRule({text,genre,id:null});notify('候选偏好已填入编辑框，确认后才保存。')
          requestAnimationFrame(()=>ref.current?.querySelector('[aria-label="文风偏好"]')?.focus())}
        if(rule.text.trim())protect('用这条建议替换正在编辑的偏好？不会修改已保存的偏好。',start)
        else start()
      }}/>}
      {!!library.length&&<button className="wl-link" onClick={()=>{edit({chosen:library.map(s=>s.id),mode:'learn'});changeTab(0)}}>用全部 {library.length} 份样本学习 →</button>}
      {library.map(s=><article key={s.id}>
        <div className="wl-row"><strong>{s.title}</strong><button className="wl-link" onClick={()=>setOpened(opened===s.id?'':s.id)}>{opened===s.id?'收起':'查看'}</button></div>
        <small>{s.origin} · {s.text.length} 字符</small>
        {opened===s.id&&<><pre>{s.text}</pre><Stats value={s.text}/></>}
        <div className="wl-row"><button className="wl-link" onClick={()=>{edit({chosen:[s.id],mode:'learn'});changeTab(0)}}>用这份样本学习 →</button>
          <button className="wl-delete" onClick={()=>protect('从档案删除这份样本？已确认的偏好和 DSH 对话会保留。',()=>{if(save({...profile,samples:profile.samples.filter(x=>x.id!==s.id)}))edit({chosen:task.chosen.filter(x=>x!==s.id)})})}>删除</button></div>
      </article>)}
    </section><section className="wl-side">
      <h3>已确认的偏好 · {prefs.length}</h3>
      <p>把你认可的写法逐条记下。也可以从 DSH 的学习结果中挑一句，修改后再确认。</p>
      <textarea aria-label="文风偏好" maxLength={500} value={rule.text} onChange={e=>editRule({text:e.target.value})} placeholder="例如，先准确复述对方的主张，再指出我不同意的是哪一步推论。"/>
      <div className="wl-row"><select aria-label="偏好范围" value={rule.genre} onChange={e=>editRule({genre:e.target.value})}><option>{genre}</option><option>通用</option></select>
        {rule.id&&<button className="wl-link" onClick={()=>editRule({id:null,text:'',genre})}>取消</button>}
        <button className="wl-primary" onClick={addRule}>{rule.id?'保存修改':'确认偏好'}</button></div>
      {prefs.map(r=><article key={r.id}><label className="wl-check"><input type="checkbox" checked={r.enabled} onChange={()=>save({...profile,rules:profile.rules.map(x=>x.id===r.id?{...x,enabled:!r.enabled}:x)})}/>{r.text}</label>
        <div className="wl-row"><small>{r.genre} · {r.enabled?'已启用':'已暂停'}</small><button className="wl-link" onClick={()=>editRule(r)}>编辑</button><button className="wl-delete" onClick={()=>protect('删除这条偏好？',()=>{if(save({...profile,rules:profile.rules.filter(x=>x.id!==r.id)})&&rule.id===r.id)editRule({id:null,text:'',genre})})}>删除</button></div>
      </article>)}
    </section></div>
  }
function comparison(){
    const dual=pair.before.trim()&&pair.after.trim()
    const content=dual?'【原稿】\n'+pair.before+'\n【新稿】\n'+pair.after:pair.after||pair.before
    return <section>
      <div className="wl-row wl-top"><h3>核对改写有没有改变原意</h3>
        <button className="wl-link" onClick={()=>{
          const demo=()=>compare({before:sampleDemo[0],after:sampleDemo[1],result:reviewDraft(...sampleDemo)})
          if(pair.before||pair.after)protect('用虚构示例替换两栏内容？',demo);else demo()
        }}>载入示例 ↗</button></div>
      <div className="wl-grid wl-half">{['before','after'].map((key,i)=><section key={key}>
        <div className="wl-row"><strong>{i?'新稿':'原稿'}</strong>
          <Upload onLoad={v=>replaceText(pair[key],v,text=>compare({[key]:text}))} onError={notify}/></div>
        <textarea aria-label={i?'审读新稿':'审读原稿'} value={pair[key]} onChange={e=>compare({[key]:e.target.value})}
          placeholder={i?'粘贴修改后的文字，单稿审读也可以只填这一栏。':'粘贴原稿。'}/>
      </section>)}</div>
      <div className="wl-row">
        <button className="wl-link" disabled={!content.trim()} onClick={()=>prepare('review',content)}>让 DSH 深入审查 →</button>
        <button className="wl-link" disabled={!dual} onClick={()=>prepare('feedback','【原稿】\n'+pair.before+'\n【本人改稿】\n'+pair.after)}>这是我改的，提取偏好 →</button>
        <button className="wl-primary" disabled={!content.trim()} onClick={()=>{notify('');compare({result:dual?reviewDraft(pair.before,pair.after):reviewDraft('',content)})}}>本地检查</button>
      </div>
      <small>本地规则仅提示可能的变化。单稿仅检查明确标注的学说检验结果是否前后一致。深入审查和提取偏好只附上这里的文稿。</small>
      {pair.result&&<div className="wl-results">
        <h3>{pair.result.length?'有 '+pair.result.length+' 处值得复核':'暂未发现规则命中的差异，仍需核对原文。'}</h3>
        {pair.result.map((v,i)=><article key={i}><b className={v.level==='warn'?'wl-warn':''}>{v.kind}</b>　{v.detail}
          {(v.before||v.after)&&<div className="wl-grid wl-half"><p>{v.before||'—'}</p><p>{v.after||'—'}</p></div>}</article>)}
      </div>}
    </section>
  }
  function dataPage(){
    return <section className="wl-data">
      <h3>当前设备上的档案</h3>
      <p>{profile.samples.length} 份样本　·　{profile.rules.length} 条偏好　·　包含全部文体</p>
      <p>档案以明文保存在当前客户端的本地存储中。同一浏览器来源或共用设备的其他使用者也可能访问。切换客户端、端口或清除存储可能导致档案不可见。请提前导出备份。</p>
      <p>退出面板会保留本次窗口里的临时草稿，刷新后可能丢失。多人或多会话共用时，请及时清空。备份只含已保存的样本和偏好。</p>
      <p>导入样本不会调用模型。点击「一键生成」或「发送单篇并带回候选」后，纳入分析的正文会交给页面列出的 DSH 模型，可能收费。停止分析或删除档案无法撤回已发送的内容。</p>
      <p>写入 DSH 输入框后，草稿及其后续处理由 DSH 管理。即使删除档案，既有对话、草稿、剪贴板和外部备份也会保留。</p>
      <div className="wl-row"><button className="wl-primary" disabled={!!db.error} onClick={exportData}>导出 JSON</button>
        <Upload backup onError={notify} onLoad={v=>{
          const other=parse(v.replace(/^\uFEFF/,''))
          protect('用备份中的 '+other.samples.length+' 份样本和 '+other.rules.length+' 条偏好替换所有文体的档案，并清空面板草稿？请先导出当前档案。',()=>{
            if(save(other,'档案已恢复。'))forgetTransient()
          })
        }}/>
        <button className="wl-link" onClick={()=>{updateArchive(load());notify('已重新读取。')}}>重新载入</button>
      </div>
      <div className="wl-rule"/>
      <div className="wl-row">
        <button className="wl-outline" onClick={()=>protect('清除所有文体的面板草稿和样本勾选？保留已保存的档案。',()=>{forgetTransient();notify('面板草稿已清空。')})}>清空临时草稿</button>
        <button className="wl-delete" onClick={()=>protect('永久清空全部本地样本、偏好和面板草稿？此操作无法撤销。',()=>{
          if(save(blank(),'本地档案和面板草稿已清空。'))forgetTransient()
        })}>删除全部档案</button>
      </div>
    </section>
  }
  return <dialog ref={ref} className="wl-dialog" aria-label="文风写作台" onCancel={e=>{e.preventDefault();if(creating)return;if(confirm)ask(null);else if(preview)setPreview('');else exit()}}>
    <style>{[css,batchCss,builderCss,deliveryCss,sourcesCss,versionsCss].join('\n')}</style>
    <header><div className="wl-brand"><Mark size={44}/><div>Write Like Yourself<small>法学写作 · 个人文风　{typeof __WLY_VERSION__ === 'string' ? __WLY_VERSION__ : '开发版'}</small></div></div>
      {!batch&&!preview&&!confirm&&tab!==4&&<select aria-label="选择文体" disabled={creating} value={genre} onChange={e=>changeGenre(e.target.value)}>{genres.map(g=><option key={g}>{g}</option>)}</select>}
      <button aria-label="关闭写作台" disabled={creating} className="wl-close" onClick={exit}>×</button>
    </header>
    {!batch&&!preview&&!confirm&&<nav aria-label="写作工具">{[0,3,1,2,4].map(i=><button key={i} disabled={creating} aria-pressed={tab===i} onClick={()=>changeTab(i)}>{tabs[i]}</button>)}</nav>}
    <main>
      {db.error&&<p role="alert" className="wl-warn">{db.error}</p>}
      {batch?<BatchImport files={batch} profile={profile} genre={genre} initialOrigin={sample.origin} onCancel={()=>{setBatch(null);notify('')}} onSave={addBatch}/>:confirm?<div className="wl-ask"><h3>请确认</h3><p>{confirm.message}</p>
        <div className="wl-row"><button className="wl-outline" onClick={()=>ask(null)}>取消</button><button className="wl-primary" onClick={()=>{ask(null);confirm.doIt()}}>确认继续</button></div>
      </div>:preview?<section>
        <div className="wl-row wl-top"><h3>核对将带入对话的内容</h3><button className="wl-link" onClick={()=>{setPreview('');notify('')}}>← 返回编辑</button></div>
        <div className="wl-meter"><strong>本次共 {preview.text.length.toLocaleString()} 字符</strong>
          <small>正文与要求（含格式） {preview.materials.toLocaleString()}　·　附加内容 {preview.overhead} / {preview.limit}　·　按字符计，非模型词元</small>
          {!!preview.selected&&<small>本地分析 {preview.selected} 份样本（{preview.sampleChars.toLocaleString()} 字符）　·　{preview.statsIncluded?'含亲笔统计':'不含亲笔统计'}　·　{preview.excerptCount?'附 '+preview.quoted+' 份中的 '+preview.excerptCount+' 个摘句':'未附原句'}</small>}
        </div>
        {!!preview.truncated&&<p className="wl-warn">超长样本仅分析前 10 万字符。</p>}
        {preview.missingStats&&<p className="wl-warn">附加空间不足，亲笔统计未带入。可提高上限后重新预览。</p>}
        {!preview.usableLearning&&<p className="wl-warn">没有可用的样本信息。请增加亲笔样本、允许摘句或扩大附加内容上限。</p>}
        {!!preview.omitted.length&&<details className="wl-warn"><summary>超过上限，未带入 {preview.omitted.length} 条偏好。点击查看</summary>
          <ul>{preview.omitted.map((line,i)=><li key={i}>{line}</li>)}</ul></details>}
        {preview.text.length>8000&&<p className="wl-warn">正文与要求较长。建议按段处理，或先缩短本次材料。</p>}
        {needsCheck&&<label className="wl-check"><input type="checkbox" checked={acknowledged} onChange={e=>setAcknowledged(e.target.checked)}/>我已核对上述提示，按下方内容继续</label>}
        <textarea aria-label="任务预览" className="wl-preview" readOnly value={preview.text}/>
        <small>{target.sessionId?'仅追加到打开写作台的对话输入框，发送前请检查现有草稿。':'从侧栏打开时，请复制任务并粘贴到目标对话。也可从输入栏的绿色 W 图标直接带入。'}</small>
        <div className="wl-row"><button className="wl-outline" disabled={blockTransfer} onClick={()=>copy(preview.text)}>复制任务</button>
          {target.sessionId&&<button className="wl-primary" disabled={blockTransfer} onClick={()=>placeTask(preview.text)}>放入输入框，不发送</button>}
        </div>
      </section>:tab===3?<SkillBuilder hasCommand={name=>sessionHasSkill(target.sessionId,name)} key={JSON.stringify([skillSession,skill?.genre||genre])} genre={skill?.genre||genre} profile={profile} notify={notify}
        draft={skill} setDraft={setSkill} sessionId={skillSession} analysis={analysis}
        onBusy={setCreating} protect={protect} goQuick={()=>changeTab(0)} changeGenre={changeGenre}
        sendToDraft={target.sessionId?placeTask:null}
        copy={copy}/>: [writer,archive,comparison,null,dataPage][tab]()}
    </main>
    {!!msg&&<div role="status" className="wl-msg">{msg}<button aria-label="关闭提示" onClick={()=>notify('')}>×</button></div>}
  </dialog>
}
