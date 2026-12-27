// node tests/dsh-m1-fixed-host.mjs <verified-local.tgz> [--retry | --seven]
// Real DSH Web install, green W, protected transport, registry and files.
// The local adapter emits fixed data only. No login, external model or trial.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {run} from './dsh-package.mjs'
import {openPanel} from './skill-round2.mjs'
import {key} from '../profile.js'
import {skillManifest,skillPreview} from '../skill-kit.js'
import {skillZip} from '../skill-zip.js'

const provider='wly-offline',model='m1-fixture'
const retry=process.argv.includes('--retry')
const seven=process.argv.includes('--seven')
assert.ok(!seven || !retry)
const records=seven?JSON.parse(readFileSync(new URL('./fixtures/wly-seven-replies.json',import.meta.url),'utf8')):null
const expected=seven?[1,6,9]:[0]
const packageSha256=createHash('sha256').update(readFileSync(process.argv[2])).digest('hex')
const samples=['01-签收记录.md','02-会议纪要.md','03-系统日志.md'].map(name=>({
  name,mimeType:'text/markdown',buffer:readFileSync(new URL('../docs/DSH实测/样本/'+name,import.meta.url))
}))
const texts=samples.map(s=>s.buffer.toString('utf8').trim().replaceAll('\r\n','\n'))
const digests=texts.map(s=>createHash('sha256').update(s).digest('hex'))
const candidate={genre:'课程论文',dimension:'论证',
  trigger:'同一事实可以支持两种不同解释时',
  action:'只改变一个关键条件，比较两种解释的说服力如何变化，再说明原推论能否成立。',
  exception:'仅需润色时不引入新的假设。',counterEvidence:[]}
const positions=['S1.P6','S2.P6','S3.P6']
for(const name of Object.keys(process.env)){
  if(/^(DSH_|DEEPSEEK_|OPENAI_|ANTHROPIC_)|(_API_KEY|_TOKEN|_SECRET)$/i.test(name))delete process.env[name]
}

