import { SkillSources } from './SkillSources.jsx'

import {batchName,progress,shortId,targetId} from './analysis-inbox.js'
import {receiveReply} from './skill-draft.js'

const {useState,useEffect}=React
const chars=n=>n.toLocaleString('zh-CN')+' 字符'

export function SourceStep({draft,profile,genre,scope,changeSources,newAuthor,notify,go,patch}){
  const {samples,stats,plan,error}=scope
  const reference=draft.mode==='reference'
  const count=plan?.evidenceIndex.length||0
  const running=draft.direct?.state==='running'
  return <div className="wl-grid wl-half">
    <SkillSources key={draft.mode+draft.authorId+genre} draft={draft} profile={profile} genre={genre}
      patch={patch} onChange={changeSources} onNewAuthor={newAuthor} notify={notify}/>
    <aside className="wl-summary">
      <h3>这次用哪些材料？</h3>
      <p>{genre} · {draft.autoSelection?'本轮纳入':'已选'} {samples.length} 份 · {chars(samples.reduce((n,s)=>n+s.text.length,0))}</p>
      {reference?<small>只参考同一位作者的写作方法。临时文章和规则不会写入本人档案。</small>:
        <><strong>本机统计线索</strong>
          <small>{stats.brief||'选中亲笔样本后可查看统计。预留稿及同组版本不参与。'}</small>
          <small>统计只作线索，无法单独形成个人文风画像。</small></>}
      <div className="wl-rule"/>
      {!reference&&<label className="wl-check"><input type="checkbox" checked={!!draft.reviewFirst}
        disabled={running||!!draft.auto} onChange={e=>patch({reviewFirst:e.target.checked})}/>一键生成前逐条确认</label>}
      <label className="wl-check"><input type="checkbox" checked={draft.allowAnalysis} disabled={!samples.length}
        onChange={e=>changeSources({allowAnalysis:e.target.checked})}/>允许将所选原文交给 DSH 分析</label>
      <small>勾选只生成本地预览。按篇分批，保留段落顺序和匿名编号。先检查正文，再由你发送。默认不把原文存入 Skill。</small>
      {running&&<small role="status">单篇分析中。更改选材或撤销授权会停止接收，已发送的内容无法撤回，仍可能收费。</small>}
      {error&&<p className="wl-warn" role="alert">{error}</p>}
      {!!plan?.omitted.length&&<details>
        <summary>未纳入深度分析 · {plan.omitted.length} 份</summary>
        <div className="wl-bounded">{plan.omitted.map(s=><small key={s.id}>{s.id}　{s.reason}</small>)}</div>
      </details>}
      {!!count&&<p>可交给 DSH 分析 {count} 份 · {plan.batches.length} 批{draft.received.length>0&&' · 已有结果，可继续审阅'}</p>}
      <div className="wl-row">
        <button className={count?'wl-link':'wl-primary'} disabled={!!error||running} onClick={()=>go('rules')}>
          {count?'直接审阅画像':'配置写作规则 →'}
        </button>
        {!!count&&<button className="wl-primary" onClick={()=>go('analysis')}>{running?'查看进度或停止 →':'预览分析材料 →'}</button>}
      </div>
      <small>{reference?'也可不提供原文，直接填写参考写法。':'已有偏好可直接使用，无需重复导入样本。'}切换来源或文体将清空本次配置。</small>
    </aside>
  </div>
}

function BatchPicker({draft,plan,patch,compact=false}){
  const {state}=progress(draft,plan)
  return <select aria-label={compact?'结果所属批次':'分析批次'} value={draft.batch}
    onChange={e=>patch({batch:Number(e.target.value)})}>
    {plan.batches.map((b,i)=><option key={b.id} value={i}>
      {b.id} · {compact?'':b.from+(b.from!==b.to?' 至 '+b.to:'')+' · '}{state(b.id)}
    </option>)}
    {plan.batches.length>1&&<option value={plan.batches.length}>汇总 · {state(plan.synthesisId)}</option>}
  </select>
}

