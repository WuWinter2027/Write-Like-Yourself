import { homedir } from 'node:os'
import { join, resolve, isAbsolute } from 'node:path'
import { lstat, mkdir, open, unlink, rmdir } from 'node:fs/promises'
import { skillSpec, skillFiles, skillEndpoint, maxSkillPayload, checkedName } from './skill-kit.js'

const conflict=()=>Object.assign(new Error('此命令或目录已经存在，请换一个命令名。原文件未改动。'),{code:'EEXIST'})
function home(){
  const dir=process.env.DSH_HOME?.trim()
  if(!dir)return join(homedir(),'.dsh')
  if(dir==='~')return homedir()
  if(/^~[/\\]/.test(dir))return resolve(homedir(),dir.slice(2))
  if(!isAbsolute(dir))throw Error('无法确定本机 DSH 目录。')
  return resolve(dir)
}
export function defaultName(genre){
  return checkedName(new Map([['课程论文','my-law-paper'],['读书笔记','my-reading-notes'],['案例分析','my-case-analysis']]).get(genre))
}
export async function availableName(genre,registry,root=home()){
  const stem=defaultName(genre)
  const names=new Set((await registry.list()).map(s=>s.name.toLowerCase()))
  const parent=join(root,'skills')
  const stat=path=>lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e})
  const base=await stat(parent)
  if(base&&(!base.isDirectory()||base.isSymbolicLink()))throw Error('不写入链接目录。')
  for(let i=1;i<=1000;i++){
    const name=i===1?stem:stem+'-v'+i
    if(!names.has(name)&&!await stat(join(parent,name)))return name
  }
  throw conflict()
}
export async function saveUserSkill(input, registry, root=home(), signal){
  const spec=skillSpec(input)
  if(JSON.stringify(spec).length>maxSkillPayload)throw Error('展开后的技能内容超限。')
  const files=skillFiles(spec)
  const list=await registry.list()
  signal?.throwIfAborted()
  if(list.some(s=>s.name.toLowerCase()===spec.name))throw conflict()
  const parent=join(root,'skills')
  await mkdir(parent,{recursive:true,mode:0o700})
  const base=await lstat(parent)
  if(!base.isDirectory()||base.isSymbolicLink())throw Error('不写入链接目录。')
  const dir=join(parent,spec.name)
  try{await mkdir(dir,{mode:0o700})}catch(err){if(err.code==='EEXIST')throw conflict();throw err}
  const refs=join(dir,'references')
  const owned=[]
  let ownsRefs=false
  try{
    await mkdir(refs,{mode:0o700})
    ownsRefs=true
    // No paths or executable files are accepted from clients. Publish the entry last.
    for(const rel of [...Object.keys(files).filter(k=>k!=='SKILL.md'),'SKILL.md']){
      signal?.throwIfAborted()
      const path=join(dir,rel)
      const handle=await open(path,'wx+',0o600)
      owned.push(path)
      try{
        const expected=Buffer.from(files[rel],'utf8')
        await handle.writeFile(expected)
        const actual=Buffer.alloc(expected.length)
        const {bytesRead}=await handle.read(actual,0,actual.length,0)
        if(bytesRead!==expected.length||!actual.equals(expected)||(await handle.stat()).size!==expected.length)
          throw Error('写后核对失败。')
      }finally{await handle.close()}
    }
  }catch(err){
    for(const path of owned.reverse())await unlink(path).catch(()=>{})
    if(ownsRefs)await rmdir(refs).catch(()=>{})
    await rmdir(dir).catch(()=>{})
    throw err
  }
  return spec.name
}
export async function refreshCommand(registry,invalidate,name){
  try{await invalidate?.()}catch{}
  if(typeof registry.get!=='function')return false
  // Filesystem discovery can lag behind the provider invalidation. Re-read
  // the registry only. A missing command must never trigger another write.
  for(const delay of [0,120,350,800]){
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay))
    try{
      const value=await registry.get(name)
      if(value?.name===name && value.content?.includes('references/style-profile.md'))return true
    }catch{}
  }
  return false
}
const json=(data,status=200)=>new Response(JSON.stringify(data),{
  status, headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}
})
export function skillRoute(registry,invalidate,root){
  return {
    path:skillEndpoint, methods:['POST'],requestBody:'buffered',
    async fetch(request){
      // Host dispatch also checks owner access. Require an explicit JSON request from our UI.
      if(request.method!=='POST'||request.headers.get('x-wly-action')!=='create-v1'||
        !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')||
        request.headers.get('sec-fetch-site')==='cross-site')return json({error:'仅支持本机插件面板。'},403)
      const raw=await request.text()
      if(raw.length>maxSkillPayload)return json({error:'创建请求超过 '+maxSkillPayload+' 字符，请减少规则或选段，或改用 ZIP。'},413)
      let spec
      try{
        const input=JSON.parse(raw)
        if(input?.traits?.some(row=>row?.status==='auto'))
          return json({error:'自动采用需要本轮宿主核验，请从原任务创建或先在高级设置逐条确认。'},403)
        spec=skillSpec(input)
      }catch{return json({error:'请核对命令名、文体和文风依据。'},400)}
      if(JSON.stringify(spec).length>maxSkillPayload)return json({error:'展开后的规则超限，请减少条目或改用 ZIP。'},413)
      let name
      try{name=await saveUserSkill(spec,registry,root)}
      catch(e){return e?.code==='EEXIST'?json({error:conflict().message},409):json({error:'无法写入本机技能目录。可下载 ZIP 或交给 Agent 创建。'},500)}
      const active=await refreshCommand(registry,invalidate,name)
      return json({name,active},201)
    }
  }
}
export function registerCreator(ctx,invalidate){
  // Filesystem creation is intentionally unavailable on network-facing DSH servers.
  ctx.inject?.(['connection','webServer'],scope=>{
    if(!['127.0.0.1','::1','localhost'].includes(scope.webServer.host))return
    scope.effect(()=>scope.connection.fetch.register(skillRoute(ctx.skills,invalidate)), 'wly: local skill creator')
  })
}
