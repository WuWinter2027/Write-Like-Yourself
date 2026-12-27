import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {key} from '../profile.js'

export async function checkAutoPanel({p,open,snap=async()=>{}}){
  const files=await Promise.all(['01-签收记录','02-会议纪要','03-系统日志'].map(async title=>({
    name:title+'.md',mimeType:'text/markdown',buffer:await readFile(new URL('../docs/DSH实测/样本/'+title+'.md',import.meta.url))
  })))
  const dialog=p.locator('.wl-dialog')
  const button=name=>dialog.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const auto=dialog.locator('.wl-auto')
  const start=button('一键生成')
  const calls=[]
  const pattern='**/api/write-like-yourself/analysis/auto-*'
  const caps={name:'my-paper',route:{provider:'fixture',model:'test-model',effort:'off',maxTokens:2000},
    notice:'固定回执，仅验证界面。选中正文、匿名段号、分析要求和候选会交给此模型。独立复核会另发一次请求，再次发送已授权的部分或全部正文。按该路由计费，失败也可能计费。请先脱敏。DSH 可能附带插件名和版本。WLY 不写入聊天。宿主只在内存处理，成功或取消即释放样本，可重试的失败与结果保留约 15 分钟。刷新后无法恢复。已发内容无法撤回，留存和费用以服务商政策和账单为准。',canInstall:true}
  let snapshot,retry=0,emptySummary=true,reviewing=false
  await p.route(pattern,async intercepted=>{
    const req=intercepted.request()
    const action=req.url().split('auto-').at(-1)
    const data=req.postDataJSON()
    calls.push({action,data})
    if(action==='capabilities')return intercepted.fulfill({json:caps})
    if(action==='start'){
      snapshot=data.snapshot
      reviewing=false
      return intercepted.fulfill({json:{state:'running',step:'正在分析第 1 批',completed:0,total:data.budget}})
    }
    if(action==='resume'){
      retry++
      if(retry===1)return intercepted.fulfill({status:429,json:{code:'RATE_LIMIT',error:'仍在限流，请稍后重试。'}})
      return intercepted.fulfill({json:{state:'running',step:'正在继续第 1 批',completed:0,total:2,budget:3}})
    }
    if(action==='status'){
      const single=snapshot.samples.length===1
      if(single&&!retry)return intercepted.fulfill({json:{state:'error',step:'未完成第 1 批',
        completed:0,total:2,attempts:1,budget:2,code:'RATE_LIMIT',error:'本次测试触发限流。',retryable:true,
        usage:{totalTokens:36}}})
      const total=single?2:5,budget=single?3:5
      if(!reviewing){
        reviewing=true
        return intercepted.fulfill({json:{state:'running',step:'正在独立复核写法与原文依据',completed:total-1,total,budget,attempts:budget}})
      }
      const row={dimension:'论证',genre:'课程论文',trigger:'证据不充分时',action:'先写清材料涉及的事实，再评估推断需要的前提。',
        exception:'只改文字时保留原有论证。',evidence:single?['S1.P6']:['S1.P6','S2.P6'],counterEvidence:[],
        confidence:single?'低':'中',status:'confirmed'}
      const reply={analysisId:snapshot.analysisId,authorId:'',batchId:single?'B1':'summary',candidates:[row]}
      if(!single&&emptySummary){
        const batchCounts=[1,0,1]
        const batchReplies=batchCounts.map((n,i)=>({...reply,batchId:'B'+(i+1),
          candidates:n?[{...row,evidence:['S'+(i+1)+'.P6']}]:[]}))
        return intercepted.fulfill({json:{state:'done',step:'复核完成',completed:total,total,budget,attempts:budget,
          batchCounts,batchReplies,reply:{...reply,candidates:[]},adopted:[],reasons:[]}})
      }
      return intercepted.fulfill({json:{state:'done',step:'筛选完成',completed:total,total,budget,attempts:budget,
        reply,adopted:single?[]:[0],reasons:[single?'独立依据不足':'已有多篇支持'],usage:{totalTokens:2000}}})
    }
    if(action==='install')return intercepted.fulfill({json:{name:caps.name,active:true}})
    await intercepted.abort()
  })
  await click('创建 Skill')
  assert.ok(await start.isDisabled())
  assert.equal(await button('本人写作样本').count(),0)
  await snap('auto-start')
  await click('高级设置')
  for(const name of ['本人写作样本','内置预设','空白通用框架','参考其他作者'])await button(name).waitFor()
  await click('← 返回一键生成')
  await click('粘贴正文')
  await dialog.getByLabel('本次粘贴正文').fill(files[0].buffer.toString())
  await click('添加到本次')
  await button('移除 粘贴样本 1').waitFor()
  assert.equal(calls.some(r=>r.action==='start'),false)
  await auto.getByText(caps.notice).waitFor()
  assert.match(await auto.innerText(),/分析 1 批，汇总 0 次，独立复核 1 次/)
  assert.match(await auto.innerText(),/授权最多 2 次/)
  await click('一键生成')
  const resume=button('重试失败步骤 · 最多增加 1 次收费请求')
  await resume.waitFor()
  assert.match(await auto.innerText(),/整轮上限为 3 次/)
  assert.match(await auto.innerText(),/已知用量 36 tokens/)
  await snap('auto-retry')
  await resume.click()
  await auto.getByText('仍在限流，请稍后重试。').waitFor()
  await resume.click()
  await auto.getByText(/正在独立复核写法与原文依据 · 已校验 1\/2/).waitFor()
  await auto.getByText(/暂未找到足够稳定/).waitFor()
  assert.deepEqual(calls.filter(r=>r.action==='resume').map(r=>r.data.budget),[3,3])
  assert.equal(calls.some(r=>r.action==='install'),false)
  await snap('auto-review')
  await click('查看及调整')
  assert.equal(await button('采纳').count(),1)
  await click('返回一键生成')
  await click('另建 Skill')
  await click('确认继续')
  const upload=dialog.getByLabel('导入样本',{exact:true})
  await upload.setInputFiles([...files,files[0]])
  await auto.getByText(/内容重复/).waitFor()
  await click('忽略')
  await click('移除 03-系统日志')
  const dropped=await p.evaluateHandle(({text,name})=>{
    const data=new DataTransfer()
    data.items.add(new File([text],name,{type:'text/markdown'}))
    return data
  },{text:files[2].buffer.toString(),name:files[2].name})
  await dialog.locator('.wl-auto-drop').dispatchEvent('drop',{dataTransfer:dropped})
  await dropped.dispose()
  await auto.getByText(/预计 3 个独立组/).waitFor()
  await click('高级设置')
  assert.equal(await dialog.locator('.wl-source-item').count(),3)
  await click('返回一键生成')
  await auto.getByText(caps.notice).waitFor()
  assert.match(await auto.innerText(),/分析 3 批，汇总 1 次，独立复核 1 次/)
  assert.match(await auto.innerText(),/授权最多 5 次/)
  for(const width of [320,390,720,1270]){
    await p.setViewportSize({width,height:870})
    assert.ok(await dialog.evaluate(d=>d.scrollWidth===d.clientWidth),'overflow '+width)
    if(width===390)await snap('auto-small')
  }
  await p.setViewportSize({width:1282,height:823})
  await dialog.evaluate(d=>d.scrollTop=0)
  await snap('auto-preview')
  assert.ok(await start.evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('dialog').getBoundingClientRect().bottom),
    'button should be visible without scrolling at 1282 × 823')
  await click('一键生成')
  await auto.getByText(/单批待审 2 条/).waitFor()
  assert.match(await auto.innerText(),/B1 1 条 · B2 0 条 · B3 1 条/)
  assert.equal(calls.some(r=>r.action==='install'),false)
  await snap('auto-empty-summary')
  await click('查看及调整')
  assert.equal(await button('采纳').count(),2)
  await click('返回一键生成')
  await click('另建 Skill')
  await click('确认继续')
  emptySummary=false
  await upload.setInputFiles(files)
  await auto.getByText(caps.notice).waitFor()
  await click('一键生成')
  await button('停止').waitFor()
  await snap('auto-progress')
  await click('关闭写作台')
  await open(true)
  assert.ok(await start.isDisabled())
  await click('关闭写作台')
  await open(false)
  await auto.getByText('已创建 /my-paper',{exact:true}).waitFor()
  assert.match(await auto.innerText(),/2000 tokens/)
  assert.match(await auto.innerText(),/未经本人逐条确认/)
  // Real DSH can query the registry. Mocking the receipt never installs a
  // command there, so the real negative result takes precedence if available.
  assert.match(await auto.innerText(),/命令已识别|命令可见性待核实/)
  await snap('auto-created')
  const installs=calls.filter(r=>r.action==='install')
  assert.equal(installs.length,1)
  assert.equal(installs[0].data.spec.traits[0].status,'auto')
  assert.deepEqual(installs[0].data.spec.excerpts,[])
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null)
  await click('查看及调整')
  await button('本人确认').waitFor()
  await click('编辑')
  await click('修改并确认')
  assert.match(await dialog.locator('.wl-trait').innerText(),/已确认/)
  assert.deepEqual(calls.filter(r=>r.action==='start').map(r=>r.data.budget),[2,5,5])
  await p.unroute(pattern)
}
