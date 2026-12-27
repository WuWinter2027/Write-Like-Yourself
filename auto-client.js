import {autoSnapshot,autoRequestCount,maxBatchCandidates,maxSummaryCandidates} from './auto-analysis.js'
import {sampleScope,withSources,receiveReply,previewDraft} from './skill-draft.js'
import {requireAnalysisSession} from './skill-analysis.js'
import {checkedName} from './skill-kit.js'

const unavailable='未能核对模型或本机权限。请刷新模型，或在高级设置中使用手动流程。'
const failed='未收到完整回执。请先核对进度及 DSH 账单，避免重复提交。'
const valid=s=>typeof s==='string'&&s.trim()
const pause=()=>new Promise(resolve=>setTimeout(resolve,450))
const conflict=(profile,genre)=>profile.rules.some(r=>
  [genre,'通用'].includes(r.genre)&&(!r.enabled||/避免|不得|不要|禁止|不宜|严禁|不使用|不能|拒绝/u.test(r.text)))
export const needsConfirmation=(draft,profile)=>!!(draft.reviewFirst||draft.needsReview||
  draft.rows.length||conflict(profile,draft.genre))

// Only host screening decisions can promote validated candidates. No model
// response can set its own status. Rejection/opt-out stays local to the editor.
export function mergeAutoResult(draft,scope,result,profile){
  const {plan}=scope
  const {reply,adopted,reasons,batchReplies,batchCounts,diagnostics}=result
  const batch=plan.batches.length===1?0:plan.batches.length
  const invalid=()=>{throw Error('原批次候选与已校验清单不一致。')}
  if(!Array.isArray(reply?.candidates)||reply.candidates.length>(batch?maxSummaryCandidates:maxBatchCandidates))invalid()
  if(batchCounts!=null&&(!Array.isArray(batchCounts)||batchCounts.length!==plan.batches.length||
    batchCounts.some(n=>!Number.isSafeInteger(n)||n<0||n>maxBatchCandidates)))invalid()
  // Older hosts omitted the breakdown. Counts explain the result but never
  // serve as proof of adoption, even if every observation was eligible.
  if(diagnostics!==undefined){
    if(!batchCounts||!Array.isArray(diagnostics)||diagnostics.length!==batchCounts.length)invalid()
    for(const [i,row] of diagnostics.entries()){
      if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==3||
        !['total','withheld','eligible'].every(k=>Object.hasOwn(row,k)&&Number.isSafeInteger(row[k])&&row[k]>=0)||
        row.total!==batchCounts[i]||row.withheld+row.eligible>row.total)invalid()
    }
  }
  const omittedCount=result.omittedCount===undefined?0:result.omittedCount
  if(!Number.isSafeInteger(omittedCount)||omittedCount<0||
    reply.candidates.length+omittedCount>(batch?maxSummaryCandidates:maxBatchCandidates))invalid()
  if(!batch&&batchCounts&&batchCounts[0]!==reply.candidates.length+omittedCount)invalid()
  if(omittedCount&&batchReplies!==undefined)invalid()
  // Verify every batch on a temporary draft. Publish no partial changes if
  // any batch or the final empty summary belongs to another task.
  if(batch&&reply?.candidates?.length===0&&Array.isArray(batchReplies)){
    if(batchReplies.length!==batch||!Array.isArray(adopted)||adopted.length)invalid()
    let temp=draft
    const pending=[],counts=[]
    for(let i=0;i<batch;i++){
      const item=batchReplies[i]
      if(!Array.isArray(item?.candidates)||item.candidates.length>maxBatchCandidates)invalid()
      const delta=receiveReply({...temp,batch:i,inbox:JSON.stringify(item)},plan)
      if(batchCounts&&batchCounts[i]!==item.candidates.length)invalid()
      counts.push(item.candidates.length)
      pending.push(...delta.rows.slice(0,delta.rows.length-temp.rows.length))
      temp={...temp,rows:delta.rows,received:delta.received}
    }
    const summary=receiveReply({...temp,batch,inbox:JSON.stringify(reply)},plan)
    return {...draft,rows:[...pending,...draft.rows],received:summary.received,batch,undo:null,
      auto:{...draft.auto,state:'review',added:pending.length,adopted:0,reasons:[],
        batchCounts:counts,diagnostics,emptySummary:true,batchPending:pending.length}}
  }
  const delta=receiveReply({...draft,batch,inbox:JSON.stringify(reply)},plan)
  const added=delta.rows.length-draft.rows.length
  if(added!==reply.candidates.length||!Array.isArray(adopted)||new Set(adopted).size!==adopted.length||
    adopted.some(i=>!Number.isInteger(i)||i<0||i>=added))throw Error('候选与筛选清单不一致，请手动审阅。')
  const review=needsConfirmation(draft,profile)
  const selected=review?[]:adopted
  const rows=delta.rows.map((row,i)=>selected.includes(i)?{...row,status:'auto'}:row)
  const notes=Array.isArray(reasons)?reasons.filter(valid):[]
  if(review&&adopted.length)notes.push('已启用逐条确认，或当前存在需核对的偏好和取舍。请在高级设置中审阅。')
  return {...draft,rows,received:delta.received,batch,undo:null,
    auto:{...draft.auto,state:'review',added,adopted:selected.length,reasons:notes,review,
      batchCounts,diagnostics,omittedCount,emptySummary:!!batch&&!added&&!omittedCount}}
}

