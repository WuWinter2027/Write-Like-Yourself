// Windows integration, after verify-package. Only the disposable Web profile
// and DSH's official provider with an empty credential store may be exercised.
// Usage: node tests/dsh-m0-web.mjs <verified-local.tgz> [--mock-panel|--mock-auto]
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {run} from './dsh-package.mjs'
import {checkSinglePanel} from './analysis-panel.mjs'
import {checkAutoPanel} from './auto-panel.mjs'
import {openPanel} from './skill-round2.mjs'
import {singleSnapshot} from '../analysis-protocol.js'
import {planAnalysis} from '../skill-analysis.js'
import {key} from '../profile.js'

const provider='deepseek-official',model='deepseek-flash'
const path='/api/write-like-yourself/analysis/'
const filename='01-签收记录.md'
const fixture=readFileSync(new URL('../docs/DSH实测/样本/'+filename,import.meta.url),'utf8')
const text=fixture.replace(/\r\n?/g,'\n').trim()
const genre='课程论文'
const samples=[{genre,text,origin:'本人亲笔'}]
const snapshot=singleSnapshot({samples,plan:planAnalysis({genre,samples,allowAnalysis:true})})

// This process is dedicated to the test. Do not pass an account configuration,
// key, host override or endpoint from the calling shell into either test process.
for(const name of Object.keys(process.env)){
  if(/^(DSH_|DEEPSEEK_|OPENAI_|ANTHROPIC_)|(_API_KEY|_TOKEN|_SECRET)$/i.test(name))delete process.env[name]
}
function beforeStart({home,profile}){
  const empty=join(home,'empty-credentials')
  mkdirSync(empty)
  writeFileSync(join(profile,'cordis.patch.yml'),JSON.stringify([
    {id:'ui-settings-general',name:'@deepseek-ai/dsh-client-ui-settings-general',
      config:{welcomeNoticeVersion:'2026-09-28.1'}},
    {id:'credentials',config:{dshHome:empty,watch:false}},
    {id:'agent-default-model',config:{provider,model}},
    {id:'session-title-llm',disabled:true}
  ],null,2))
}

