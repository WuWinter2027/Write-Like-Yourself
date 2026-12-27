import {dimensions,listPresets} from './skill-kit.js'
import {suggestCommand} from './command-name.js'
import {active,isSampleMode,presetRows} from './skill-draft.js'
import {CandidateImport} from './SkillAnalysis.jsx'
import {VersionNotice} from './SkillVersions.jsx'
import {startsPersonal} from './skill-versions.js'
import {batchName} from './analysis-inbox.js'

const {useState,useRef,useEffect}=React
const kinds={archive:'档案偏好',manual:'手动填写',model:'模型推测',preset:'预设规则'}
const states={candidate:'待确认',confirmed:'已确认',auto:'自动采用，未经本人逐条确认',rejected:'已拒绝'}
const count=rows=>rows.filter(active).length
const names={论证:'思维与论证',篇章:'篇章结构',段落:'段落组织',句法:'句法节奏',词汇:'词汇表达',语气:'语气',引注:'引注格式'}

function Position({scope,at}){
  // Keep the original in the local evidence viewer. Nothing displayed here
  // is automatically included in a rule, an excerpt, or a creation request.
  const [sample,paragraph]=at.split('.P')
  const s=scope.samples[Number(sample.slice(1))-1]
  const [open,setOpen]=useState(false)
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{at} · {s.title} · {s.origin}</summary>
    {open&&<pre tabIndex={0}>{s.text.split(/[\r\n\u2028\u2029]+/u).filter(line=>line.trim())[Number(paragraph)-1]}</pre>}
  </details>
}

function Evidence({row,scope}){
  const direct=new Set(row.evidence?.map(at=>scope.plan.evidenceIndex.find(d=>d.id===at.split('.')[0]))
    .filter(d=>['本人亲笔','参考文章'].includes(d.origin)).map(d=>d.group))
  return <details className="wl-evidence">
    <summary>查看依据与适用范围</summary>
    {row.kind==='archive'&&<small>来自「文风档案」中的已确认偏好。修改只影响本次副本。</small>}
    {row.kind==='preset'&&<small>来自人工示范预设，不代表任何作者的真实习惯。</small>}
    {row.kind==='model'&&<small>来自本轮{batchName(row.fromBatch)}结果。可信度反映样本支持程度，采纳只表示你选择使用这条写法。</small>}
    {row.kind==='manual'&&<small>由你手动填写。{!row.evidence.length&&'未引用样本。'}</small>}
    {row.trigger&&<p><b>何时使用　</b>{row.trigger}</p>}
    {row.exception&&<p><b>何时跳过　</b>{row.exception}</p>}
    {!!row.evidence?.length&&<>
      <strong>样本依据 · 可信度{row.confidence}</strong>
      <small>{direct.size>1?'直接依据来自 '+direct.size+' 组，仍须排除共同模板的影响。':
        direct.size?'直接依据仅一组，尚不能推定为稳定习惯。':'仅按可辨认的本人修改判断。'}</small>
      {row.evidence.map(at=><Position key={at} scope={scope} at={at}/>)}
    </>}
    {!!row.counterEvidence?.length&&<>
      <strong>相反证据</strong>
      {row.counterEvidence.map(at=><Position key={at} scope={scope} at={at}/>)}
      <p>取舍说明　{row.resolution||'待处理'}</p>
    </>}
  </details>
}

function PositionSelect({scope,at,onChange}){
  const docs=scope.plan.evidenceIndex
  const [id,num]=at.split('.P')
  const doc=docs.find(item=>item.id===id)||docs[0]
  const page=Number(num)
  const valid=Number.isInteger(page)&&page>=1&&page<=doc.paragraphs
  return <>
    <div className="wl-actions">
      <select value={id} aria-label="选择原文" onChange={e=>onChange(e.target.value+'.P1')}>
        {docs.map(s=><option key={s.id} value={s.id}>{s.id} · {s.origin}</option>)}
      </select>
      <input aria-label="段号" type="number" min={1} max={doc.paragraphs} value={num}
        onChange={e=>onChange(id+'.P'+e.target.value)}/>
      <small>共 {doc.paragraphs} 段</small>
    </div>
    {valid?<Position key={at} at={at} scope={scope}/>:<small className="wl-warn">请填写范围内的段号。</small>}
  </>
}

