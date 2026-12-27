import {isDeepStrictEqual} from 'node:util'
import {base,sessionIdOK,validId,keys,reply,Problem,deny,invalid,changed,
  modelError,stopped,trusted,bodyOf,select,routeOf,same,prepare,runModel} from './analysis-service.js'
import {prepareAuto,autoRequest,autoReceipt,autoResult} from './auto-analysis.js'
import {genres,maxSkillPayload} from './skill-model.js'
import {skillSpec} from './skill-kit.js'
import {defaultName,availableName,saveUserSkill,refreshCommand} from './skill-store.js'

const notice='选中正文、匿名段号、分析要求和候选会交给此模型。独立复核会另发一次请求，再次发送已授权的部分或全部正文。按该路由计费，失败也可能计费。请先脱敏。DSH 可能附带插件名和版本。WLY 不写入聊天。宿主只在内存处理，成功或取消即释放样本，可重试的失败与结果保留约 15 分钟。刷新后无法恢复。已发内容无法撤回，留存和费用以服务商政策和账单为准。'
const busy=()=>{throw new Problem(429,'BUSY','请等待当前任务结束或稍后再试。')}
const conflict=()=>{throw new Problem(409,'CONFLICT','命令或目录已存在，请重新核对新命令名。已保留分析结果，无需重新调用模型。')}
const duplicate=()=>{throw new Problem(409,'DUPLICATE','本轮已提交或停止，请核对原任务进度。')}
const ttl=15*60000
const lookup=['sessionId','analysisId']
const actions=['capabilities','start','status','cancel','resume','install']
function release(job){
  delete job.plan
  delete job.receipts
}
function cancel(job){
  if(job.receipt||job.installing)return
  job.controller?.abort()
  release(job)
  delete job.result
  delete job.profile
  job.state='cancelled'
  job.step='已停止，已发送的内容和费用无法撤回。'
  job.retryable=false
}
function status(job){
  const {state,step,completed,total,usage,attempts,budget,error,code,retryable,receipt,result}=job
  return reply({state:job.installing?'running':state,step,completed,total,usage,attempts,budget,error,code,retryable,receipt,...result})
}
function finalize(job){
  const {reply,adopted,review,omitted,diagnostics}=autoResult(job.plan,job.receipts)
  const held=new Map(review.map(r=>[r.index,r.reason]))
  const indices=reply.candidates.flatMap((_,i)=>held.has(i)?[]:[i])
  if(indices.length!==adopted.length)throw new Problem(422,'SCREEN','筛选结果不一致，请进入高级设置。')
  const genre=job.genre
  if(adopted.length)job.profile=skillSpec({name:job.name,label:'我的'+genre,genre,mode:'personal',
    evidenceIndex:job.plan.evidenceIndex,traits:adopted,keepExcerpts:false,profileVersion:1})
  const batches=job.receipts.slice(0,job.plan.batches.length)
  const batchCounts=batches.map(batch=>batch.candidates.length)
  job.result={reply,adopted:indices,batchCounts,diagnostics,
    omittedCount:omitted.length,
    reasons:[...reply.candidates.map((r,i)=>r.dimension+' · '+(held.get(i)||'独立语义复核及多组依据通过筛选')),
      ...omitted.map(r=>r.id+' · '+r.reason)]}
  // An empty synthesis must remain empty. Preserve batch observations under
  // their original identity for separate, manual review. Never promote them.
  if(batches.length>1&&!reply.candidates.length&&!omitted.length){
    job.result.batchReplies=batches.map(({analysisId,batchId,authorId,candidates})=>({
      analysisId,batchId,authorId,candidates:candidates.map(({sources,...trait})=>trait)
    }))
  }
  job.step=adopted.length?'筛选完成，已核对写法和依据':'分析完成，暂未找到足够稳定的个人写法'
  job.state='done'
  release(job)
}

