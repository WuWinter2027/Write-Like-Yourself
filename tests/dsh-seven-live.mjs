// DSH Web test carrier for the three WLY fixtures. No pack, installation,
// user chat, tools or key handling. Only the builtin account service signs in.
// --check-route prepares transport only. --run-flash explicitly bills up to
// five calls. Validated stages are replayable for this synthetic test only.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve,delimiter} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'

const repo=fileURLToPath(new URL('../',import.meta.url))
const mode=process.argv[2]
assert.ok(['--check-route','--run-flash','--replay'].includes(mode))
assert.ok(!process.env.DEEPSEEK_BASE_URL,'Test does not support custom endpoints')
const bin=process.env.PATH.split(delimiter).find(dir=>fs.existsSync(join(dir,'dsh.cmd')))
assert.ok(bin,'Install DSH first')
const app=resolve(bin,'../../../..')
const base=resolve(repo,'../.tmp/wly-open-seven')
fs.mkdirSync(base,{recursive:true})
const tmp=fs.mkdtempSync(join(base,'session-'))
const home=join(tmp,'home'),profile=join(home,'profiles/web')
for(const d of [profile,'user','local','roaming','tmp'])fs.mkdirSync(resolve(tmp,d),{recursive:true})
const result=join(tmp,'result.json')
const offline=mode==='--replay'
const provider=offline?'wly-seven-local':'deepseek-account'
const model=offline?'codex-replay':'deepseek-flash'
const reasoningEffort=offline?undefined:'off'
function plugin(exports,require,options){
  const fs=require('node:fs'),{pathToFileURL}=require('node:url')
  const {join}=require('node:path')
  const {repo,mode,provider,model,reasoningEffort,result,base}=options
  const load=file=>import(pathToFileURL(join(repo,file)).href)
  exports.name='wly-open-seven-trial'
  exports.inject=['llm','agentDefaultModel','webServer']
  exports.apply=ctx=>{
    const out={carrier:'isolated DSH Web',attempts:0}
    async function go(){
      if(ctx.webServer.host!=='127.0.0.1')throw Error('LOOPBACK')
      if(mode==='--replay'){
        const {replay}=await load('tests/dsh-seven-replay.mjs')
        return replay(ctx,options,out)
      }
      const {select,prepare,routeOf,runModel}=await load('analysis-service.js')
      const choice=select(ctx,null)
      if(choice.provider!==provider||choice.model!==model||choice.reasoningEffort!==reasoningEffort)throw Error('ROUTE')
      const getCall=async signal=>{
        const call=await prepare(ctx,choice,signal,true)
        out.route=routeOf(call.config)
        out.context=call.context?.contextWindow
        // Only transport categories, never provider headers, accounts, URLs or keys.
        return {config:call.config,context:call.context,async *stream(request){
          for await(const part of call.stream(request)){
            if(part.type==='finish' && part.reason?.kind==='error'){
              const failure=part.reason.failure
              const codes=[failure?.message,failure?.cause?.code,failure?.cause?.message,failure?.cause?.cause?.code]
              out.transport=(codes.join(' ').match(/EACCES|EAI_AGAIN|ENOTFOUND|ECONN\w+|EPERM|ETIMEDOUT|ERR_\w+|CERT_\w+|UND_ERR_\w+|fetch failed|network/i)||[])[0]
              if(Number.isInteger(failure?.status))out.status=failure.status
            }
            yield part
          }
        }}
      }
      await getCall(AbortSignal.timeout(16000))
      if(mode==='--check-route')return
      const {execute}=await load('tests/skill-seven-fixture.mjs')
      await execute({out,base,getCall,runModel})
    }
    setTimeout(async()=>{
      try{await go();out.ok=true}
      catch(e){
        out.ok=false
        out.code=String(e?.code||e?.name||'UNKNOWN').slice(0,60)
        if(e?.status || /^[A-Z_]+$/.test(e?.message))out.message=e.message.slice(0,140)
        if(e?.stack)out.where=e.stack.split('\n').slice(1,3).map(s=>s.match(/([-\w.]+\.(?:m?js|cjs):\d+:\d+)/)?.[1]).filter(Boolean)
      }
      fs.writeFileSync(result,JSON.stringify(out,null,2))
    },1500)
  }
}
const settings={repo,base,mode,result,provider,model,reasoningEffort}
fs.writeFileSync(join(profile,'open-seven.cjs'),'('+plugin.toString()+')(exports,require,'+JSON.stringify(settings)+')\n')
fs.writeFileSync(join(profile,'cordis.patch.yml'),JSON.stringify([
  ...offline?[]:[{id:'deepseek-account',isolate:{credentials:'wly-account'}},
  {insert:[{id:'wly-account-store',name:'@deepseek-ai/dsh-credentials-local',
    isolate:{credentials:'wly-account'},config:{dshHome:join(homedir(),'.dsh'),watch:false}}]}],
  {id:'remote-connection',disabled:true},{id:'session-title-llm',disabled:true},
  {id:'agent-default-model',config:{provider,model,reasoningEffort}},
  {insert:[{id:'wly-open-seven-trial',name:'./open-seven.cjs'}]}
]))
const env={...process.env,ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,
  HOME:join(tmp,'user'),USERPROFILE:join(tmp,'user'),APPDATA:join(tmp,'roaming'),LOCALAPPDATA:join(tmp,'local'),
  TEMP:join(tmp,'tmp'),TMP:join(tmp,'tmp')}
if(offline)Object.assign(env,{HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NODE_USE_ENV_PROXY:'1',NO_PROXY:'127.0.0.1,localhost'})
const proc=spawn(join(app,'DeepSeek Harness.exe'),['--expose-internals',
  join(app,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
  '--profile','web','--no-open','--host','127.0.0.1','--port','0'],
  {env,cwd:tmp,windowsHide:true,stdio:['ignore','pipe','pipe']})
const stop=()=>{if(proc.exitCode===null&&!proc.killed)proc.kill()}
process.once('exit',stop)
for(const pipe of [proc.stdout,proc.stderr])pipe.on('data',chunk=>{
  for(const line of String(chunk).split('\n'))if(/Error:|Cannot find module|failed to resolve/.test(line))
    console.log('DSH startup',line.match(/(?:\w*Error|Cannot find module|failed to resolve)/)?.[0])
})
try{
  const until=Date.now()+(mode==='--check-route'?36000:680000)
  while(!fs.existsSync(result)&&proc.exitCode===null&&Date.now()<until)await sleep(350)
  if(!fs.existsSync(result))throw Error('DSH host did not return a result')
  const response=JSON.parse(fs.readFileSync(result,'utf8'))
  console.log(JSON.stringify(response))
  if(!response.ok)process.exitCode=1
}finally{stop()}