function Excerpts({draft,scope,patch}){
  const {positions,keepExcerpts}=draft
  const [at,select]=useState(scope.plan.evidenceIndex[0].id+'.P1')
  const [id,num]=at.split('.P')
  const valid=/^[1-9]\d*$/.test(num)&&Number(num)<=scope.plan.evidenceIndex.find(s=>s.id===id)?.paragraphs
  return <>
    <label className="wl-check"><input type="checkbox" checked={keepExcerpts}
      onChange={e=>patch({keepExcerpts:e.target.checked,positions:[]})}/>允许将指定原文存入 Skill</label>
    {keepExcerpts?<div className="wl-keep">
      <small>按整段保留到文件和创建请求。请只选择有权保存的段落。</small>
      <PositionSelect scope={scope} at={at} onChange={select}/>
      <button className="wl-outline" disabled={!valid||positions.includes(at)||positions.length>=32}
        onClick={()=>patch({positions:[...positions,at]})}>加入此段</button>
      <small>已选 {positions.length}/32 段 · 合计最多 120,000 字符</small>
      {positions.map(pos=><div className="wl-row" key={pos}>
        <Position scope={scope} at={pos}/><button className="wl-delete" onClick={()=>patch({positions:positions.filter(v=>v!==pos)})}>移除该段</button>
      </div>)}
    </div>:<small>默认不附原句。撤销授权只影响今后的预览，已发送的消息与已有文件仍会保留。</small>}
  </>
}

function RuleForm({row,scope,onSave,cancel,onEdit}){
  const edit=row
  const change=delta=>onEdit({...edit,...delta})
  const start=useRef(null)
  useEffect(()=>{start.current?.scrollIntoView({block:'nearest'})},[])
  const archive=edit.kind==='archive'
  const conflict=!!edit.counterEvidence?.length
  const incomplete=!edit.action.trim()||(!archive&&(!edit.trigger.trim()||!edit.exception.trim()))
  const invalid=conflict&&edit.status!=='rejected'&&!edit.resolution.trim()
  const manualRef=edit.kind==='manual'&&edit.source==='reference'
  const at=manualRef&&edit.evidence[0]
  const badPosition=manualRef&&(!/^S\d+\.P[1-9]\d*$/.test(at)||
    Number(at.split('.P')[1])>scope.plan.evidenceIndex.find(s=>s.id===at.split('.P')[0])?.paragraphs)
  return <div className="wl-rule-edit" ref={start}>
    {!archive&&<>
      <div className="wl-row wl-top">
        <strong>{kinds[edit.kind]} · {edit.genre}</strong>
        <select aria-label="规则维度" value={edit.dimension} onChange={e=>change({dimension:e.target.value})}>
          {dimensions.map(d=><option key={d} value={d}>{names[d]}</option>)}
        </select>
      </div>
      <label>何时使用<input type="text" maxLength={500} value={edit.trigger}
        onChange={e=>change({trigger:e.target.value})}/></label>
    </>}
    <label>写作动作<textarea className="wl-short" aria-label="写作动作" value={edit.action} maxLength={archive?500:1000}
      placeholder="例如，先转述对方的理由，再指出其中缺少的前提。" onChange={e=>change({action:e.target.value})}/></label>
    {!archive&&<label>何时跳过<input type="text" maxLength={500} value={edit.exception}
      onChange={e=>change({exception:e.target.value})}/></label>}
    {edit.kind==='manual'&&edit.authorId&&!!scope.plan?.evidenceIndex.length&&
      <label className="wl-check"><input type="checkbox" checked={manualRef}
        onChange={e=>change(e.target.checked?{source:'reference',evidence:[scope.plan.evidenceIndex[0].id+'.P1']}:{source:'manual',evidence:[]})}/>标明参考依据</label>}
    {manualRef&&<PositionSelect scope={scope} at={at} onChange={value=>change({evidence:[value]})}/>}
    {edit.kind==='model'&&<Evidence row={row} scope={scope}/>}
    {conflict&&<label>取舍说明<textarea className="wl-short" maxLength={500} value={edit.resolution}
      placeholder="请写明相反证据适用的情况，以及你选择的边界。" onChange={e=>change({resolution:e.target.value})}/></label>}
    <div className="wl-row">
      <button className="wl-link" onClick={cancel}>取消</button>
      {row.status==='candidate'&&row.kind==='model'&&<button className="wl-link" disabled={incomplete} onClick={()=>onSave(edit)}>保存为待确认</button>}
      <button className="wl-primary" disabled={!!(incomplete||invalid||badPosition)}
        onClick={()=>onSave(['candidate','auto'].includes(row.status)?{...edit,status:'confirmed'}:edit)}>{row.status==='candidate'?'确认采纳':row.status==='auto'?'修改并确认':'保存修改'}</button>
    </div>
  </div>
}

function newRule(draft){
  const ref=draft.mode==='reference'
  return {kind:'manual',source:'manual',genre:draft.genre,dimension:'论证',
    action:'',trigger:'适用于当前文体',exception:'与当次要求或原意冲突时跳过。',status:'candidate',
    evidence:[],counterEvidence:[],resolution:'',
    ...(ref?{authorId:draft.authorId}:{}),confidence:'证据不足'}
}

