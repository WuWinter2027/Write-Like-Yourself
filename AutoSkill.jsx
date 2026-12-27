import {prepareBatch} from './batch.js'
import {supportedFiles} from './import.js'
import {groupSamples} from './auto-analysis.js'
import {needsConfirmation} from './auto-client.js'
import {newDraft,withSources} from './skill-draft.js'
import {blank} from './profile.js'
import {skillZip} from './skill-zip.js'

const {useState,useMemo,useEffect,useRef}=React
const chars=n=>n.toLocaleString('zh-CN')+' 字符'
const blocked=auto=>['running','writing','unknown'].includes(auto?.state)
export const quickDraft=genre=>({...newDraft('mine',genre,blank()),noPrefs:true,quick:true,issues:[]})

function inventoryOf(samples,genre){
  try{
    const info=groupSamples(samples,genre)
    const wrong=samples.filter(s=>!s.holdout&&(
      /他人作品|他人文章|参考作者|转载|代拟稿|反面样本/u.test(s.title)||
      ['读书笔记','案例分析','课程论文'].some(g=>g!==genre&&s.title?.includes(g))))
    if(wrong.length)info.blocked='请核对「'+wrong.map(s=>s.title).join('、')+'」的作者和文体。请移除或在高级设置中处理。'
    return info
  }catch(e){return {groups:0,chars:0,requests:0,batches:0,omitted:[],blocked:e.message}}
}

function BatchSummary({auto}){
  const {batchCounts,diagnostics,emptySummary,batchPending,added,omittedCount}=auto
  if(!batchCounts)return emptySummary?<small>最终汇总未提出候选。</small>:null
  const counts=batchCounts.map((n,i)=>'B'+(i+1)+' '+n+' 条').join(' · ')
  if(batchCounts.length===1)return <small>{batchCounts[0]?'单批候选仅供审阅，不能单独作为自动采用依据。':'本批没有提出候选。'}</small>
  const total=batchCounts.reduce((n,v)=>n+v,0)
  if(!total)return <small>各批均未提出候选，没有可汇总的写法。</small>
  const withheld=diagnostics?.reduce((n,r)=>n+r.withheld,0)
  const eligible=diagnostics?.reduce((n,r)=>n+r.eligible,0)
  return <>
    {diagnostics?<details>
      <summary>汇总前共 {total} 条 · 隐去 {withheld} 条 · 可供跨篇复核 {eligible} 条</summary>
      <small>各批候选 · {counts}</small>
      {diagnostics.map(({withheld,eligible},i)=><small key={i}>B{i+1} · 隐去 {withheld} 条 · 可复核 {eligible} 条</small>)}
      <small>疑似原句或有风险的候选会隐去写法。独立复核会对照原段检查写法和反证。同一写法至少需要两组独立依据才可能自动采用。</small>
    </details>:<small>各批候选 · {counts}</small>}
    {emptySummary?<small>{withheld===total?'所有候选均已隐去写法。':eligible===0?'没有候选通过跨篇复核前的检查。':''}
      最终汇总未提出候选。{batchPending!=null?'单批待审 '+batchPending+' 条，可查看依据，未自动采用。':''}</small>:
      <small>保留 {added} 条候选。{!!omittedCount&&('另有 '+omittedCount+' 条重复或依据全部受质疑，未导入。')}{!auto.adopted&&!auto.review?'没有通过自动筛选的写法，请查看下方原因。':''}</small>}
  </>
}

