// Run in a fresh test page with a loaded conversation and service workers
// disabled. Mock every analysis request. No model, installation or payment.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {key} from '../profile.js'

export async function checkSinglePanel({p,open,snap=async()=>{}}){
  const fixture=await readFile(new URL('../docs/DSH实测/样本/01-签收记录.md',import.meta.url))
  const dialog=p.locator('dialog.wl-dialog')
  const button=name=>dialog.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const permit=dialog.getByRole('checkbox',{name:'允许将所选原文交给 DSH 分析'})
  const trigger=button('发送单篇并带回候选')
  const area=dialog.getByRole('region',{name:'单篇直调'})
  const api='**/api/write-like-yourself/analysis/**'
  const calls=[]
  let pending,deny=false
  const candidate={dimension:'论证',genre:'课程论文',trigger:'证据不足时',action:'先描述可证事实，再说明推断的边界。',
    exception:'纯润色时不重排。',evidence:['S1.P3'],counterEvidence:[],confidence:'低',status:'candidate'}
  const route={provider:'test-provider',model:'fixture-model',effort:'off',maxTokens:2048}
  const notice='测试回执。此处仅验证界面。'
  await p.route(api,async intercepted=>{
    const req=intercepted.request()
    const action=req.url().split('/').at(-1)
    const data=req.postDataJSON()
    calls.push({action,data,headers:req.headers()})
    if(action==='capabilities'){
      return intercepted.fulfill(deny?{status:403,json:{error:'未获本地授权。'}}:{json:{route,notice}})
    }
    if(action==='jobs'){
      const {analysisId,batchId,authorId}=data.snapshot
      return new Promise(resolve=>{
        pending=async ()=>{
          try{
            const reply={analysisId,batchId,authorId,candidates:[candidate]}
            await intercepted.fulfill({json:{reply,finish:'stop',usage:{totalTokens:1284}}})
          }catch{}finally{resolve()}
        }
      })
    }
    return intercepted.fulfill({json:{cancelled:true}})
  })
  const upload=async()=>{
    await click('高级设置')
    await click('本人写作样本')
    await dialog.getByLabel('导入临时样本').setInputFiles({name:'01-签收记录.md',mimeType:'text/markdown',buffer:fixture})
    await permit.check()
    await click('预览分析材料 →')
  }
  const send=async()=>{
    const got=p.waitForRequest(r=>r.url().endsWith('/analysis/jobs'))
    await trigger.click()
    await got
    await button('停止分析').waitFor()
    assert.ok(pending)
    assert.ok(await button('复制分析任务').isDisabled())
  }
  await click('创建 Skill')
  await upload()
  await area.getByText(notice).waitFor()
  assert.equal(calls.length,1)
  assert.equal(calls[0].action,'capabilities')
  assert.equal(typeof calls[0].data.sessionId,'string')
  assert.deepEqual(Object.keys(calls[0].data),['sessionId'])
  assert.match(await area.innerText(),/可能收费/)
  for(const width of [320,390,720,1270]){
    await p.setViewportSize({width,height:860})
    assert.ok(await dialog.evaluate(d=>d.scrollWidth===d.clientWidth),'overflow at '+width)
    if(width===390)await snap('single-mobile')
  }
  await snap('single-preview')
  await send()
  const resume=pending
  const job=calls[1]
  assert.equal(job.data.sessionId,calls[0].data.sessionId)
  assert.equal(job.headers['x-wly-action'],'analysis-v1')
  assert.equal(job.headers['x-wly-window'],calls[0].headers['x-wly-window'])
  assert.equal(job.data.consent,true)
  assert.deepEqual(job.data.route,route)
  assert.doesNotMatch(JSON.stringify(job.data),/01-签收记录.md|filename|prompt|system/)
  await snap('single-pending')
  await click('关闭写作台')
  await open(true)
  assert.equal(await area.count(),0)
  deny=true
  await upload()
  await area.getByText(/未获本地授权/).waitFor()
  assert.equal(calls[2].data.sessionId,null)
  assert.ok(await trigger.isDisabled())
  assert.ok(await button('复制分析任务').isEnabled())
  await snap('single-denied')
  await resume()
  assert.doesNotMatch(await dialog.innerText(),/先描述可证事实/)
  deny=false
  await click('刷新模型')
  await area.getByText(notice).waitFor()
  await send()
  const stopped=p.waitForRequest(r=>r.url().endsWith('/analysis/cancel'))
  await click('停止分析')
  await stopped
  await pending()
  await area.getByText(/已停止接收/).waitFor()
  assert.doesNotMatch(await dialog.innerText(),/先描述可证事实/)
  assert.ok(await button('复制分析任务').isEnabled())
  await click('关闭写作台')
  await open()
  await area.getByText(/先描述可证事实/).waitFor()
  assert.match(await area.innerText(),/1284 tokens/)
  assert.match(await area.innerText(),/待确认/)
  await snap('single-ready')
  await click('审阅画像 →')
  assert.equal(await button('采纳').count(),1)
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null)
  assert.deepEqual(calls.map(c=>c.action),['capabilities','jobs','capabilities','capabilities','jobs','cancel'])
  await p.unroute(api)
}
