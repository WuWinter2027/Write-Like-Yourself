import { skillEndpoint, maxSkillPayload } from './skill-kit.js'
import { skillZip } from './skill-zip.js'

const {useState,useRef,useEffect}=React
const chars=n=>n.toLocaleString('zh-CN')+' 字符'

// The manifest supplies the list, order and labels. These descriptions are optional.
const roles={
  'SKILL.md':'规定调用范围和工作步骤，引导按需读取配套文件。',
  'references/style-profile.md':'核对将保留的写法、依据和适用范围。',
  'references/writing-workflow.md':'从题目、立场和材料出发，选择论证方法和篇章顺序。',
  'references/revision-workflow.md':'根据授权调整表达或结构，逐项核对原稿主张和理由。',
  'references/exemplars.md':'核对会随 Skill 保存的原句及其用途。',
  'references/legal-citation.md':'说明引注格式、来源核对方法及如何标明待核内容。',
  'references/review.md':'核对文风、原意、全文逻辑、材料来源和表达。',
  'references/evaluation.md':'说明如何比较不同写法、验证原意并记录实测结果。',
  'references/feedback.md':'区分临时修改和长期偏好，说明怎样保留和恢复旧版。'
}

export function SkillDelivery({preview,hasCommand,sendToDraft,copy,notify,onBack,onTrial,onBusy,saved,onSaved,onVersion,onReset,previous}){
  const {spec,files,entries,request,summary,chars:counts,canCreate}=preview
  const [path,select]=useState('references/style-profile.md')
  const [agent,setAgent]=useState(false)
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const root=useRef(null)
  const body=JSON.stringify(spec)
  const over=body.length>maxSkillPayload
  const hasAuto=spec.traits?.some(row=>row.status==='auto')
  const current=entries.find(item=>item.path===path)||entries[0]
  useEffect(()=>{
    const dialog=root.current?.closest('dialog')
    if(dialog)dialog.scrollTop=0
  },[agent,saved])

  function zip(){
    setError('')
    try{
      const bytes=skillZip(spec.name,files)
      const link=document.createElement('a')
      link.href=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}))
      link.download=spec.name+'.zip'
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
      link.click()
      notify('已请求下载 '+link.download+'，请核对下载结果。ZIP 不会自动安装。')
    }catch(e){setError('无法导出 ZIP。'+e.message)}
  }

  async function create(){
    if(busy||saved||over||!canCreate||hasAuto)return
    setBusy('正在检查命令…');onBusy(true);setError('')
    try{
      if(await hasCommand(spec.name)){
        setError('此命令或目录已经存在。请返回配置更换命令名，原文件未改动。')
        return
      }
      if(!root.current)return
      setBusy('正在写入…')
      const response=await fetch(skillEndpoint,{
        method:'POST',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(30000),
        headers:{'Content-Type':'application/json','X-WLY-Action':'create-v1'},body
      })
      const result=await response.json().catch(()=>null)
      if(!response.ok){
        const reason=typeof result?.error==='string'?result.error:''
        setError(reason||'本机创建接口不可用。可导出 ZIP 或交给 Agent 创建。')
        return
      }
      if(result?.name!==spec.name)throw Error()
      setBusy('正在核对命令…')
      const visible=await hasCommand(spec.name)
      if(root.current)onSaved({active:(visible??result.active)===true})
    }catch{
      setError('未能确认创建结果。请先检查 DSH 的技能列表和目录，避免重复创建。')
    }finally{setBusy('');onBusy(false)}
  }

  const back=<button className="wl-link" disabled={!!busy} onClick={onBack}>← 返回配置</button>
  const trial=<button className={saved?'wl-primary':'wl-link'} disabled={!!busy} onClick={onTrial}>试写与调整 →</button>
  const download=<button className="wl-outline" disabled={!!busy} onClick={zip}>导出技能 ZIP</button>
  const warning=error&&<p className="wl-warn" role="alert">{error}</p>

  if(!files['SKILL.md'] || entries.length!==Object.keys(files).length ||
    entries.some(item=>item.text!==files[item.path]) || counts.payload!==body.length)return <section className="wl-ask" ref={root}>
    <p role="alert" className="wl-warn">文件清单与预览不一致，请返回配置重新生成。</p>{back}
  </section>
  if(saved)return <section className="wl-delivery wl-data" ref={root}>
    <div className="wl-local" role="status">
      <h3>已创建 /{spec.name}</h3>
      <div>本机 DSH 用户目录 · skills/{spec.name}/ · {entries.length} 个文件</div>
      <small>{saved.active?'已在 DSH 技能列表中验证。':'文件已写入，尚未确认命令可见。'}</small>
    </div>
    <p>在新对话输入 <strong>/{spec.name}</strong>，选择命令并附上写作任务。如果找不到命令，请保存草稿后刷新或重启 DSH。</p>
    {previous&&<p>要恢复上一版的写法，在安装过旧版的 DSH 中改用 <strong>/{previous.name}</strong>。两个命令互不覆盖。</p>}
    <p>可在本窗口用这份预览继续修改。刷新后不会从本机读取已安装的 Skill，请先导出备份。</p>
    {warning}
    <div className="wl-row"><button className="wl-link" onClick={onReset}>另建 Skill</button>
      <button className="wl-outline" onClick={onVersion}>基于此版修改</button>{download}{trial}</div>
  </section>
  return <section className="wl-delivery" ref={root} aria-busy={!!busy}>
    <div className="wl-row wl-top">
      <h3>{agent?'交给 Agent 创建':'最终保存在 Skill 的内容'} · /{spec.name}</h3>
      {back}
    </div>
    <div className="wl-file-totals">
      <span>主入口 <b>{chars(counts.entry)}</b></span>
      <span>配套文件 {entries.length-1} 个 · <b>{chars(counts.references)}</b></span>
      <span>整个 Skill {entries.length} 个文件 · <b>{chars(counts.total)}</b></span>
    </div>
    {summary}
    <div className="wl-file-view">
      <div className="wl-file-list" role="group" aria-label="Skill 文件清单">
        {entries.map(file=><button key={file.path} title={file.path} aria-label={file.label}
          aria-pressed={!agent&&file.path===current.path} onClick={()=>{select(file.path);setAgent(false)}}>
          <span>{file.label}</span>
          <small>{chars(file.chars)}</small>
        </button>)}
      </div>
      <div>
        <div aria-live="polite" className="wl-file-info">
          <div className="wl-row wl-top">
            <strong>{agent?'Agent 创建任务 · 单独计数':current.path}</strong>
            <small>{chars(agent?counts.request:current.chars)}</small>
          </div>
          <small>{agent?'发送后，Agent 会看到下方任务中的全部内容。':roles[current.path]||current.label}</small>
        </div>
        <textarea key={agent?'agent':current.path} className="wl-preview" aria-label="技能预览" readOnly value={agent?request:current.text}/>
      </div>
    </div>
    {warning}
    {agent?<><small>这里只生成创建请求。请自行发送，完成后核对 Agent 实际写入的文件、目录和命令。</small>
      {counts.request>8000&&<small className="wl-warn">创建任务较长，请先检查对话剩余容量。也可返回文件预览，导出 ZIP。</small>}
      <div className="wl-row">
        <button className="wl-link" onClick={()=>setAgent(false)}>← 返回文件预览</button>
        <button className="wl-outline" onClick={()=>copy(request)}>复制创建任务</button>
        {sendToDraft?<button className="wl-primary" onClick={()=>sendToDraft(request)}>放入输入框，不发送</button>
          :<small>从侧栏打开时，请手动复制到目标对话。</small>}
      </div>
    </>:<>
      {over&&<p role="alert" className="wl-warn">本机创建请求共 {chars(counts.payload)}，上限为 {chars(maxSkillPayload)}。可返回精简规则或摘句，也可导出 ZIP。</p>}
      {hasAuto&&<p className="wl-warn">另存到本机前，请返回配置逐条确认或停用自动采用项。也可保留标记导出 ZIP。</p>}
      <small>本机创建会将预览文件明文写入 DSH 用户目录 skills/{spec.name}/，跨工作区可用，同名不覆盖。</small>
      <div className="wl-deliver-options">
        <small>ZIP 仅下载文件。交给 Agent 会生成一条待发送的创建请求。</small>
        <details><summary>已用这份预览交付，想继续修改？</summary>
          <small>以当前预览为依据，保留原命令并另存新版。请先确认实际交付内容与预览一致。</small>
          <button className="wl-link" disabled={!!busy} onClick={onVersion}>基于此版修改</button>
        </details>
      </div>
      <div className="wl-row">
        {trial}
        <button className="wl-link" disabled={!!busy} onClick={()=>{setAgent(true);setError('')}}>查看 Agent 创建任务 →</button>
        {download}
        <button className="wl-primary" disabled={!!busy||over||!canCreate||hasAuto} onClick={create}>{busy||'确认在本机创建'}</button>
      </div>
    </>}
  </section>
}