// Every attempt is tied to the same immutable selection, window and in-memory
// plan. A poll is read-only. Neither a lost poll nor a failed install pays for
// another model call. Successful inputs are never resubmitted on resume.
export function autoRoutes(ctx,{root,invalidate,timeout=120000,now=Date.now}={}){
  const panels=new Map(),jobs=new Map(),starts=[]
  const owner=new AbortController()
  let loginEpoch=0
  function revokeAccount(){
    loginEpoch++
    for(const [key,p] of panels)if(p.route.provider==='deepseek-account')panels.delete(key)
    for(const job of jobs.values())if(job.route?.provider==='deepseek-account'){
      if(job.installing)job.controller.abort()
      else cancel(job)
    }
  }
  ctx.on?.('deepseek-account/signed-out',revokeAccount)
  ctx.on?.('deepseek-account/session-expired',revokeAccount)
  function expire(){
    const t=now()
    for(const [k,p] of panels)if(p.expires<=t)panels.delete(k)
    for(const [k,j] of jobs)if(j.state!=='running'&&!j.installing&&j.expires<=t)jobs.delete(k)
    while(starts.length && starts[0]<=t-60000)starts.shift()
  }
  const cleaner=setInterval(expire,30000)
  cleaner.unref()
  function dispose(){
    clearInterval(cleaner)
    owner.abort()
    for(const job of jobs.values())cancel(job)
    panels.clear()
    jobs.clear()
  }
  function capacity(key){
    const active=[...jobs.values()].filter(j=>j.state==='running')
    if(active.some(j=>j.key===key)||active.length>=3||starts.length>=8)busy()
  }
  function assertModel(job){
    if(!same(select(ctx,job.id),job.selected))changed()
  }
  // DSH mounts filesystem skills in the current agent's registry layer.
  // Read the same layer as that agent, including during name reservation.
  // A standalone sidebar has no viewing agent and uses global discovery.
  function registryFor(id){
    if(id===null)return ctx.skills
    const scope=ctx.agents.get(id)
    if(!scope)changed()
    return {list:()=>ctx.skills.list({scope}),get:name=>ctx.skills.get(name,{scope})}
  }
  async function one(job){
    const timer=AbortSignal.timeout(timeout)
    const signal=AbortSignal.any([owner.signal,job.controller.signal,timer])
    const stage={usage:{}}
    const {plan,receipts}=job
    const run=async()=>{
      assertModel(job)
      const call=await prepare(ctx,job.selected,signal,true)
      signal.throwIfAborted()
      assertModel(job)
      if(!same(routeOf(call.config),job.route))changed()
      let input
      try{input=autoRequest(plan,receipts)}
      catch(e){
        if(e.message==='待复核规则超出单次容量，请减少材料。')
          throw new Problem(422,'CONTEXT','复核规则超出当前模型容量，本步未发送。请减少样本或使用高级设置。')
        throw e
      }
      if(job.retried.has(job.completed))input.system+='\n请重新完成当前步骤。严格按字段返回，原样使用本轮身份，证据仅含有效段号，不遗漏反证，不在 JSON 外附加说明。'
      if(job.attempts>=job.budget)deny()
      job.attempts++
      const result=await runModel(call,input,signal,stage,text=>autoReceipt(text,plan,receipts))
      signal.throwIfAborted()
      assertModel(job)
      return result.reply
    }
    try{
      return await Promise.race([run(),new Promise((_,reject)=>{
        if(signal.aborted)reject(stopped())
        else signal.addEventListener('abort',()=>reject(stopped()),{once:true})
      })])
    }catch(e){
      if(timer.aborted)throw modelError({code:'TIMEOUT'})
      throw e
    }finally{
      if(stage.log)stage.log.length=0
      for(const [key,n] of Object.entries(stage.usage))job.usage[key]=(job.usage[key]||0)+n
    }
  }
  async function processJob(job){
    job.state='running'
    job.retryable=false
    delete job.code
    delete job.error
    starts.push(now())
    try{
      while(job.completed<job.total){
        const batches=job.plan.batches
        job.step=job.completed<batches.length?'正在分析第 '+(job.completed+1)+' / '+batches.length+' 批':
          job.completed===job.total-1?'正在独立复核写法与原文依据':'正在汇总各批写法与反证'
        const receipt=await one(job)
        job.controller.signal.throwIfAborted()
        job.receipts.push(receipt)
        job.completed++
      }
      finalize(job)
    }catch(e){
      if(job.controller.signal.aborted||owner.signal.aborted)return
      const problem=e instanceof Problem?e:modelError(e)
      job.state='error'
      job.code=problem.code
      job.step=job.step.replace('正在','未完成')
      job.error=problem.message+' 上次请求的实际费用请核对账单。'
      job.retryable=job.completed<job.total&&!job.retried.has(job.completed)&&
        !['NO_MODEL','ROUTE_CHANGED','CONTEXT','CONTEXT_WINDOW_EXCEEDED','FORBIDDEN'].includes(problem.code)
      job.waitUntil=now()+(problem.retryAfter||0)
      if(!job.retryable)release(job)
    }finally{job.expires=now()+ttl}
  }
  async function install(job,body,panel){
    if(job.receipt)return reply(job.receipt)
    if(job.installing)busy()
    if(job.state!=='done'||!job.profile||!body.spec)deny()
    assertModel(job)
    const name=body.spec.name
    if(!job.canInstall)deny()
    // The panel can discover a conflict before the first write reaches us.
    // Accept a replacement only after a fresh, matching host preflight.
    if(name!==job.name&&(!panel?.canInstall||name!==panel.name||panel.genre!==job.genre||
        !same(panel.route,job.route)))deny()
    const expected={...job.profile,name}
    if(!isDeepStrictEqual(body.spec,expected))deny()
    if(JSON.stringify(expected).length>maxSkillPayload)throw new Problem(413,'OVERSIZE','创建请求超限，可下载 ZIP。')
    job.installing=true
    job.step='正在写入并核对九个文件'
    try{
      const registry=registryFor(job.id)
      await saveUserSkill(expected,registry,root,AbortSignal.any([owner.signal,job.controller.signal]))
      const active=await refreshCommand(registry,invalidate,name)
      job.state='installed'
      job.receipt={name,active}
      job.step=active?'文件已写入，命令已识别':'文件已写入，请重载后检查命令'
      return reply(job.receipt,201)
    }catch(e){
      job.step='安装未完成，已保留分析结果'
      if(e?.code==='EEXIST')conflict()
      throw new Problem(500,'WRITE_FAILED','写入或核对文件失败。请检查本机技能目录，或下载 ZIP。')
    }finally{job.installing=false;job.expires=now()+ttl}
  }
  async function handle(action,request){
    try{
      const window=trusted(request)
      const body=await bodyOf(request,action==='start'?11000000:action==='install'?4*maxSkillPayload:32768,
        action==='install'?maxSkillPayload:Infinity)
      if(!sessionIdOK(body?.sessionId))invalid()
      if(owner.signal.aborted)deny()
      const id=body.sessionId,key=JSON.stringify([window,id])
      expire()
      const panel=panels.get(key)
      if(action==='capabilities'){
        if(!keys(body,['sessionId','genre'])||!genres.includes(body.genre))invalid()
        if(!panel&&panels.size>=128)busy()
        const selected=select(ctx,id),epoch=loginEpoch
        const call=await prepare(ctx,selected,AbortSignal.any([owner.signal,request.signal,AbortSignal.timeout(12000)]),true)
        const route=routeOf(call.config)
        let canInstall=true,name
        try{name=await availableName(body.genre,registryFor(id),root)}
        catch{
          canInstall=false
          name=defaultName(body.genre)
        }
        if(!same(select(ctx,id),selected)||(selected.provider==='deepseek-account'&&epoch!==loginEpoch))changed()
        panels.set(key,{selected,route,genre:body.genre,canInstall,name,contextWindow:call.context?.contextWindow,expires:now()+ttl})
        return reply({route,notice,name,canInstall})
      }
      if(action==='start'){
        if(!keys(body,['sessionId','route','snapshot','consent','name','budget']))invalid()
        if(body.consent!==true||!panel||body.name!==panel.name||body.snapshot?.genre!==panel.genre)deny()
        if(!same(body.route,panel.route)||!same(select(ctx,id),panel.selected))changed()
        const token=body.snapshot.analysisId
        if(!validId(token))invalid()
        if(jobs.has(token))duplicate()
        if(jobs.size>=128||[...jobs.values()].filter(j=>j.plan).length>=8)busy()
        capacity(key)
        let input
        try{input=prepareAuto(body.snapshot,{contextWindow:panel.contextWindow,maxTokens:panel.route.maxTokens})}catch{invalid()}
        if(body.budget!==input.requests||!input.requests)deny()
        if(panel.contextWindow && input.contextBound+panel.route.maxTokens>panel.contextWindow)
          throw new Problem(422,'CONTEXT','当前模型容量不足，未发送。请减少样本或使用高级设置。')
        const job={...panel,key,id,plan:input.plan,receipts:[],controller:new AbortController(),
          budget:input.requests,total:input.requests,completed:0,attempts:0,usage:{},retried:new Set()}
        jobs.set(token,job)
        void processJob(job)
        return status(job)
      }
      if(!validId(body.analysisId))invalid()
      const job=jobs.get(body.analysisId)
      if(!job&&action==='cancel'&&panel&&keys(body,lookup)&&jobs.size<128){
        const cancelled={key,state:'cancelled',step:'已停止',completed:0,total:0,usage:{},expires:now()+ttl}
        jobs.set(body.analysisId,cancelled)
        return status(cancelled)
      }
      if(!job||job.key!==key)deny()
      if(action==='install'){
        if(!keys(body,[...lookup,'spec']))invalid()
        return await install(job,body,panel)
      }
      if(action==='resume'){
        if(!keys(body,[...lookup,'consent','route','budget']))invalid()
        if(job.state!=='error'||!job.retryable)duplicate()
        if(body.consent!==true||body.budget!==job.budget+1)deny()
        if(!same(body.route,job.route))changed()
        assertModel(job)
        if(job.waitUntil>now())throw modelError({code:'RATE_LIMIT',providerRetryAfterMs:job.waitUntil-now()})
        capacity(key)
        job.retried.add(job.completed)
        job.budget++
        void processJob(job)
      }else if(!keys(body,lookup))invalid()
      else if(action==='cancel')cancel(job)
      return status(job)
    }catch(e){
      const problem=e instanceof Problem?e:modelError(e)
      return reply({code:problem.code,error:problem.message},problem.status)
    }
  }
  const routes=actions.map(action=>({path:base+'auto-'+action,methods:['POST'],
    requestBody:'buffered',fetch:request=>handle(action,request)}))
  return {routes,dispose}
}
export function registerAuto(ctx,invalidate){
  ctx.inject?.(['connection','webServer','llm','agentDefaultModel','agents','skills'],scope=>{
    if(!scope.llm||!['127.0.0.1','::1','localhost'].includes(scope.webServer.host))return
    const service=autoRoutes(scope,{invalidate})
    scope.effect(()=>service.dispose,'wly: dispose personal analysis')
    for(const route of service.routes)scope.connection.fetch.register(route)
  })
}
