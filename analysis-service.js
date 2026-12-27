import {createHash, randomUUID} from 'node:crypto'
import {prepareSingle, validateSingle} from './analysis-protocol.js'

const base='/api/write-like-yourself/analysis/'
const notice='本次把所选正文、匿名段号和分析要求交给所示 DSH 模型，按该路由计费，失败也可能计费。DSH 可能附带插件名和版本。WLY 仅在本机宿主内存记录本次请求，结束即释放，不写入聊天。草稿留在当前窗口，刷新后丢失。服务商的记录及费用以其政策和账单为准。'
const fixtures=new Set([
  '600b18f9940b4b0bda11b416880a094897b40d7a29fea1984853175a2945f9e4',
  '39d9026b162a45b92920a15e7471f1ecc99f28f430750b14387c09e2c3b2d5ec',
  '35272c74cef076691e666ddec2c6122118d6f1e0b0e507aeb38c945806592159'
])
const sessionIdOK=id=>id===null || (typeof id==='string' && /^[\w.:-]{1,180}$/.test(id))
const windowIdOK=id=>typeof id==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
const validId=id=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id)
const keys=(obj,names)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===names.length && names.every(k=>Object.hasOwn(obj,k))
const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}})
class Problem extends Error {
  constructor(status,code,message){super(message);this.status=status;this.code=code}
}
function deny(){throw new Problem(403,'FORBIDDEN','仅支持已授权的本机 WLY 面板。')}
function invalid(){throw new Problem(400,'INVALID_REQUEST','请检查本次材料、文体与分析编号。')}
function changed(){throw new Problem(409,'ROUTE_CHANGED','模型或会话已变化，请刷新后重新核对。本次不会自动改用其他模型。')}
const failures=new Map([
  ['TRANSPORT','无法连接模型服务，请检查网络和 DSH 连接状态。'],
  ['AUTH','模型拒绝访问，请在 DSH 核对登录或 API Key。'],
  ['NO_ADAPTER','当前模型服务未就绪，请在 DSH 检查提供方。'],
  ['CONTEXT_WINDOW_EXCEEDED','请求超出模型上下文，请改用手动分批。'],
  ['INVALID_MODEL_REASONING','推理档位不受支持，请在 DSH 重新选择。'],
  ['INVALID_REQUEST','提供方无法接受本次分析请求，请核对模型能力。'],
  ['REQUEST_EXTENSION','DSH 请求扩展准备失败，未带回候选。'],
  ['SERVER','模型服务暂不可用，请稍后再试。'],
  ['MISSING_CREDENTIAL','请在 DSH 模型设置中配置该路由的 API Key。'],
  ['ACCOUNT_SIGN_IN_REQUIRED','请先在 DSH 登录账号。'],
  ['ACCOUNT_TOKEN_INVALID','登录已失效，请在 DSH 重新登录。'],
  ['ACCOUNT_QUOTA','请在 DSH 账号中核对额度。'],
  ['QUOTA','请核对当前模型提供方的额度。'],
  ['RATE_LIMIT','模型限流，请稍后再试。'],
  ['MODEL_UNSUPPORTED','请在 DSH 检查所选模型是否可用。'],
  ['CLIENT_UPGRADE_REQUIRED','当前模型需要更新 DSH。'],
  ['CONTENT_REFUSED','提供方拒绝处理本次内容，请检查材料。'],
  ['TIMEOUT','模型请求超时，请先核对消耗。']
])
function modelError(err){
  const code=failures.has(err?.code)?err.code:
    ({401:'AUTH',403:'AUTH',402:'QUOTA',429:'RATE_LIMIT'})[err?.status]||'MODEL_ERROR'
  const ms=err?.providerRetryAfterMs
  const wait=Number.isSafeInteger(ms)&&ms>0?' 至少等待 '+Math.ceil(ms/1000)+' 秒。':''
  return Object.assign(new Problem(code==='RATE_LIMIT'?429:422,code,
    (failures.get(code) || '模型服务不可用，请核对网络和 DSH 模型设置。')+wait),{retryAfter:wait?ms:0})
}
const stopped=()=>new Problem(409,'CANCELLED','已停止，已发送的内容和用量无法撤回。')
const streamError=()=>new Problem(422,'INCOMPLETE','未收到完整的正常结束回复，不导入部分内容。')
function trusted(request){
  const h=request.headers,host=h.get('host'),origin=h.get('origin'),site=h.get('sec-fetch-site')
  // Exact routes are dispatched only to DSH owner peers. Desktop validates
  // dsh-app://app then removes Origin and Sec-Fetch-Site before forwarding.
  if(request.method!=='POST' || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(host||'') ||
    (site!==null && site!=='same-origin') || (origin!==null && origin!=='http://'+host && origin!=='https://'+host) ||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h.get('content-type')||'') ||
    h.get('x-wly-action')!=='analysis-v1' || !windowIdOK(h.get('x-wly-window')))deny()
  return h.get('x-wly-window')
}
async function bodyOf(request,limit=32768,chars=Infinity){
  const tooBig=()=>{throw new Problem(413,'OVERSIZE','请求过大，请精简材料或使用手动分批。')}
  if(Number(request.headers.get('content-length'))>limit)tooBig()
  if(!request.body)invalid()
  const chunks=[]
  let size=0
  for await(const chunk of request.body){
    size+=chunk.byteLength
    if(size>limit)tooBig()
    chunks.push(chunk)
  }
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))
    if(text.length>chars)tooBig()
    return JSON.parse(text)
  }catch(e){if(e instanceof Problem)throw e;invalid()}
}
function select(ctx,id){
  // A live session belongs to the authenticated local owner. Never open a
  // session from storage, inspect conversation messages or fall back by name.
  const choice=id===null?ctx.agentDefaultModel?.currentSelection():ctx.agents?.get(id)?.model?.current()
  if(!choice?.provider||!choice?.model)throw new Problem(409,'NO_MODEL',id===null?
    '请在 DSH 选择默认模型。':'请先载入此会话并选择模型，或从侧栏单独核对默认模型。')
  return {provider:choice.provider,model:choice.model,reasoningEffort:choice.reasoningEffort}
}
const routeOf=({provider,model,reasoningEffort,maxTokens})=>({provider,model,effort:reasoningEffort??'default',maxTokens})
const same=(a,b)=>keys(a,Object.keys(b))&&Object.keys(b).every(k=>a[k]===b[k])
async function prepare(ctx,selection,signal,auto=false){
  const {provider,model,reasoningEffort}=selection
  // One short candidate. Honour explicit session settings. When unset choose
  // the adapter's lowest effort and display the resolved choice before consent.
  const maxTokens=auto?(reasoningEffort && reasoningEffort!=='off'?8192:4096):(reasoningEffort && reasoningEffort!=='off'?4096:1600)
  const call=await ctx.llm.prepareCall({provider,model,maxTokens},
    signal,(controls,info)=>{
      const effort=reasoningEffort??info.reasoning?.efforts?.[0]?.id
      return effort?{...controls,reasoningEffort:effort}:controls
    })
  if(call.config.provider!==provider||call.config.model!==model||
    (reasoningEffort&&call.config.reasoningEffort!==reasoningEffort))changed()
  return call
}
function usageOf(usage){
  const result={}
  for(const k of ['totalTokens','inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','reasoningTokens']){
    if(Number.isSafeInteger(usage?.[k]) && usage[k]>=0)result[k]=usage[k]
  }
  return result
}
// Request-scoped auxiliary session log. Build the actual dispatch exclusively
// from the event. Never attach the parent chat's sessionId or store reasoning.
// Validators can mention a model-supplied position or task id. Only a fixed
// category may cross this boundary, never the exception or original reply.
function invalidReply(error){
  const message=error?.message
  const category=[
    [/^(?:汇总依据|汇总证据)/u,'汇总中的写法、依据或反证与分批结果不符'],
    [/^(?:证据位置|样本规则须有|同一位置|单批候选每类依据)/u,'候选的依据或反证段号无效'],
    [/^(?:分析任务不符|作者编号不符|批次不符|候选项(?:来自|的作者|的批次))/u,'任务、作者或批次不符'],
    [/^(?:需要且仅接受|单篇分析须返回|未找到一份完整|JSON 格式|分析(?:回执有|结果含)重复字段)/u,'回复格式不完整或字段重复']
  ].find(([pattern])=>pattern.test(message))?.[1]??'候选字段或数量未通过校验'
  return new Problem(422,'INVALID_REPLY',category+'，本次回复未导入。')
}
async function runSingle(call,input,signal,job,validate=validateSingle){
  const {system,requestText,plan}=input
  if(call.context && Buffer.byteLength(system+requestText)+256+call.config.maxTokens>call.context.contextWindow)
    throw new Problem(422,'CONTEXT','当前模型容量不足，未发送，请使用手动分批。')
  const message=Object.freeze({id:randomUUID(),role:'user',source:Object.freeze({kind:'user'}),
    content:Object.freeze([Object.freeze({type:'text',text:requestText})])})
  const event=Object.freeze({seq:1,time:Date.now(),type:'wly/analysis-request',
    data:Object.freeze({...call.config,system,messages:Object.freeze([message]),purpose:'wly-style-analysis'})})
  job.log=[event]
  let text='',finished=false,parts=0
  try{
    signal.throwIfAborted()
    for await(const part of call.stream({...job.log[0].data,signal})){
      signal.throwIfAborted()
      if(finished)throw streamError()
      switch(part.type){
        case 'text-delta':
          if(typeof part.text!=='string'||text.length+part.text.length>32768)throw streamError()
          text+=part.text
          parts++
          break
        case 'block-start': case 'block-end':
          if(!['text','reasoning'].includes(part.blockType??part.block?.type))throw streamError()
          break
        case 'reasoning-delta':break
        case 'usage':job.usage=usageOf(part.usage);break
        case 'finish':
          if(part.reason?.kind==='error')throw modelError(part.reason.failure)
          if(part.reason?.kind!=='stop')throw streamError()
          finished=true
          break
        default:throw streamError()
      }
    }
    signal.throwIfAborted()
    if(!finished||!text.trim())throw streamError()
    let reply
    try{reply=validate(text,plan)}
    catch(error){throw invalidReply(error)}
    return {reply,usage:job.usage,finish:'stop',parts}
  }finally{job.log.length=0}
}
export {base,notice,sessionIdOK,validId,keys,reply,Problem,deny,invalid,changed,
  modelError,stopped,trusted,bodyOf,select,routeOf,same,prepare,runSingle as runModel}