function Naming({draft,patch}){
  const {label,manualName,citation}=draft
  const name=manualName??suggestCommand(label)
  return <>
    <label>显示名称<input aria-label="显示名称" type="text" maxLength={48} value={label}
      placeholder="例如，像小林一样写作" onChange={e=>patch({label:e.target.value})}/></label>
    <div className="wl-command">
      <label>命令名<input aria-label="命令名" type="text" maxLength={64} value={name}
        spellCheck={false} placeholder="随显示名称自动生成"
        onChange={e=>patch({manualName:e.target.value.normalize('NFKC').toLowerCase().replace(/^\s*\/?/,'')})}
        onBlur={()=>{if(manualName!==null&&!manualName.trim())patch({manualName:null})}}/></label>
      {manualName===null?<small>自动生成 · 可编辑</small>:
        <button className="wl-link" onClick={()=>patch({manualName:null})}>恢复自动</button>}
    </div>
    <small>{name.trim()&&<b>/{name.trim()}　</b>}小写字母、数字和连字符</small>
    <details>
      <summary>引注格式与画像版本</summary>
      <label>引注格式<input type="text" value={citation} maxLength={1000} aria-label="引注格式"
        placeholder="留空沿用原稿或当次要求" onChange={e=>patch({citation:e.target.value})}/></label>
      <label>画像版本<input type="number" disabled={!!draft.baseline} aria-label="画像版本" min={1} value={startsPersonal(draft)?1:draft.profileVersion}
        onChange={e=>patch({profileVersion:e.target.value===''?'':Number(e.target.value)})}/></label>
    </details>
  </>
}