// Serialized into a new, disposable DSH profile. The fixture has no knowledge
// of WLY internals. The final answer must be supported by all three receipts.
function fixedAdapter(exports,require,{provider,model,digests,candidate,positions,audit,retry,records}){
  const assert=require('node:assert/strict')
  const {createHash}=require('node:crypto')
  const {appendFileSync}=require('node:fs')
  const {setTimeout:delay}=require('node:timers/promises')
  exports.name='wly-m1-offline-test'
  exports.inject=['llm','webServer']
  exports.apply=ctx=>{
    assert.equal(ctx.webServer.host,'127.0.0.1')
    let calls=0,task
    const info={provider,id:model,name:'M1 本机固定回执',inputModalities:['text']}
    ctx.llm.registerAdapter([provider],{
      providerInfo:()=>({id:provider,name:'WLY 离线测试'}),
      providerRetryPolicy:()=>undefined,
      imageRequestPricing:()=>undefined,
      async listModels(){return [info]},
      async resolveModel(id,name){
        assert.ok(id===provider && name===model)
        return {...info,context:{contextWindow:65536}}
      },
      async prepareCall(id,name){
        return {model:await this.resolveModel(id,name),stream:input=>this.stream(input)}
      },
      async *stream(input){
        input.signal.throwIfAborted()
        const attempt=calls++
        const index=retry&&attempt>=2?attempt-1:attempt
        appendFileSync(audit,'start '+attempt+'\n')
        assert.ok(index<5 && input.provider===provider && input.model===model)
        assert.ok(input.purpose==='wly-style-analysis')
        assert.ok(input.sessionId===undefined && !input.tools?.length && !input.toolHistory)
        assert.ok(input.messages.length===1 && input.messages[0].role==='user')
        const content=input.messages[0].content
        assert.ok(content.length===1 && content[0].type==='text')
        const lines=content[0].text.split('\n')
        const {analysisId,batchId,authorId}=JSON.parse(lines.at(-2))
        task??=analysisId
        assert.ok(/^[a-f0-9]{32}$/.test(analysisId) && authorId==='' && analysisId===task)
        assert.equal(batchId,['B1','B2','B3','summary','review'][index])
        const rows=JSON.parse(lines.at(-1))
        const summary=index===3
        const review=index===4
        if(records&&review){
          assert.equal(rows.rules.length,14)
          assert.equal(rows.passages.length,21)
          assert.equal(new Set(rows.rules.map(r=>r.dimension)).size,7)
          for(const [i,r] of rows.rules.entries()){
            assert.equal(r.id,'R'+(i+1))
            assert.equal(r.action,records[3].candidates[i].action)
            assert.ok(!('confidence' in r || 'sources' in r))
          }
        }else if(review){
          assert.equal(rows.rules.length,1)
          assert.equal(rows.rules[0].id,'R1')
          assert.equal(rows.rules[0].action,candidate.action)
          assert.deepEqual(rows.rules[0].evidence,positions)
          for(const at of positions)assert.ok(rows.passages.some(p=>p.at===at&&p.text))
        }else if(summary){
          assert.equal(rows.length,3)
          for(const [i,r] of rows.entries()){
            assert.equal(r.batchId,'B'+(i+1))
            assert.equal(r.sampleId,'S'+(i+1))
            assert.equal(r.group,'G'+(i+1))
            if(records){
              assert.equal(r.candidates.length,10)
              for(const [n,c] of r.candidates.entries()){
                assert.equal(c.id,r.batchId+'.'+(n+1))
                if(!c.reviewOnly)assert.equal(c.action,records[i].candidates[n].action)
              }
              continue
            }
            assert.equal(r.candidates.length,1)
            assert.equal(r.candidates[0].action,candidate.action)
            assert.deepEqual(r.candidates[0].evidence,[positions[i]])
            assert.deepEqual(r.candidates[0].counterEvidence,[])
          }
          assert.ok(!content[0].text.includes('虚构教学样本'))
        }else{
          assert.ok(rows.length===7 && rows.every((r,i)=>r.at==='S'+(index+1)+'.P'+(i+1) &&
            r.offset===0 && r.size===r.text.length && input.system.includes('"'+r.at+'"')))
          const body=rows.map(r=>r.text).join('').trim().replaceAll('\r\n','\n')
          assert.ok(createHash('sha256').update(body).digest('hex')===digests[index])
        }
        const rule=review?{id:'R1',verdict:'支持',reason:'三段均只替换一项条件，再对照原先的解释能否成立。',
          evidence:positions,counterEvidence:[]}:
          {...candidate,evidence:summary?positions:[positions[index]],confidence:summary?'中':'低',
            ...(summary?{sources:['B1.1','B2.1','B3.1']}:{})}
        if(retry&&attempt===1)rule.counterEvidence=['S2.P7（不得把这段解释从段号中删掉）']
        if(records)assert.equal(records[index].batchId,batchId)
        // The local adapter emits only fixture content. The installed host
        // must still issue and authenticate its own fresh task identity.
        const answer=JSON.stringify({analysisId,batchId,authorId,candidates:records?records[index].candidates:[rule]})
        // Keep a real progress event visible to the screenshot assertion.
        await delay(700,undefined,{signal:input.signal})
        yield {type:'block-start',index:0,blockType:'text'}
        for(let i=0;i<answer.length;i+=32){
          input.signal.throwIfAborted()
          yield {type:'text-delta',index:0,text:answer.slice(i,i+32)}
        }
        yield {type:'block-end',index:0,block:{type:'text',text:answer}}
        yield {type:'usage',usage:{inputTokens:111,outputTokens:11,totalTokens:122}}
        appendFileSync(audit,'stop '+batchId+'\n')
        yield {type:'finish',reason:{kind:'stop'}}
      }
    })
  }
}

const auditFile=home=>join(home,'m1-calls.txt')
function beforeStart({home,profile}){
  const empty=join(home,'empty-credentials')
  mkdirSync(empty)
  const params=JSON.stringify({provider,model,digests,candidate,positions,audit:auditFile(home),retry,records})
  writeFileSync(join(profile,'wly-m1-offline-test.cjs'),
    '('+fixedAdapter.toString()+')(exports,require,'+params+')\n',{flag:'wx'})
  writeFileSync(join(profile,'cordis.patch.yml'),JSON.stringify([
    {id:'ui-settings-general',config:{welcomeNoticeVersion:'2026-09-28.1'}},
    {id:'credentials',config:{dshHome:empty,watch:false}},
    {id:'remote-connection',disabled:true},
    {id:'session-title-llm',disabled:true},
    {insert:[{id:'wly-m1-offline-test',name:'./wly-m1-offline-test.cjs'}]},
    {id:'agent-default-model',config:{provider,model}}
  ],null,2))
}