async function check({p,open,home,root,errors}){
  const origin=new URL(p.url()).origin
  assert.equal(new URL(origin).hostname,'127.0.0.1')
  const sent=[]
  p.on('request',req=>{if(req.url().startsWith(origin+path))sent.push(req.url().slice((origin+path).length))})
  const response=action=>p.waitForResponse(r=>r.url()===origin+path+action,{timeout:20000})
  const dialog=p.locator('dialog.wl-dialog')
  const button=name=>dialog.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const direct=dialog.getByRole('region',{name:'单篇直调'})
  const capture=name=>direct.screenshot({path:join(root,name+'.png'),animations:'disabled',caret:'hide'})
  await p.getByRole('button',{name:'Write Like Yourself',exact:true}).nth(1).waitFor({timeout:15000})
  if(await p.getByText('开始使用',{exact:true}).isVisible())await p.keyboard.press('Escape')
  await open(true)
  await click('创建 Skill')
  if(await button('高级设置').count())await click('高级设置')
  for(const name of ['本人写作样本','内置预设','参考其他作者','空白通用框架'])await button(name).waitFor()
  await click('本人写作样本')
  await dialog.getByLabel('导入临时样本',{exact:true}).setInputFiles({
    name:filename,mimeType:'text/markdown',buffer:Buffer.from(fixture)
  })
  const permit=dialog.getByRole('checkbox',{name:'允许将所选原文交给 DSH 分析'})
  await dialog.getByRole('checkbox',{name:'选择样本 01-签收记录'}).waitFor()
  assert.equal(await permit.isChecked(),false)
  assert.deepEqual(sent,[])
  await permit.check()
  const [cap]=await Promise.all([response('capabilities'),click('预览分析材料 →')])
  assert.deepEqual(cap.request().postDataJSON(),{sessionId:null})
  assert.match(cap.headers()['cache-control']||'',/no-store/)
  const info=await cap.json()
  console.log('Web preflight',cap.status(),info.code||'OK')
  const runButton=button('发送单篇并带回候选')
  assert.match(await direct.innerText(),/侧栏默认模型/)
  assert.ok(!sent.includes('jobs'))
  if(cap.status()===422){
    assert.equal(info.code,'MISSING_CREDENTIAL')
    assert.ok(await runButton.isDisabled())
  }else{
    assert.equal(cap.status(),200)
    assert.equal(info.route.provider,provider)
    assert.equal(info.route.model,model)
    assert.ok(info.route.maxTokens>0 && info.notice && info.route.effort)
    await direct.getByText(/deepseek-official.*deepseek-flash/).waitFor()
    await capture('web-sidebar-preflight')
  }

  // Use the authenticated browser context. Never copy or print its session cookie.
  const panelId=await cap.request().headerValue('x-wly-window')
  assert.ok(panelId)
  const headers={'Content-Type':'application/json','Origin':origin,
    'X-WLY-Action':'analysis-v1','X-WLY-Window':panelId}
  const anonymous=await fetch(origin+path+'capabilities',{method:'POST',headers,
    body:JSON.stringify({sessionId:null}),redirect:'manual',credentials:'omit',signal:AbortSignal.timeout(8000)})
  console.log('Unauthenticated',anonymous.status)
  assert.ok([401,403].includes(anonymous.status))
  await anonymous.body?.cancel()
  const failures=[]
  const reject=async (label,action,data,expected,patch={})=>{
    const res=await p.request.post(origin+path+action,{
      data:typeof data==='string'?data:JSON.stringify(data),headers:{...headers,...patch},
      maxRedirects:0,timeout:8000
    }).catch(()=>null) // Playwright's raw call log can contain the disposable session cookie.
    if(!res){
      failures.push(label+' failed before an HTTP response')
      return
    }
    console.log(label,res.status())
    if(res.status()!==expected)failures.push(label+' expected '+expected+' received '+res.status())
    const body=await res.text()
    assert.ok(!body.includes(text.slice(0,14)) && !body.includes('"reply"'),label)
    await res.dispose()
  }
  const context={sessionId:null}
  await reject('Wrong action','capabilities',context,403,{'X-WLY-Action':'create-v1'})
  await reject('Wrong origin','capabilities',context,403,{Origin:'https://invalid.example'})
  await reject('Wrong media','capabilities',context,403,{'Content-Type':'text/plain'})
  await reject('Malformed input','capabilities','{',400)
  await reject('Too many bytes','jobs',{...context,padding:'文'.repeat(11000)},413)
  const deniedJob={...context,snapshot,route:info.route||{provider,model},consent:false}
  await reject('No consent','jobs',deniedJob,403)
  if(cap.status()===200){
    const permitted={...deniedJob,consent:true}
    await reject('Another window','jobs',permitted,403,{'X-WLY-Window':randomUUID()})
    await reject('Changed effort','jobs',{...permitted,route:{...info.route,effort:'other'}},409)
    await reject('Unlisted sample','jobs',{...permitted,snapshot:{...snapshot,text:text+'改'}},403)
    await reject('Cross-window cancellation','cancel',{...context,analysisId:snapshot.analysisId},403,
      {'X-WLY-Window':randomUUID()})
    const [job]=await Promise.all([response('jobs'),runButton.click()])
    const request=job.request().postDataJSON()
    assert.equal(request.sessionId,null)
    assert.equal(request.consent,true)
    assert.equal(request.snapshot.text.replace(/\r\n?/g,'\n').trim(),text)
    assert.deepEqual({...request.snapshot,analysisId:snapshot.analysisId,text},snapshot)
    const denied=await job.json()
    console.log('Empty credentials',job.status(),denied.code)
    assert.equal(job.status(),422)
    assert.equal(denied.code,'MISSING_CREDENTIAL')
    assert.ok(!denied.reply && !denied.usage?.totalTokens)
    await direct.getByText(/MISSING_CREDENTIAL/).waitFor()
    await capture('web-sidebar-missing-credential')
    await reject('Repeated submission','jobs',request,409)
    assert.equal(sent.filter(s=>s==='jobs').length,1)
  }
  // The legacy flow remains usable. Do not copy, send or install anything.
  await click('查看完整任务')
  const task=await dialog.getByLabel('分析任务预览',{exact:true}).inputValue()
  const returned=JSON.parse(task.split('\n').at(-1)).map(row=>row.text).join('')
  assert.equal(returned.replace(/\r\n?/g,'\n').trim(),text)
  assert.ok(await button('复制分析任务').isEnabled())
  await click('审阅画像 →')
  await dialog.getByLabel('DSH 候选规则',{exact:true}).waitFor()
  assert.equal(await dialog.locator('.wl-trait').count(),0)
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null)
  const skills=join(home,'skills')
  assert.ok(!existsSync(skills)||readdirSync(skills).length===0)
  assert.deepEqual(errors,[])
  assert.deepEqual(failures,[])
  console.log('PASS M0 DSH Web, isolated sidebar, rejected requests, no credentials, manual fallback, no skill')
}

const options={open:false,timeout:12000,beforeStart}
if(process.argv[3]==='--mock-auto'){
  await run(async ctx=>{
    await openPanel(ctx)
    await checkAutoPanel(ctx)
    assert.deepEqual(ctx.errors,[])
    console.log('PASS M1 Web panel with simulated responses only, no real provider')
  },options)
}else if(process.argv[3]==='--mock-panel'){
  await run(async ctx=>{
    await openPanel(ctx)
    await checkSinglePanel(ctx)
    assert.deepEqual(ctx.errors,[])
    console.log('PASS M0 Web panel with simulated responses only, no real provider')
  },options)
}else await run(check,options)