export function RulesStep({draft,scope,go,patch,review,notify,problem,changePreset,restore}){
  const editing=draft.editing
  const setEditing=value=>patch({editing:value})
  const editor=editing&&{row:editing.row,scope,cancel:()=>setEditing(null),onEdit:row=>setEditing({...editing,row})}
  const {rows,mode,genre}=draft
  const preset=listPresets(genre).find(p=>p.id===draft.presetId)
  const analysis=!!scope.plan?.batches.length
  const pending=rows.filter(r=>r.status==='candidate').length
  const feedback=draft.feedback.trim()
  const update=next=>{notify('');patch({rows:next,undo:{rows},editing:null})}
  const replace=(i,row)=>update(rows.map((r,n)=>n===i?row:r))
  const undo=()=>{
    const {rows,inbox,batch,received}=draft.undo
    patch({rows,undo:null,editing:null,...(received?{received}:{}),...(inbox&&!draft.inbox?{inbox,batch}:{})})
    notify('')
  }
  const allowAdd=!preset
  return <div className="wl-grid wl-rules">
    <section>
      {draft.baseline&&!editing&&<VersionNotice draft={draft} onRestore={restore}/>}
      <div className="wl-row wl-top">
        <h3>{preset?preset.label:mode==='blank'?'通用框架':'审阅文风画像'}</h3>
        <div className="wl-actions">
          {draft.undo&&<button className="wl-link" disabled={!!editing} onClick={undo}>撤销上一步</button>}
          {allowAdd&&<button className="wl-outline" disabled={!!editing} onClick={()=>setEditing({i:-1,row:newRule(draft)})}>添加规则</button>}
          {preset&&<button className="wl-link" disabled={!!editing} onClick={()=>update(presetRows(preset))}>恢复预设</button>}
        </div>
      </div>
      {preset&&<small>人工示范 · 正在编辑预设副本。修改不会改变内置模板或本人档案。<button className="wl-link" onClick={changePreset}>更换预设</button></small>}
      {mode==='blank'&&<small>留空即可使用通用起草、改稿和核验流程。添加规则后将按你确认的个人写法生成。</small>}
      {feedback&&<div className="wl-summary">
        <strong>本次试写反馈</strong>
        <p>{feedback}</p>
        <small>仅供对照。要长期保留，请把具体要求改写为可复用的规则，再确认修改。</small>
        {allowAdd&&feedback.length<=1000&&!rows.some(r=>r.action===feedback)&&
          <button className="wl-link" disabled={!!editing} onClick={()=>setEditing({i:-1,row:{...newRule(draft),action:feedback}})}>用反馈起草规则</button>}
      </div>}
      {isSampleMode(mode)&&<div className="wl-row">
        <small>{mode==='reference'?'参考作者 '+draft.authorId:'本人'} · 已选 {scope.samples.length} 份 · {analysis?'可分析 '+scope.plan.evidenceIndex.length+' 份':'未提供原文给模型'}</small>
        <button className="wl-link" disabled={!!editing} onClick={()=>go('sources')}>← 返回选材</button>
      </div>}
      {!!scope.stats.brief&&<div className="wl-summary">
        <b>统计线索</b>　{scope.stats.brief}
        <small>{count(rows)?'统计随画像保存，仅作参考。':'只有统计线索，尚未形成个人文风画像。'}</small>
      </div>}
      {analysis&&!editing&&<CandidateImport draft={draft} plan={scope.plan} patch={patch} go={go} notify={notify}/>}
      {editing?.i===-1&&<RuleForm {...editor} onSave={r=>update([r,...rows])}/>}
      {!rows.length&&!editing&&<p>{mode==='reference'?'可手动填写参考写法。选用分析材料后，也可带回候选或标明依据。':'暂无已启用的写法。可逐条添加，未确认的内容不会写入。'}</p>}
      {rows.map((row,i)=>{
        const conflict=row.counterEvidence?.length&&!row.resolution
        const status=row.disabled?'已停用':row.kind==='preset'?'已选用':states[row.status]
        return <article className="wl-trait" key={i+'-'+row.action}>
          {editing?.i===i?<RuleForm {...editor} onSave={r=>replace(i,r)}/>:<>
            <div className="wl-trait-meta"><b>{row.dimension||'偏好'}</b>
              <small>{kinds[row.kind]} · {row.genre}{row.kind==='model'?' · 可信度'+row.confidence:''}</small>
              <small className={active(row)?'wl-enabled':''}>{status}</small>
            </div>
            <p>{row.action}</p>
            {!!conflict&&<small className="wl-warn">存在相反证据，须编辑取舍说明后才能采纳。</small>}
            <div className="wl-trait-tools">
              <Evidence row={row} scope={scope}/>
              <div className="wl-actions">
                <button className="wl-link" disabled={!!editing} onClick={()=>setEditing({i,row})}>编辑</button>
                {row.status==='auto'&&<>
                  <button className="wl-delete" disabled={!!editing} onClick={()=>replace(i,{...row,status:'rejected',disabled:false})}>拒绝</button>
                  <button className="wl-outline" disabled={!!editing||row.disabled} onClick={()=>replace(i,{...row,status:'confirmed'})}>本人确认</button>
                </>}
                {row.status==='candidate'?<>
                  <button className="wl-delete" disabled={!!editing} onClick={()=>replace(i,{...row,status:'rejected'})}>拒绝</button>
                  <button className="wl-outline" disabled={!!editing||!!conflict} onClick={()=>replace(i,{...row,status:'confirmed'})}>采纳</button>
                </>:row.status==='rejected'?
                  <button className="wl-link" disabled={!!editing} onClick={()=>replace(i,{...row,status:'candidate'})}>重新审阅</button>:
                  <button className="wl-link" disabled={!!editing} onClick={()=>replace(i,{...row,disabled:!row.disabled})}>{row.disabled?'启用':'停用'}</button>}
                {draft.baseline&&<button className="wl-delete" disabled={!!editing} onClick={()=>{
                  update(rows.filter((_,n)=>n!==i));notify('已从新版移除，旧版保留。可撤销上一步。')
                }}>从新版移除</button>}
              </div>
            </div>
          </>}
        </article>
      })}
    </section>
    <aside className="wl-summary wl-setup">
      <h3>{preset?'另存为个人 Skill':'配置 Skill'}</h3>
      <Naming draft={draft} patch={patch}/>
      {analysis&&<Excerpts draft={draft} scope={scope} patch={patch}/>}
      <div className="wl-rule"/>
      <strong>将写入 {count(rows)} 条规则 · {draft.positions.length} 段原文</strong>
      <small>{pending>0?'另有 '+pending+' 条待确认，不写入。':''}
        {preset?'保留的是预设副本，不代表本人文风。':!count(rows)?'尚未形成可执行画像。可先保存通用流程。':
          mode==='reference'?'仅保留选定的参考方法，不写回本人档案。':'已选写法可用于试写，实际效果待验证。'}</small>
      <small>请检查规则和引注，避免写入原句或私人信息。</small>
      {rows.some(r=>r.status==='auto'&&!r.disabled)&&<small>高级设置中另存到本机前，请逐条确认或停用自动采用项。导出 ZIP 可保留自动采用标记。</small>}
      {!!editing&&<small className="wl-warn">请先保存或取消当前编辑。</small>}
      {problem&&<p className="wl-warn" role="alert">{problem}</p>}
      <button className="wl-primary" disabled={!!editing} onClick={review}>{startsPersonal(draft)?'另建个人画像并预览 →':draft.baseline?'查看新版差异 →':'预览 Skill →'}</button>
    </aside>
  </div>
}