async function check(ctx){
  const {p,home,root,errors}=ctx
  const origin=new URL(p.url()).origin
  assert.equal(new URL(origin).hostname,'127.0.0.1')
  const api=origin+'/api/write-like-yourself/analysis/auto-'
  const report={carrier:'DSH Web',provider,model,packageSha256,seven,synthetic:true,starts:0,retries:0,installs:0,passed:false}
  const dialog=p.locator('dialog.wl-dialog')
  const button=name=>dialog.getByRole('button',{name,exact:true})
  const response=action=>p.waitForResponse(r=>r.url()===api+action)
  const capture=(name,locator=dialog)=>locator.screenshot({path:join(root,'m1-'+name+'.png'),animations:'disabled',caret:'hide'})
  const archive=()=>p.evaluate(k=>localStorage.getItem(k),key)
  const audit=()=>existsSync(auditFile(home))?readFileSync(auditFile(home),'utf8').trim().split('\n'):[]
  const poll=[]
  let install
  p.on('request',req=>{
    if(req.url()===api+'start')report.starts++
    if(req.url()===api+'resume')report.retries++
    if(req.url()===api+'install')report.installs++
  })
  p.on('response',res=>{
    if(res.url()===api+'status')poll.push(res.json())
    if(res.url()===api+'install')install=res
  })
  try{
    await openPanel(ctx)
    const initial=await archive()
    await button('创建 Skill').click()
    await button('高级设置').waitFor()
    assert.equal(await button('一键生成').isDisabled(),true)
    await capture('start')
    const [preflight]=await Promise.all([response('capabilities'),
      dialog.locator('input[aria-label="导入样本"]').setInputFiles(samples)])
    const {route,name,canInstall}=await preflight.json()
    report.effort=route.effort
    report.maxOutputTokens=route.maxTokens
    report.preflight=preflight.status()
    const session=preflight.request().postDataJSON().sessionId
    assert.ok(typeof session==='string' && session)
    assert.equal(preflight.status(),200)
    assert.equal(route.provider,provider)
    assert.equal(route.model,model)
    assert.equal(name,'my-law-paper')
    assert.equal(canInstall,true)
    await button('一键生成').click({trial:true})
    assert.match(await dialog.innerText(),/m1-fixture/)
    assert.match(await dialog.innerText(),/计费|收费|费用/)
    assert.match(await dialog.innerText(),/分析 3 批，汇总 1 次，独立复核 1 次/)
    assert.match(await dialog.innerText(),/再次发送已授权的部分或全部正文/)
    assert.match(await dialog.innerText(),/最多 5 次模型请求/)
    assert.equal(report.starts,0)
    assert.deepEqual(audit(),[])
    await capture('ready')
    const [start]=await Promise.all([response('start'),button('一键生成').click()])
    const data=start.request().postDataJSON()
    report.start=start.status()
    assert.ok(start.ok())
    assert.ok(data.sessionId===session && data.consent===true && data.name===name)
    assert.deepEqual(data.route,route)
    assert.equal(data.budget,5)
    assert.equal(data.snapshot.samples.length,3)
    for(const s of data.snapshot.samples)assert.deepEqual(Object.keys(s).sort(),['origin','text'])
    const analysisId=data.snapshot.analysisId
    const progress=dialog.locator('.wl-auto-progress')
    await progress.waitFor()
    assert.ok(await button('停止').isVisible())
    await progress.getByText(/已校验 [1-4]\/5/).waitFor()
    await capture('progress')
    const outcome=dialog.locator('.wl-auto-result')
    await outcome.waitFor()
    if(retry){
      const failed=(await Promise.all(poll)).find(s=>s.state==='error')
      assert.equal(failed?.code,'INVALID_REPLY')
      assert.equal(failed.retryable,true)
      assert.equal(failed.completed,1)
      assert.equal(failed.usage.totalTokens,244)
      report.beforeRetry={code:failed.code,completed:failed.completed,usage:failed.usage}
      assert.equal(report.installs,0)
      assert.equal(report.retries,0)
      assert.ok(!existsSync(join(home,'skills',name)))
      await capture('retry')
      assert.deepEqual(audit(),['start 0','stop B1','start 1','stop B2'])
      const [resume]=await Promise.all([response('resume'),button('重试失败步骤 · 最多增加 1 次收费请求').click()])
      assert.ok(resume.ok())
      const body=resume.request().postDataJSON()
      assert.ok(body.analysisId===analysisId && body.sessionId===session && body.consent===true)
      assert.deepEqual(body.route,route)
      assert.equal(body.budget,6)
      await progress.waitFor()
      await outcome.waitFor()
    }
    const states=await Promise.all(poll)
    const done=states.find(s=>s.state==='done')
    report.completed=done?.completed
    report.syntheticUsage=done?.usage
    if(!done)report.error=states.find(s=>s.error)?.code
    assert.ok(done,'No completed review')
    assert.equal(done.completed,5)
    assert.equal(done.attempts,retry?6:5)
    assert.equal(done.usage.totalTokens,retry?732:610)
    assert.ok(done.reply.analysisId===analysisId && done.reply.batchId==='summary')
    assert.deepEqual(done.adopted,expected)
    if(seven){
      assert.equal(done.reply.candidates.length,14)
      assert.deepEqual(done.batchCounts,[10,10,10])
      assert.deepEqual(done.reply.candidates[7].counterEvidence,['S3.P5'])
      assert.deepEqual(done.reply.candidates[11].counterEvidence,['S2.P5'])
    }
    assert.equal(done.reply.candidates[0].status,'candidate')
    report.adopted=done.adopted.length
    await outcome.getByRole('heading',{name:'已创建 /'+name,exact:true}).waitFor()
    assert.ok((await outcome.innerText()).includes('自动采用 '+expected.length+' 条'))
    assert.ok((await outcome.innerText()).includes(done.usage.totalTokens+' tokens'))
    assert.match(await outcome.innerText(),/尚未试写/)
    await capture('created')
    assert.equal(report.starts,1)
    assert.equal(report.retries,Number(retry))
    assert.equal(report.installs,1)
    assert.ok(install.ok())
    const saved=await install.json()
    assert.equal(saved.name,name)
    // DSH may publish commands asynchronously. Check the independent client
    // lookup and, below, the actual slash menu after reopening the page.
    assert.equal(typeof saved.active,'boolean')
    report.immediateRegistryLookup=saved.active
    assert.match(await outcome.innerText(),/命令已识别/)
    report.clientLookup=true
    report.install=install.status()
    const payload=install.request().postDataJSON()
    assert.ok(payload.analysisId===analysisId && payload.sessionId===session)
    assert.equal(payload.spec.traits.length,expected.length)
    assert.equal(payload.spec.traits[0].status,'auto')
    const preview=skillPreview(payload.spec)
    const folder=join(home,'skills',name)
    assert.deepEqual(readdirSync(join(home,'skills')),[name])
    assert.deepEqual(readdirSync(folder).sort(),['SKILL.md','references'])
    assert.equal(readdirSync(join(folder,'references')).length,8)
    const disk=Object.fromEntries(skillManifest.map(({path})=>[path,readFileSync(join(folder,path),'utf8')]))
    assert.deepEqual(disk,preview.files)
    assert.deepEqual(disk,JSON.parse(preview.request.split('\n').at(-1)))
    report.previewAndAgentMatch=true
    const profile=disk['references/style-profile.md']
    assert.match(profile,/自动采用，未经本人逐条确认/)
    if(seven){
      assert.deepEqual(payload.spec.traits.map(r=>r.dimension),['论证','篇章','句法'])
      for(const [i,r] of records[3].candidates.entries())assert.equal(profile.includes(r.action),expected.includes(i))
    }else{
      assert.ok(profile.includes(candidate.action))
      assert.ok(positions.every(pos=>profile.includes(pos)))
    }
    assert.match(disk['references/exemplars.md'],/未附原句/)
    const combined=Object.values(disk).join('\n')
    for(const text of texts)for(const paragraph of text.split('\n').filter(Boolean))assert.ok(!combined.includes(paragraph))
    const prose=s=>s.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'')
    const sentences=texts.flatMap(text=>text.split(/[。！？\n]/u).map(prose).filter(Boolean))
    const generated=prose(combined+JSON.stringify(payload.spec))
    for(const sentence of sentences)assert.ok(!generated.includes(sentence))
    report.noSampleSentences=true
    report.checkedSentences=sentences.length
    assert.ok(samples.every(s=>!combined.includes(s.name)))
    assert.ok(!combined.includes(analysisId) && !combined.includes(home))
    report.files=Object.keys(disk).length
    report.noSampleParagraphs=true
    const [download]=await Promise.all([p.waitForEvent('download'),button('导出技能 ZIP').click()])
    assert.equal(download.suggestedFilename(),name+'.zip')
    assert.ok(readFileSync(await download.path()).equals(Buffer.from(skillZip(name,disk))))
    report.zipMatches=true
    assert.equal(await archive(),initial)
    if(await button('关闭提示').isVisible())await button('关闭提示').click()

    // Opening a trial only prepares a draft. Editing an automatic rule is a
    // local revision and cannot overwrite the currently installed command.
    await button('立即试写').click()
    const prompt='只润色，保持原意和顺序。乙已签收信件。附件是否随信送达仍待核实。[待核] 仅凭签收记录，尚不足以认定乙已知悉附件内容。'
    await dialog.getByLabel('试写任务',{exact:true}).fill(prompt)
    assert.equal(await dialog.getByLabel('试写任务预览',{exact:true}).inputValue(),'/'+name+'\n'+prompt)
    await capture('trial-draft')
    report.trialSent=false
    await button('基于此版修改').click()
    const rule=dialog.locator('article.wl-trait').filter({hasText:seven?records[3].candidates[1].action:candidate.action}).first()
    await rule.getByText('自动采用，未经本人逐条确认',{exact:true}).waitFor()
    await rule.getByText('查看依据与适用范围',{exact:true}).click()
    await rule.scrollIntoViewIfNeeded()
    await capture('auto',rule)
    await rule.getByRole('button',{name:'本人确认',exact:true}).click()
    await rule.getByText('已确认',{exact:true}).waitFor()
    await capture('confirmed',rule)
    await button('撤销上一步').click()
    await rule.getByText('自动采用，未经本人逐条确认',{exact:true}).waitFor()
    assert.equal(report.installs,1)
    assert.equal(readFileSync(join(folder,'references/style-profile.md'),'utf8'),profile)
    report.confirmUndoLocal=true
    await button('关闭写作台').click()
    await dialog.waitFor({state:'hidden'})
    await p.reload({waitUntil:'domcontentloaded'})
    const editor=p.locator('[contenteditable=true]').last()
    await editor.focus()
    await editor.press('Control+a')
    await editor.press('Backspace')
    await p.keyboard.type('/'+name,{delay:35})
    await p.waitForFunction(name=>document.body.innerText.split('\n').filter(line=>line.includes(name)).length>=2,name)
    await p.screenshot({path:join(root,'m1-menu.png')})
    report.commandVisible=true
    await editor.press('Escape')
    await openPanel(ctx)
    await button('创建 Skill').click()
    await button('高级设置').click()
    for(const item of ['本人写作样本','空白通用框架','内置预设','参考其他作者'])await button(item).waitFor()
    await capture('advanced')
    report.manualChoices=4
    assert.equal(await archive(),initial)
    report.archiveUnchanged=true
    const batches=retry?['B1','B2','B2','B3','summary','review']:['B1','B2','B3','summary','review']
    assert.deepEqual(audit(),batches.flatMap((b,i)=>['start '+i,'stop '+b]))
    report.finishedStreams=batches
    assert.deepEqual(errors,[])
    report.passed=true
  }finally{
    report.attempts=audit().filter(line=>line.startsWith('start ')).length
    writeFileSync(join(root,retry?'m1-retry-result.json':'m1-fixed-host-result.json'),JSON.stringify(report,null,2)+'\n')
    console.log('M1 real Web transport, fixed content and usage',JSON.stringify(report))
  }
}

await run(check,{open:false,beforeStart,timeout:15000})