function ResultForm({draft,plan,patch,notify,inline}){
  const [error,setError]=useState('')
  const id=targetId(draft,plan),name=batchName(id)
  const complete=draft.received.includes(id)
  function receive(){
    try{
      const delta=receiveReply(draft,plan)
      const size=delta.rows.length-draft.rows.length
      const review=!inline||plan.batches.length===1||id===plan.synthesisId
      patch({...delta,...(review?{step:'rules'}:{})})
      setError('')
      notify(name+' 已带回。'+(size?'新增 '+size+' 条候选，尚未采纳。':'没有新增候选，已有规则不变。'))
    }catch(e){setError(e.message)}
  }
  return <>
    {complete?<small className="wl-done">已带回 {name} 的结果。相同批次不会重复导入。</small>:
      <small>请复制 DSH 对 {name} 的整份回复，可包含代码框。一次只粘贴一批。</small>}
    {(!complete||draft.inbox)&&<>
      <textarea className="wl-short" aria-label="DSH 候选规则" value={draft.inbox}
        onChange={e=>{patch({inbox:e.target.value});setError('')}}
        placeholder={'粘贴 '+name+' 的完整回复，包含任务编号和候选列表'}/>
      {error&&<p role="alert" className="wl-warn">{error}</p>}
      <div className="wl-row">
        <small>核对编号后仍需逐条采纳。</small>
        <button className="wl-outline" disabled={complete||!draft.inbox.trim()} onClick={receive}>导入候选</button>
      </div>
    </>}
  </>
}

function SingleAnalysis({draft,scope,sessionId,analysis,setDraft}){
  const [cap,setCap]=useState(null)
  const [refresh,setRefresh]=useState(0)
  const {direct}=draft
  useEffect(()=>{
    if(direct)return
    let active=true
    analysis.capabilities(sessionId).then(value=>{if(active)setCap(value)})
    return ()=>{active=false}
  },[analysis,sessionId,direct,refresh])
  const route=direct?.route||cap?.route
  const running=direct?.state==='running'
  const received=draft.received.includes('B1')
  const manual=!!(draft.inbox.trim()||draft.sent.length||draft.placed.length)
  const rows=draft.rows.filter(r=>r.fromBatch==='B1')
  return <section className="wl-summary wl-single" aria-label="单篇直调">
    <div className="wl-row">
      <strong>单篇分析 · {sessionId===null?'侧栏默认模型':'当前会话模型'}</strong>
      {!direct&&<button className="wl-link" disabled={!cap} onClick={()=>{setCap(null);setRefresh(n=>n+1)}}>刷新模型</button>}
    </div>
    {route&&<small>{route.provider} / {route.model} · 推理 {route.effort} · 输出上限 {route.maxTokens} tokens</small>}
    {!direct&&<>
      {!cap?<small role="status">正在核对模型，尚未发送样本…</small>:cap.error?
        <small className="wl-warn" role="status">{cap.error} 可使用下方手动流程。</small>:<>
          <small>仅限项目虚构样本，请先脱敏。点击后将把所选正文、文体、来源和匿名编号交给上述模型分析 1 次，可能收费。只带回待审候选，不安装 Skill。重启后进度会丢失。</small>
          <small>{cap.notice}</small>
          {manual&&<small className="wl-warn">本批已有手动记录，请先核对此前的发送情况，避免重复计费。需要单篇直调时请重新分析。</small>}
        </>}
      <button className="wl-primary" disabled={!route||manual||received}
        onClick={()=>analysis.run(sessionId,draft,scope,route,setDraft)}>发送单篇并带回候选</button>
    </>}
    <div role="status" aria-live="polite">
      {running&&<div className="wl-row"><small>正在请求 B1 · 已校验 0/1 批。停止后不再接收结果，已发送内容仍可能计费。</small>
        <button className="wl-outline" onClick={()=>analysis.cancel(sessionId)}>停止分析</button></div>}
      {direct&&!running&&<>
        {direct.state==='done'&&<small className="wl-done">
          B1 已校验 1/1 批 · {!received?'本次导入已撤销。':direct.added?'已带回 '+direct.added+' 条候选，请在「审阅画像」中取舍。':'已读，暂无足够依据形成新候选。可补充样本或手动配置。'}
        </small>}
        {direct.state==='cancelled'&&<small>已停止接收。已发送内容无法撤回，模型仍可能计费。</small>}
        {direct.state==='error'&&<small className="wl-warn">{direct.error}{direct.code&&'（'+direct.code+'）'}</small>}
        <small>{direct.totalTokens==null?'用量未知，请核对 DSH 账单。':'本次用量 '+direct.totalTokens+' tokens，费用以实际账单为准。'}
          {direct.state!=='done'&&'未自动重试。可继续手动分析，或点「重新分析」发起新任务。'}</small>
      </>}
    </div>
    {direct?.state==='done'&&received&&rows.map((r,i)=><p key={i}>
      <strong>{r.dimension} · {r.disabled?'已停用':r.status==='candidate'?'待确认':r.status==='confirmed'?'已采纳':'已拒绝'}</strong>　{r.action}
      <small>依据 {r.evidence.join('、')} · 可信度{r.confidence}</small>
    </p>)}
  </section>
}

