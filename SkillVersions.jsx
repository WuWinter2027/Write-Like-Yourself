import {workflowVersion,listPresets} from './skill-kit.js'
import {startsPersonal} from './skill-versions.js'

const origins={manual:'手动填写',sample:'本人样本',reference:'参考文章',preset:'预设规则',archive:'档案偏好'}
const fields={action:'写作动作',trigger:'何时使用',exception:'何时跳过',dimension:'维度',genre:'适用文体',
  evidence:'依据',counterEvidence:'相反证据',resolution:'取舍说明',confidence:'可信度',source:'来源'}
const value=(field,data)=>field==='source'?origins[data]:Array.isArray(data)?data.join('、'):data

export function VersionNotice({draft,onRestore}){
  const previous=draft.baseline?.spec
  if(!previous)return null
  return <div className="wl-summary wl-version-note">
    <div className="wl-row">
      <strong>基于 /{previous.name} 调整</strong>
      <button className="wl-link" onClick={onRestore}>恢复旧版规则</button>
    </div>
    {startsPersonal(draft)?<small>空白框架没有个人规则。预览时将保留本次修改，另建个人画像第 1 版，原命令不变。</small>:
      <><small>画像版本 {previous.profileVersion} → {previous.profileVersion+1} · 工作流程版本 {workflowVersion} 不变</small>
        <small>只修改这份副本。请保留旧命令，核对差异后用新命令保存。</small></>}
  </div>
}

function Change({change}){
  const {type,before,after}=change
  const rule=after||before
  const edits=before&&after?Object.keys(fields).filter(k=>
    JSON.stringify(before[k])!==JSON.stringify(after[k])):[]
  return <article className={'wl-version-change'+(edits.length?'':' wl-version-single')}>
    <div className="wl-actions">
      <strong data-change={type}>{type}</strong>
      <small>{origins[rule.source]}{rule.dimension&&' · '+rule.dimension}</small>
      {edits.length>0&&<small>{edits.map(k=>fields[k]).join('、')}有变化</small>}
    </div>
    {(!edits.includes('action'))&&<p>{rule.action}</p>}
    {edits.map(k=><div key={k} className="wl-version-grid">
      <div><small>旧版 · {fields[k]}</small>{value(k,before[k])||'未指定'}</div>
      <div><small>新版 · {fields[k]}</small>{value(k,after[k])||'未指定'}</div>
    </div>)}
    {!edits.length&&rule.trigger&&<details>
      <summary>适用条件与依据</summary>
      {Object.entries(fields).filter(([k])=>!['dimension','action','source'].includes(k)&&value(k,rule[k]))
        .map(([k,title])=><p key={k}><b>{title}　</b>{value(k,rule[k])}</p>)}
    </details>}
  </article>
}

function OtherChanges({diff}){
  const metadata=[
    ['citation','引注要求',s=>s],
    ['observation','本机统计线索',s=>s],
    ['evidenceIndex','证据索引',docs=>docs.map(d=>d.id+'（'+d.origin+' · '+d.group+' · '+d.paragraphs+' 段）').join('、')],
    ['excerpts','保留原文的段号',list=>list.join('、')]
  ]
  return metadata.map(([k,title,format])=>diff[k]&&<article key={k} className="wl-version-change">
    <b>{title}</b>
    <div className="wl-version-grid">
      <div><small>旧版</small>{format(diff[k].before)||'无'}</div>
      <div><small>新版</small>{format(diff[k].after)||'无'}</div>
    </div>
    {k==='excerpts'&&<small>仅列出段号。请在预览的「正反样例」中检查新版原文，旧版文件不会被改写。</small>}
  </article>)
}

export function VersionReview({draft,preview,comparison,onConfirm,onBack}){
  const before=draft.baseline.spec,after=preview.spec
  const {diff,changed,changes,sameName}=comparison
  const preset=listPresets(before.genre).find(p=>p.id===before.presetId)
  const scope=preset?'人工预设 · '+preset.label:before.authorId?'参考作者 '+before.authorId:
    before.mode==='blank'?'空白通用框架':'本人画像'
  const excluded=draft.rows.filter(r=>r.status==='candidate').length
  return <section className="wl-version">
    <div className="wl-row wl-top">
      <h3>核对新版差异</h3>
      <button className="wl-link" onClick={onBack}>← 返回调整</button>
    </div>
    <div className="wl-version-grid wl-version-head">
      <div><small>旧版 · 画像版本 {before.profileVersion}</small><strong>/{before.name}</strong></div>
      <div><small>新版 · 画像版本 {before.profileVersion+1}</small><strong>/{after.name}</strong></div>
    </div>
    <div className="wl-row">
      <small>{before.genre} · {scope}</small>
      <small>工作流程版本 {workflowVersion} 不变</small>
    </div>
    {changes.length>0&&<div className="wl-actions wl-version-counts">
      {['新增','修改','停用','删除'].map(type=><span key={type}>{type} {changes.filter(c=>c.type===type).length} 条</span>)}
    </div>}
    {changed&&<div className="wl-version-list" tabIndex={0} aria-label="新版变更明细">
      {changes.map((change,i)=><Change key={i} change={change}/>)}
      {!changes.length&&(diff.rules||diff.traits)&&<p>规则顺序有变化，请在新版「文风画像」中核对。</p>}
      <OtherChanges diff={diff}/>
    </div>}
    {!!excluded&&<small>{excluded} 条待确认规则未计入新版。</small>}
    {!!after.excerpts.length&&<small className="wl-warn">新版将以明文保留 {after.excerpts.length} 段原文。可返回调整选段。</small>}
    {!changed&&<p className="wl-warn" role="alert">画像内容尚无变化。只改名称不会升级画像，请返回调整规则、引注或选段。</p>}
    {sameName&&<p className="wl-warn" role="alert">命令名与旧版相同，请返回调整并填写新的命令名。</p>}
    <div className="wl-row wl-version-footer">
      <small>确认后先预览文件，再选择保存方式。旧版已安装时，可继续调用 /{before.name}。</small>
      <button className="wl-primary" disabled={!changed||sameName} onClick={onConfirm}>确认新版并预览</button>
    </div>
  </section>
}
