import {singleSnapshot} from './analysis-protocol.js'
import {requireAnalysisSession} from './skill-analysis.js'
import {receiveReply} from './skill-draft.js'
import {createAutoClient} from './auto-client.js'

const api='/api/write-like-yourself/analysis/'
const count=value=>Number.isSafeInteger(value)&&value>=0?value:null
const text=value=>typeof value==='string'&&!!value.trim()
const unavailable='无法确认 DSH 模型或权限。请检查当前会话和插件版本，或继续手动分析。'
const unknown='未收到完整回执，本次是否计费未知。请先核对 DSH 用量。'

// The editing window owns requests, not the currently visible tab. Nothing here
// is saved in localStorage, sent to a chat or added to the skill specification.
export function createAnalysisClient(request=(...args)=>fetch(...args)){
  let windowId
  const jobs=new Map()
  const auto=createAutoClient(post)

  async function post(action,sessionId,data,signal){
    if(sessionId!==null&&!text(sessionId))throw Error(unavailable)
    windowId??=crypto.randomUUID()
    const response=await request(api+action,{
      method:'POST',credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',signal,
      headers:{'Content-Type':'application/json','X-WLY-Action':'analysis-v1','X-WLY-Window':windowId},
      body:JSON.stringify({sessionId,...data})
    })
    const body=await response.json()
    if(action.startsWith('auto-')&&(response.ok||body?.state==='error'))return body
    if(!response.ok||body?.error){
      return {error:text(body?.error)?body.error:action==='jobs'?unknown:unavailable,
        code:text(body?.code)?body.code:'',usage:body?.usage}
    }
    return body
  }

  async function capabilities(sessionId,signal){
    try{
      const result=await post('capabilities',sessionId,{},signal||AbortSignal.timeout(16000))
      if(result?.error)return result
      const {route,notice}=result
      if(text(route?.provider)&&text(route.model)&&text(route.effort)&&count(route.maxTokens)&&text(notice)){
        const {provider,model,effort,maxTokens}=route
        return {route:{provider,model,effort,maxTokens},notice}
      }
    }catch{}
    return {error:unavailable}
  }

  function cancel(sessionId){
    const job=jobs.get(sessionId)
    if(!job)return
    jobs.delete(sessionId)
    job.controller.abort()
    // Refuse late results immediately, even if the host cannot acknowledge stop.
    job.update(d=>({...d,direct:{...job.receipt,state:'cancelled'}}))
    stopHost(job)
  }

  function stopHost({sessionId,analysisId}){
    post('cancel',sessionId,{analysisId},AbortSignal.timeout(8000)).catch(()=>{})
  }

  function sync(drafts,profile){
    auto.sync(drafts,profile)
    for(const [key,job] of jobs)if(!job.current(drafts.get(key)))cancel(key)
  }

  async function run(sessionId,draft,scope,route,setDraft){
    if(jobs.has(sessionId)||draft.direct||draft.received.length||draft.inbox.trim())return
    const {plan}=scope
    const current=d=>d?.analysisSession===draft.analysisSession&&d.allowAnalysis===true&&
      d.mode==='mine'&&d.genre===plan.genre&&d.authorId===''&&plan.current
    if(!current(draft))return
    const update=apply=>setDraft(d=>current(d)?apply(d):d)
    const receipt={route,analysisId:plan.analysisId}
    let snapshot
    try{
      requireAnalysisSession(draft.analysisSession,plan)
      snapshot=singleSnapshot(scope)
    }catch{
      update(d=>({...d,direct:{...receipt,state:'error',error:'选材或授权已变化，请返回选材。'}}))
      return
    }
    const controller=new AbortController()
    const job={sessionId,analysisId:plan.analysisId,current,update,controller,receipt}
    jobs.set(sessionId,job)
    update(d=>({...d,direct:{...receipt,state:'running'}}))
    const timer=setTimeout(()=>controller.abort(),95000)
    let result
    try{
      result=await post('jobs',sessionId,{route,snapshot,consent:true},controller.signal)
      controller.signal.throwIfAborted()
    }catch{
      result={error:unknown}
      if(jobs.get(sessionId)===job)stopHost(job)
    }finally{clearTimeout(timer)}
    if(jobs.get(sessionId)!==job)return
    jobs.delete(sessionId)
    update(d=>{
      const usage={...receipt,totalTokens:count(result?.usage?.totalTokens)}
      const failed=error=>({...d,direct:{...usage,state:'error',error,code:result?.code}})
      if(result?.error)return failed(result.error)
      if(result?.finish!=='stop'||!Array.isArray(result.reply?.candidates)||
        result.reply.candidates.length>1)return failed(unknown)
      try{
        // Use the original batch identity, but merge into the *latest* rows.
        // The synthetic inbox must never reappear when undoing the import.
        const delta=receiveReply({...d,batch:0,inbox:JSON.stringify(result.reply)},plan)
        const added=delta.rows.length-d.rows.length
        return {...d,rows:delta.rows,received:delta.received,
          undo:{...delta.undo,inbox:d.inbox,batch:d.batch},
          direct:{...usage,state:'done',added}}
      }catch{return failed('回执与当前任务、批次或证据不符，未导入候选。')}
    })
  }

  return {capabilities,run,cancel,sync,auto}
}