function Results({draft,sessionId,analysis,invoke,advanced,notify,cap}){
  const {auto,preview,saved}=draft
  const {state,step,usage,error,name,added,adopted,reasons=[]}=auto
  const running=state==='running'
  const busy=running||state==='writing'
  function zip(){
    try{
      const link=document.createElement('a')
      link.href=URL.createObjectURL(new Blob([skillZip(preview.spec.name,preview.files)],{type:'application/zip'}))
      link.download=preview.spec.name+'.zip'
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
      link.click()
      notify('已请求下载 ZIP，请核对下载结果。')
    }catch(e){notify('无法导出 ZIP。'+e.message)}
  }
  return <section className={'wl-summary '+(busy?'wl-auto-progress':'wl-auto-result')} aria-live="polite">
    {busy?<div className="wl-row">
      <strong>{step} · 已校验 {auto.completed}/{auto.total} 次请求</strong>
      {running&&<button className="wl-outline" onClick={()=>analysis.auto.cancel(sessionId)}>停止</button>}
    </div>:<>
      <h3>{state==='installed'?'已创建 /'+name:
        state==='review'?(auto.review||error?'分析完成，请逐条审阅':'分析完成，暂未找到足够稳定的个人写法'):
        state==='unknown'?'需要核对任务状态':state==='cancelled'?'已停止':
        state==='export'||state==='conflict'?'已生成，尚未安装':'分析未完成'}</h3>
      {saved&&<p>九个文件已写入 · {saved.active?'命令已识别':'命令可见性待核实'} · 尚未试写</p>}
      {added!=null&&<p>{draft.genre} · 自动采用 {adopted} 条 · 待审 {added-adopted} 条
        {!!adopted&&<small>自动采用的写法未经本人逐条确认。可查看依据并另存修订版。</small>}</p>}
      <BatchSummary auto={auto}/>
      {state==='review'&&<small>可补充独立文章，或在高级设置中手动取舍。本次没有安装。</small>}
      {state==='cancelled'&&<small>已发出的内容无法撤回，仍可能计费。</small>}
      {state==='export'&&<small>可下载 ZIP 或在高级设置核对后手动创建。</small>}
      {state==='error'&&<small>{step} · 已校验 {auto.completed}/{auto.total} 次请求</small>}
      {state==='error'&&auto.retryable&&<small>仅重试失败步骤，继续剩余任务。本步最多重试一次，确认后整轮上限为 {auto.budget+1} 次。</small>}
      {reasons.map((reason,i)=><small key={i}>{reason}</small>)}
      {error&&<p role="alert" className="wl-warn">{error}</p>}
    </>}
    <small>{auto.route.provider} / {auto.route.model} · {Number.isSafeInteger(auto.attempts)&&'已尝试 '+auto.attempts+' 次 · '}
      {Number.isSafeInteger(usage?.totalTokens)?
      '已知用量 '+usage.totalTokens+' tokens':'用量待核实'}{Number.isSafeInteger(usage?.cacheReadTokens)&&' · 读取缓存 '+usage.cacheReadTokens+' tokens'}
      {auto.budget>auto.total&&' · 已授权额外重试 '+(auto.budget-auto.total)+' 次'}</small>
    {!busy&&<div className="wl-actions">
      {saved&&<button className="wl-primary" onClick={()=>advanced('trial')}>立即试写</button>}
      {added!=null&&<button className="wl-outline" onClick={()=>advanced('rules')}>查看及调整</button>}
      {preview&&<button className="wl-outline" onClick={zip}>导出技能 ZIP</button>}
      {state==='error'&&auto.retryable&&<button className="wl-primary" onClick={()=>invoke('resume')}>重试失败步骤 · 最多增加 1 次收费请求</button>}
      {state==='unknown'&&<button className="wl-primary" onClick={()=>invoke('status')}>核对原任务</button>}
      {state==='conflict'&&cap?.canInstall&&cap.name!==name&&<button className="wl-primary" onClick={()=>invoke('install')}>改用 /{cap.name} 安装</button>}
    </div>}
    {saved&&<small>请在新会话输入 /{name} 并从菜单选中。试写由你手动发送，可能另行计费。</small>}
  </section>
}