export function analysisRoutes(ctx,{timeout=80000,now=Date.now}={}){
  const panels=new Map(),calls=new Map(),attempts=[]
  const owner=new AbortController()
  const ttl=15*60*1000
  function expire(){
    const t=now()
    for(const [k,panel] of panels)if(panel.expires<t)panels.delete(k)
    for(const [k,job] of calls)if(job.expires<t&&!job.active)calls.delete(k)
    while(attempts.length&&attempts[0]<=t-60000)attempts.shift()
  }
  function dispose(){owner.abort();panels.clear();calls.clear()}
  async function handle(action,request){
    let job,signal,timer
    try{
      const window=trusted(request)
      const body=await bodyOf(request)
      if(!sessionIdOK(body?.sessionId))invalid()
      const id=body.sessionId, key=JSON.stringify([window,id])
      expire()
      if(action==='cancel'){
        if(!keys(body,['sessionId','analysisId'])||!validId(body.analysisId))invalid()
        const target=calls.get(body.analysisId)
        if(target?.key!==key && (target||!panels.has(key)))deny()
        if(target)target.controller.abort()
        else if(calls.size<512)calls.set(body.analysisId,{key,controller:new AbortController(),expires:now()+ttl})
        return reply({cancelled:true})
      }
      if(action==='capabilities'){
        if(!keys(body,['sessionId']))invalid()
        if(panels.size>=128&&!panels.has(key))deny()
        const selected=select(ctx,id)
        const call=await prepare(ctx,selected,AbortSignal.any([owner.signal,request.signal,AbortSignal.timeout(12000)]))
        if(!same(select(ctx,id),selected))changed()
        const route=routeOf(call.config)
        panels.set(key,{route,selected,expires:now()+ttl})
        return reply({route,notice})
      }
      if(body.consent!==true)deny()
      if(!keys(body,['sessionId','route','snapshot','consent']))invalid()
      const panel=panels.get(key)
      if(!panel)deny()
      if(!same(body.route,panel.route)||!same(select(ctx,id),panel.selected))changed()
      const snapshot=body.snapshot
      let input
      try{input=prepareSingle(snapshot)}catch{invalid()}
      const digest=createHash('sha256').update(snapshot.text.trim().replaceAll('\r\n','\n')).digest('hex')
      if(snapshot.genre!=='课程论文'||!fixtures.has(digest))
        throw new Problem(403,'TEST_ONLY','桌面联调只接受项目内三篇虚构课程论文中的一篇。其他材料请走手动流程。')
      if(calls.has(snapshot.analysisId))throw new Problem(409,'DUPLICATE','本次分析已提交或已停止，不重复计费。请核对原任务。')
      if(calls.size>=512||attempts.length>=6||Array.from(calls.values()).some(j=>j.active&&j.key===key))
        throw new Problem(429,'BUSY','请等待当前分析结束或稍后再试。')
      attempts.push(now())
      job={key,controller:new AbortController(),usage:{},active:true,expires:now()+ttl}
      calls.set(snapshot.analysisId,job)
      timer=AbortSignal.timeout(timeout)
      signal=AbortSignal.any([owner.signal,request.signal,job.controller.signal,timer])
      const run=async()=>{
        const call=await prepare(ctx,panel.selected,signal)
        signal.throwIfAborted()
        if(!same(routeOf(call.config),panel.route)||!same(select(ctx,id),panel.selected))changed()
        const result=await runSingle(call,input,signal,job)
        signal.throwIfAborted()
        if(!same(select(ctx,id),panel.selected))changed()
        return result
      }
      const result=await Promise.race([run(),new Promise((_,reject)=>{
        if(signal.aborted)reject(stopped())
        else signal.addEventListener('abort',()=>reject(stopped()),{once:true})
      })])
      signal.throwIfAborted()
      return reply(result)
    }catch(e){
      const problem=timer?.aborted?modelError({code:'TIMEOUT'}):signal?.aborted?stopped():e instanceof Problem?e:modelError(e)
      return reply({code:problem.code,error:problem.message,...(job?{usage:job.usage}:{})},problem.status)
    }finally{
      if(job){job.active=false;if(job.log)job.log.length=0}
    }
  }
  const routes=['capabilities','jobs','cancel'].map(action=>({path:base+action,methods:['POST'],
    // The DSH 0.3 bridge closes unread streams before error responses reach
    // the panel. Buffer in the host bridge and still enforce our byte limit.
    requestBody:'buffered',fetch:req=>handle(action,req)}))
  return {routes,dispose}
}
export function registerAnalysis(ctx){
  ctx.inject?.(['connection','webServer','llm','agentDefaultModel','agents'],scope=>{
    if(!scope.llm || !['127.0.0.1','::1','localhost'].includes(scope.webServer.host))return
    const service=analysisRoutes(scope)
    scope.effect(()=>service.dispose,'wly: dispose local analysis')
    for(const route of service.routes)scope.connection.fetch.register(route)
  })
}