export function AnalysisStep({draft,scope,patch,copy,sendToDraft,go,notify,restart,protect,analysis,sessionId,setDraft}){
  const [full,setFull]=useState(false)
  const {plan,samples}=scope
  const {batches,evidenceIndex,omitted,synthesis}=plan
  const index=draft.batch
  const batch=batches[index]
  const title=batch&&samples[Number(batch.sampleId.slice(1))-1]?.title
  const titleChars=Array.from(title||'')
  const text=batch?.request??synthesis
  const parts=batch?.rows||[]
  const id=targetId(draft,plan)
  const {returned,marked,waiting,state}=progress(draft,plan)
  const checked=draft.sent.includes(id)
  const complete=draft.received.includes(id)
  const running=draft.direct?.state==='running'
  const single=draft.mode==='mine'&&samples.length===1&&samples[0].origin==='本人亲笔'&&
    batches.length===1&&(!complete||draft.direct)
  const missing=!batch&&waiting.length>0
  const used=evidenceIndex.reduce((n,item)=>n+samples[Number(item.id.slice(1))-1].text.length,0)
  const jump=()=>patch({batch:batches.findIndex(b=>b.id===waiting[0])})
  function transfer(action){
    if(missing)protect('还有 '+waiting.length+' 批未标记发送，也没有带回结果。请先核对原对话，确定只汇总实际分析过的内容吗？',action)
    else if(checked||complete)protect(batchName(id)+' '+state(id)+'，请先核对原对话。仍要再次取用这份任务吗？',action)
    else action()
  }
  function place(){
    sendToDraft(text,()=>patch({placed:[...new Set([...draft.placed,id])]}))
  }
  return <>
    <div className="wl-row wl-top">
      <h3>交给 DSH 分析的材料</h3>
      <div className="wl-actions"><button className="wl-link" onClick={()=>go('sources')}>← 返回选材</button>
        <button className="wl-link" disabled={running} onClick={restart}>重新分析</button></div>
    </div>
    <div className="wl-summary wl-range">
      <div className="wl-row wl-top">
        <strong>{plan.authorId?'参考作者 '+plan.authorId:'本人'} · {plan.genre} · 纳入 {evidenceIndex.length}/{samples.length} 份 · 原文 {chars(used)}</strong>
        <span className="wl-analysis-id" title={plan.analysisId}>任务尾号 {shortId(plan)}</span>
      </div>
      <small>共 {batches.length} 批 · 手动标记已发送 {marked} 批 · 已带回 {returned} 批{batches.length>1&&' · 汇总'+state(plan.synthesisId)}</small>
      <details>
        <summary>核对编号与省略原因 · {omitted.length} 份未纳入{title&&<span title={title}> · 本批《{titleChars.slice(0,24).join('')}{titleChars.length>24?'…':''}》</span>}</summary>
        <small>完整任务编号 <code data-analysis-id="">{plan.analysisId}</code></small>
        <div className="wl-bounded">{samples.map((s,i)=>{
          const key='S'+(i+1),item=evidenceIndex.find(x=>x.id===key)
          return <div key={s.id}>{key} · {s.title} · {s.origin} · {chars(s.text.length)}
            <small>{item?item.group+' 组 · 第 1 至 '+item.paragraphs+' 段':omitted.find(x=>x.id===key)?.reason}</small>
          </div>
        })}</div>
      </details>
    </div>
    {single&&<SingleAnalysis key={plan.analysisId} {...{draft,scope,sessionId,analysis,setDraft}}/>}
    <div className="wl-grid wl-analysis">
      <section>
        <div className="wl-row">
          <BatchPicker {...{draft,plan,patch}}/>
          <div className="wl-actions">
            {batches.length>1&&<>
              <button className="wl-link" disabled={!index} onClick={()=>patch({batch:index-1})}>上一批</button>
              {batch&&<button className="wl-link" onClick={()=>patch({batch:index+1})}>{index===batches.length-1?'查看汇总任务':'下一批'}</button>}
            </>}
          </div>
        </div>
        {full||!parts.length?<textarea key={id} className="wl-preview" aria-label="分析任务预览" readOnly value={text}/>:
          <div className="wl-passages" key={id} aria-label="本批段落原文" tabIndex={0}>
            {parts.map(({at,offset,text,size})=><div key={at+':'+offset}>
              <small>{at}{text.length<size?' · 第 '+(offset+1)+'–'+(offset+text.length)+' 字符，共 '+size+' 字符':''}</small>
              <div>{text}</div>
            </div>)}
          </div>}
        <div className="wl-row wl-compact">
          <small>含说明与编号，共 {chars(text.length)}</small>
          {!!parts.length&&<button className="wl-link" onClick={()=>setFull(!full)}>{full?'查看段落原文':'查看完整任务'}</button>}
        </div>
        {missing&&<p className="wl-warn">还有 {waiting.length} 批未标记发送，也未带回结果。请先核对 {waiting.slice(0,4).join('、')}{waiting.length>4?' 等批次':''}。</p>}
        <small>{batch?'请先去掉正文里的姓名、案号等隐私信息。':'请在原对话汇总，只使用实际读过的批次。'}
          {sendToDraft?'手动分析时，放入输入框后请自行发送。':'手动分析时，请复制并粘贴至目标对话。'}</small>
        <div className="wl-actions">
          <button className="wl-outline" disabled={running} onClick={()=>transfer(()=>copy(text,()=>setFull(true)))}>{batch?'复制分析任务':'复制汇总任务'}</button>
          {sendToDraft&&<button className={single?'wl-outline':'wl-primary'} disabled={running} onClick={()=>transfer(place)}>放入输入框，不发送</button>}
        </div>
      </section>
      <aside className="wl-summary wl-receive">
        <strong>{single?'手动分析 · ':''}带回{batch?' '+id+' ':'汇总'}结果</strong>
        {running?<small>单篇分析进行中，请勿重复发送。停止后可恢复手动操作。</small>:<>
        <label className="wl-check"><input type="checkbox" checked={checked} onChange={()=>
          patch({sent:checked?draft.sent.filter(k=>k!==id):[...draft.sent,id]})}/>{batch?'我已发送此批':'我已发送汇总任务'}</label>
        <ResultForm key={id} {...{draft,plan,patch,notify}} inline/>
        <div className="wl-rule"/>
        <small>{batches.length>1?'在同一对话逐批发送，最后可只带回汇总回复。':'只有一批，无需再汇总。'}面板不读取对话记录。</small>
        {!batch&&complete&&<small>汇总已带回，逐批计数只统计单独导入的回复。</small>}
        {waiting.length>0&&waiting[0]!==id&&<button className="wl-link" onClick={jump}>前往待处理的 {waiting[0]} →</button>}
        <button className="wl-link" onClick={()=>go('rules')}>审阅画像 →</button>
        </>}
      </aside>
    </div>
  </>
}

export function CandidateImport({draft,plan,patch,go,notify}){
  const id=targetId(draft,plan)
  return <div className="wl-inbox">
    <div className="wl-row wl-top"><strong>从 DSH 带回候选</strong>
      <button className="wl-link" onClick={()=>go('analysis')}>查看分析材料</button></div>
    <div className="wl-row">
      <small>任务尾号 {shortId(plan)} · {batchName(id)} · {draft.authorId||'本人'}</small>
      {plan.batches.length>1&&<BatchPicker {...{draft,plan,patch}} compact/>}
    </div>
    <ResultForm key={id} {...{draft,plan,patch,notify}}/>
  </div>
}