export function AutoSkill({draft,scope,profile,setDraft,analysis,sessionId,advanced,protect,notify,hasCommand}){
  const {genre,auto,temp,selected,issues=[],pasteText=''}=draft
  const samples=scope.all||scope.samples
  const inventory=useMemo(()=>inventoryOf(samples,genre),[samples,genre])
  const {groups,batches,requests,omitted}=inventory
  const [cap,setCap]=useState(null)
  const [refresh,reload]=useState(0)
  const [reading,setReading]=useState('')
  const reader=useRef(null)
  const input=useRef(null)
  const busy=blocked(auto)||!!reading
  const check=!!requests&&(!auto||auto.state==='conflict')
  useEffect(()=>{
    if(!check)return
    let current=true
    setCap(null)
    analysis.auto.capabilities(sessionId,genre).then(value=>{if(current)setCap(value)})
    return ()=>{current=false}
  },[analysis,sessionId,genre,check,refresh,auto?.state])
  useEffect(()=>()=>reader.current?.abort(),[])
  const apply=delta=>setDraft({...draft,...delta})
  const change=delta=>{
    const commit=()=>setDraft(withSources(draft,{...delta,step:'sources',autoError:''}))
    if(auto||draft.received.length||draft.inbox||draft.positions.length)
      protect('更改选材会清除本轮候选和授权，需要重新分析。已创建的文件保留。继续吗？',commit)
    else commit()
  }
  async function read(files,fromPaste=false){
    if(!files.length||busy||reader.current)return
    const controller=new AbortController()
    reader.current=controller
    setReading('正在本机读取…')
    try{
      const incoming=await prepareBatch(files,[...temp,...samples.filter(s=>!temp.some(t=>t.id===s.id))],{
        signal:controller.signal,onProgress:(n,total)=>setReading('本机读取 '+n+'/'+total)
      })
      if(controller.signal.aborted)return
      const added=[],skipped=[]
      let total=samples.reduce((n,s)=>n+s.text.length,0)
      for(const row of incoming){
        let detail=row.status==='duplicate'?'内容重复，不重复提交。':row.detail
        if(row.status==='ready'){
          if(samples.length+added.length>=100)detail='本次合计超过 100 份。'
          else if(total+row.text.length>1750000)detail='本次合计超过 175 万字符。'
          else{
            added.push({id:row.id,title:row.title,genre,origin:'本人亲笔',text:row.text})
            total+=row.text.length
            continue
          }
        }
        skipped.push({id:row.id,filename:row.filename,detail})
      }
      const delta={issues:[...issues,...skipped],...(added.length&&fromPaste?{pasteText:'',pasting:false}:{})}
      if(added.length)change({...delta,temp:[...temp,...added],selected:[...selected,...added.map(s=>s.id)]})
      else apply(delta)
    }catch(e){if(!controller.signal.aborted)notify(e.message)}
    finally{if(!controller.signal.aborted){setReading('');reader.current=null}}
  }
  function remove(id){
    const metadata={...draft.metadata}
    delete metadata[id]
    change({metadata,temp:temp.filter(s=>s.id!==id),selected:selected.filter(n=>n!==id)})
  }
  function addPaste(){
    let number=temp.length+1
    while(temp.some(s=>s.title==='粘贴样本 '+number))number++
    read([new File([pasteText],'粘贴样本 '+number+'.txt',{type:'text/plain'})],true)
  }
  const handwork=draft.received.length||draft.sent.length||draft.placed.length||draft.inbox.trim()||draft.direct||draft.baseline||
    draft.citation.trim()||draft.editing||draft.positions.length||draft.keepExcerpts||draft.saved
  const reason=inventory.blocked||draft.autoError||(pasteText.trim()?'请先添加或清空正在粘贴的正文。':
    handwork?'已有手动进度，请在高级设置中继续，避免重复分析。':
    !groups?'请导入本人同文体文章。':!cap?'正在核对模型和本机安装权限…':cap.error)
  const invoke=action=>analysis.auto.run({sessionId,draft,profile,cap,inventory,setDraft,hasCommand},action)
  const showImport=!auto||['review','cancelled','error'].includes(auto.state)
  return <section className="wl-auto">
    <div className="wl-row wl-top">
      <div><h3>创建个人写作 Skill</h3><small>导入你写过的文章，让 DSH 以后按你认可的写法起草和润色。</small></div>
      <button className="wl-outline" disabled={busy} onClick={()=>advanced()}>高级设置</button>
    </div>
    {draft.shelved&&<small>已单独保留其他创建方式的草稿，不参与本人分析。</small>}
    {auto&&<Results {...{draft,analysis,sessionId,invoke,advanced,notify,cap}}/>}
    {showImport&&<>
      <div className={'wl-auto-drop'+(samples.length?' wl-auto-filled':'')} onDragOver={e=>e.preventDefault()}
        onDrop={e=>{e.preventDefault();read(Array.from(e.dataTransfer.files))}}>
        <input type="file" hidden ref={input} multiple aria-label="导入样本" accept={supportedFiles}
          onChange={e=>{read(Array.from(e.target.files));e.target.value=''}}/>
        {reading?<div className="wl-actions"><strong role="status">{reading}</strong>
          <button className="wl-link" onClick={()=>{reader.current?.abort();reader.current=null;setReading('')}}>取消读取</button></div>:
          <><button className="wl-outline" onClick={()=>input.current.click()}>导入样本</button>
            <span> 或拖入文件 · </span><button className="wl-link" aria-expanded={!!draft.pasting} onClick={()=>apply({pasting:!draft.pasting})}>
              {draft.pasting?'收起粘贴':'粘贴正文'}</button>
            <small>支持多选和追加 · Word、PDF、TXT、Markdown、RTF · 仅留在本次草稿</small></>}
        {draft.pasting&&<><textarea value={pasteText} disabled={busy} aria-label="本次粘贴正文" placeholder="每次粘贴一篇，请先去掉隐私信息。"
          onChange={e=>apply({pasteText:e.target.value})}/>
          <button className="wl-outline" disabled={!pasteText.trim()||busy} onClick={addPaste}>添加到本次</button></>}
      </div>
      <div className="wl-auto-list">
        {samples.map((s,i)=>{
          const excluded=omitted.find(item=>item.index===i)
          return <div className="wl-row" key={s.id}>
            <span>{i+1}. {s.title}<small>{excluded?'不发送 · '+excluded.reason:s.origin+' · '+chars(s.text.length)}</small></span>
            <button className="wl-link" disabled={busy} aria-label={'移除 '+s.title} onClick={()=>remove(s.id)}>移除</button>
          </div>
        })}
        {issues.map(item=><div className="wl-row" key={item.id}>
          <span>{item.filename}<small className="wl-warn">未导入 · {item.detail}</small></span>
          <button className="wl-link" disabled={busy} onClick={()=>apply({issues:issues.filter(r=>r.id!==item.id)})}>忽略</button>
        </div>)}
      </div>
    </>}
    <div className="wl-summary">
      <div className="wl-row"><strong>{genre} · 纳入 {groups} 份 · {chars(inventory.chars)} · 预计 {groups} 个独立组</strong>
        {check&&<button className="wl-link" disabled={!cap||busy} onClick={()=>{setCap(null);reload(n=>n+1)}}>刷新模型</button>}</div>
      {!!groups&&<small>分析 {batches} 批，汇总 {Number(batches>1)} 次，独立复核 1 次。{groups<2?'仅一组，只返回候选，不会安装。':'至少两组独立依据才可能自动采用。'}</small>}
      {check&&cap?.route&&<>
        <p>{cap.route.provider} / {cap.route.model} · 推理 {cap.route.effort} · 每次最多输出 {cap.route.maxTokens} tokens</p>
        <small>按本人亲笔发送上述纳入的材料、文体和来源。授权最多 {requests} 次模型请求，可能收费，失败不自动重试。</small>
        <small>{cap.notice}</small>
        <small>{draft.reviewFirst?'已选择逐条确认，不会自动安装。':!auto&&needsConfirmation(draft,profile)?'存在需核对的偏好或既有取舍，本次仅回填候选，不自动安装。':groups<2?'单篇结果可在高级设置中审阅。':
          cap.canInstall?'证据充分时，在本机 DSH 用户目录新建「我的'+genre+'」至 skills/'+cap.name+'/，同名不覆盖，默认不附原句。':
            '本机安装不可用。如有合格写法，将提供九文件 ZIP。'}</small>
      </>}
      {showImport&&<div className="wl-row">
        <small className={inventory.blocked||cap?.error?'wl-warn':''}>{!auto&&(reason||'逐条确认请用高级设置。重启后进度丢失。')}</small>
        {!auto?<button className="wl-primary" disabled={busy||!!reason} onClick={()=>invoke('start')}>一键生成</button>:
          <button className="wl-link" disabled={busy} onClick={()=>change({})}>重新分析</button>}
      </div>}
    </div>
    {auto&&(!busy||auto.state==='unknown')&&<button className="wl-link" onClick={()=>protect(auto.state==='unknown'?
      '原任务是否发送或安装尚未核实。放弃核对后仍可能计费，请检查账单和原命令。清空本次草稿吗？':
      '清空本次草稿并重新开始？已安装的技能保留。',()=>setDraft(draft.shelved?{...quickDraft(genre),shelved:draft.shelved}:null))}>另建 Skill</button>}
  </section>
}