export function createAutoClient(post){
  const jobs=new Map()
  // After a recoverable failure the host still holds the input. Keep only
  // its opaque id so discarding the draft also releases that copy.
  const retained=new Map()
  const send=(action,sid,body,signal)=>post('auto-'+action,sid,body,
    signal?AbortSignal.any([signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(16000))
  async function capabilities(sessionId,genre){
    try{
      const cap=await send('capabilities',sessionId,{genre})
      if(valid(cap.error))return {error:cap.error}
      const {route,name,notice,canInstall}=cap
      if(valid(route?.provider)&&valid(route.model)&&valid(route.effort)&&Number.isInteger(route.maxTokens)&&
        route.maxTokens>0&&valid(notice)&&checkedName(name)===name&&typeof canInstall==='boolean')
        return {route,name,notice,canInstall}
    }catch{}
    return {error:unavailable}
  }

  function release(id,analysisId){
    retained.delete(id)
    send('cancel',id,{analysisId}).catch(()=>{})
  }

  function cancel(id){
    const job=jobs.get(id)
    if(!job||job.writing)return
    jobs.delete(id)
    job.controller.abort()
    job.update({state:'cancelled',step:'已停止接收，已发出的正文无法撤回，仍可能计费。'})
    release(id,job.analysisId)
  }

  function sync(drafts,profile){
    for(const [id,analysisId] of retained){
      if(drafts.get(id)?.auto?.analysisId!==analysisId)release(id,analysisId)
    }
    for(const [id,job] of jobs){
      const next=drafts.get(id)
      if(!job.current(next))cancel(id)
      else{job.latest=next;job.profile=profile}
    }
  }

  async function run({sessionId:id,draft,profile,cap,inventory,setDraft,hasCommand},action='start'){
    if(jobs.has(id)||draft.mode!=='mine'||!draft.quick)return
    let doc=draft
    const fresh=action==='start'
    if(fresh){
      if(draft.auto||draft.pasteText?.trim()||draft.received.length||draft.inbox.trim()||draft.placed.length||draft.sent.length||
        draft.direct||draft.baseline||draft.citation.trim()||draft.editing||draft.keepExcerpts||draft.positions.length||draft.saved||
        !cap?.route||!inventory?.requests||inventory.blocked)return
      doc=withSources(draft,{allowAnalysis:true})
      doc.autoSelection=inventory.samples.map(s=>s.id)
      doc.manualName=cap.name
      doc.label='我的'+draft.genre
      doc.profileVersion=1
      doc.needsReview=needsConfirmation(draft,profile)
    }
    const scope=sampleScope(doc,profile)
    const plan=scope.plan
    const previous=doc.auto
    if(!fresh&&!(action==='resume'&&previous?.state==='error'&&previous.retryable||
        action==='status'&&previous?.state==='unknown'||action==='install'&&previous?.state==='conflict'&&cap?.canInstall))return
    if(!plan?.current||!doc.allowAnalysis||(!fresh&&previous?.analysisId!==plan.analysisId)){
      setDraft({...draft,autoError:'选材或授权已变化，请重新核对。'})
      return
    }
    const {analysisId}=plan
    const route=fresh?cap.route:previous.route
    const budget=fresh?inventory.requests:previous.budget+Number(action==='resume')
    const name=fresh||action==='install'?cap.name:previous.name
    const controller=new AbortController()
    const current=d=>d?.analysisSession===doc.analysisSession&&d?.auto?.analysisId===analysisId&&
      d.quick&&d.allowAnalysis&&d.mode==='mine'&&d.genre===plan.genre&&plan.current
    const patch=delta=>setDraft(d=>current(d)?{...d,...delta}:d)
    const update=info=>setDraft(d=>current(d)?{...d,auto:{...d.auto,...info}}:d)
    const job={analysisId,controller,current,update,profile,latest:doc,writing:!!previous?.writePending}
    const active=()=>jobs.get(id)===job&&current(job.latest)
    const request=(op,body={analysisId})=>send(op,id,body,controller.signal)
    let snapshot
    try{
      requireAnalysisSession(doc.analysisSession,plan)
      if(fresh){
        snapshot=autoSnapshot(scope)
        const n=plan.batches.length
        if(n!==inventory.batches||budget!==autoRequestCount(n))throw Error()
      }
    }catch{
      setDraft({...doc,autoError:'材料或请求次数与预估不符，未发送。请重新核对。'})
      return
    }
    let auto={completed:0,total:budget,canInstall:cap?.canInstall,...previous,
      analysisId,route,budget,name,state:job.writing?'writing':'running',step:fresh?'正在提交分析任务':'正在核对任务',error:'',retryable:false}
    // These counters are cumulative host receipts. Do not add the same tokens
    // on every poll or mistake a denied retry for another model request.
    const progress=result=>{
      const delta={}
      for(const key of ['completed','total','budget','attempts','step','usage'])
        if(result?.[key]!=null)delta[key]=result[key]
      auto={...auto,...delta}
      return delta
    }
    doc={...doc,auto,autoError:''}
    job.latest=doc
    retained.delete(id)
    jobs.set(id,job)
    setDraft(doc)
    try{
      const installed=async receipt=>{
        if(!receipt||receipt.name!==name)throw Error()
        const seen=await hasCommand(name)
        if(active())patch({saved:{active:seen??receipt.active===true},
          auto:{...doc.auto,...auto,state:'installed',writePending:false,step:'文件已写入'}})
      }
      let result
      if(fresh)result=await request('start',{route,snapshot,consent:true,name,budget})
      else if(action==='resume'){
        result=await request('resume',{analysisId,consent:true,route,budget})
        if(!active())return
        if(!result?.state&&['RATE_LIMIT','BUSY'].includes(result?.code)){
          retained.set(id,analysisId)
          update({...previous,error:result.error,code:result.code})
          return
        }
      }
      else if(action==='status')result=await request('status')
      if(action!=='install'){
        while(active()&&result?.state==='running'){
          update(progress(result))
          await pause()
          if(!active())return
          result=await request('status')
        }
        if(!active())return
        update(progress(result))
        if(result?.state==='installed')return await installed(result.receipt)
        if(job.writing){
          update({state:'unknown',error:'尚未核实安装结果，请核对原任务或在 DSH 检查命令。不会重复写入。'})
          return
        }
        if(result?.state!=='done'){
          if(result?.retryable)retained.set(id,analysisId)
          update({state:result?.state==='cancelled'?'cancelled':'error',
            error:result?.error||failed,code:result?.code,retryable:result?.retryable===true})
          return
        }
        if(!doc.received.length){
          try{
            doc=mergeAutoResult({...job.latest,auto},scope,result,job.profile)
          }catch{
            update({state:'error',error:'任务、证据或自动采用清单未通过校验，本次不安装。',usage:result.usage})
            return
          }
          if(doc.auto.adopted)doc.auto={...doc.auto,state:'running',step:'正在核对可安装内容'}
          patch({rows:doc.rows,received:doc.received,batch:doc.batch,auto:doc.auto,undo:null})
          if(!doc.auto.adopted)return
        }
      }
      if(!active())return
      let preview
      try{
        doc={...doc,manualName:name}
        preview=previewDraft(doc,scope)
        if(!doc.auto.adopted||preview.spec.traits.length!==doc.auto.adopted)throw Error('待安装规则与采用清单不一致。')
      }catch(e){
        update({state:'review',error:e.message})
        return
      }
      patch({preview,manualName:name})
      if(!doc.auto.canInstall||!preview.canCreate){
        update({state:'export',step:'本机安装不可用，已生成九文件预览。'})
        return
      }
      if(await hasCommand(name)){
        update({state:'conflict',error:'同名命令已存在。可改名安装，无需重复分析。'})
        return
      }
      if(!active())return
      requireAnalysisSession(job.latest.analysisSession,plan)
      if(job.latest.needsReview||job.latest.reviewFirst||conflict(job.profile,plan.genre)){
        update({state:'review',error:'当前偏好需要核对，请进入高级设置逐条审阅。'})
        return
      }
      job.writing=true
      update({state:'writing',step:'正在写入并核对九个文件'})
      const saved=await request('install',{analysisId,spec:preview.spec})
      if(saved?.error){
        update({state:/CONFLICT|EXISTS/.test(saved.code)?'conflict':'export',error:saved.error})
        return
      }
      await installed(saved)
    }catch{
      if(active()){
        if(!job.writing)retained.set(id,analysisId)
        update({state:'unknown',writePending:job.writing,error:job.writing?'尚未核实安装结果，请先核对原命令。':failed})
      }
    }finally{if(jobs.get(id)===job)jobs.delete(id)}
  }
  return {capabilities,run,cancel,sync}
}
