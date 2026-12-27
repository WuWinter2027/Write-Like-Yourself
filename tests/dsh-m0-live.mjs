// Integration diagnostic for the Web carrier. Not a desktop acceptance result.
// Explicitly opt in to the current DSH account and one billable fixture call.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {run} from './dsh-package.mjs'
import {openPanel} from './skill-round2.mjs'
import {key} from '../profile.js'

assert.equal(process.argv[3],'--one-account-call','Pass --one-account-call to authorize exactly one real analysis.')
assert.ok(!process.env.DEEPSEEK_BASE_URL,'A custom endpoint is not allowed in this test')
const provider='deepseek-account',model='deepseek-flash',effort='off'
const file='01-签收记录.md'
const fixture=readFileSync(new URL('../docs/DSH实测/样本/'+file,import.meta.url))
function beforeStart({profile}){
  writeFileSync(join(profile,'cordis.patch.yml'),JSON.stringify([
    {id:'ui-settings-general',config:{welcomeNoticeVersion:'2026-09-28.1'}},
    // The Web login issuer must create its *own* local credential records.
    // Only DSH's account service uses the logged-in local model profile.
    {id:'deepseek-account',isolate:{credentials:'wly-account'}},
    {insert:[{id:'wly-account-store',name:'@deepseek-ai/dsh-credentials-local',
      isolate:{credentials:'wly-account'},config:{dshHome:join(homedir(),'.dsh'),watch:false}}]},
    // No remote sharing or device pairing in this local test. Leave the
    // normal local DSH authentication and origin checks in place.
    {id:'remote-connection',disabled:true},
    {id:'agent-default-model',config:{provider,model,reasoningEffort:effort}},
    {id:'session-title-llm',disabled:true}
  ],null,2))
}

async function single(ctx){
  const {p,root,home,errors}=ctx
  const path='/api/write-like-yourself/analysis/'
  const result={carrier:'web',source:file,session:false,requests:0,retries:0}
  const matches=(r,op)=>new URL(r.url()).pathname===path+op
  p.on('request',r=>{if(matches(r,'jobs'))result.requests++})
  const wait=op=>p.waitForResponse(r=>matches(r,op),{timeout:100000})
  const dialog=p.locator('dialog.wl-dialog')
  const card=dialog.getByRole('region',{name:'单篇直调'})
  const btn=name=>dialog.getByRole('button',{name,exact:true})
  const snap=name=>card.screenshot({path:join(root,name+'.png'),animations:'disabled',caret:'hide'})
  try{
    await openPanel(ctx)
    await btn('创建 Skill').click()
    if(await btn('高级设置').count())await btn('高级设置').click()
    await btn('本人写作样本').click()
    await dialog.getByLabel('导入临时样本',{exact:true}).setInputFiles({name:file,mimeType:'text/markdown',buffer:fixture})
    await dialog.getByRole('checkbox',{name:/选择样本 01/}).waitFor()
    await dialog.getByRole('checkbox',{name:'允许将所选原文交给 DSH 分析'}).check()
    const [cap]=await Promise.all([wait('capabilities'),btn('预览分析材料 →').click()])
    result.session=!!cap.request().postDataJSON().sessionId
    const info=await cap.json()
    result.preflight=cap.status()
    result.code=info.code
    result.route=info.route
    console.log('Preflight',result)
    assert.ok(result.session && cap.ok())
    assert.deepEqual(info.route,{provider,model,effort,maxTokens:1600})
    assert.equal(result.requests,0)
    const button=btn('发送单篇并带回候选')
    await card.getByText(/deepseek-account/).waitFor()
    await snap('web-green-preflight')
    const start=Date.now()
    const [response]=await Promise.all([wait('jobs'),button.click()])
    result.elapsedMs=Date.now()-start
    const body=await response.json()
    const data=response.request().postDataJSON()
    Object.assign(result,{http:response.status(),code:body.code,finish:body.finish,usage:body.usage,
      parts:body.parts,candidates:body.reply?.candidates?.length,batch:body.reply?.batchId,
      originalTask:body.reply?.analysisId===data.snapshot.analysisId,
      statuses:body.reply?.candidates?.map(r=>r.status)})
    assert.equal(data.sessionId,cap.request().postDataJSON().sessionId)
    assert.equal(data.snapshot.text.trim().replaceAll('\r\n','\n'),fixture.toString().trim().replaceAll('\r\n','\n'))
    assert.equal(result.requests,1)
    if(!response.ok()){
      await card.getByText(/未自动重试/).waitFor()
      await snap('web-green-error')
      throw Error('Live analysis failed: '+body.code)
    }
    await card.getByText(/B1 已校验/).waitFor()
    await snap('web-green-result')
    assert.ok(result.originalTask)
    assert.equal(result.finish,'stop')
    assert.equal(result.batch,'B1')
    assert.deepEqual(result.statuses,['candidate'])
    await card.getByText(/待确认/).first().waitFor()
    result.visible=true
    await btn('审阅画像 →').click()
    await dialog.locator('.wl-trait').first().waitFor()
    result.rows=await dialog.locator('.wl-trait').count()
    assert.equal(result.rows,1)
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null)
    assert.ok(!existsSync(join(home,'skills')))
    assert.deepEqual(errors,[])
    result.passed=true
  }finally{
    writeFileSync(join(root,'wly-result.json'),JSON.stringify(result,null,2))
    console.log(JSON.stringify(result))
  }
}
await run(single,{beforeStart,accountModel:true,open:false,timeout:14000})
