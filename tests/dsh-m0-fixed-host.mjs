// node tests/dsh-m0-fixed-host.mjs <verified-local.tgz>
// Exercise the real Web transport and DSH's adapter registry. Only the model
// response and usage are synthetic. No account, external endpoint or HTTP mock.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {run} from './dsh-package.mjs'
import {openPanel} from './skill-round2.mjs'
import {key} from '../profile.js'

const provider='wly-offline',model='m0-fixture'
const filename='01-签收记录.md'
const file=readFileSync(new URL('../docs/DSH实测/样本/'+filename,import.meta.url))
const source=file.toString('utf8').trim().replaceAll('\r\n','\n')
const digest=createHash('sha256').update(source).digest('hex')
const candidate={dimension:'论证',genre:'课程论文',trigger:'两种解释都能说明同一份记录时',
  action:'先分别列出两种解释，再只改动一个条件，比较判断的依据是否改变。',
  exception:'仅润色时不补充假设。',evidence:['S1.P4','S1.P6'],counterEvidence:[],confidence:'低'}
for(const name of Object.keys(process.env)){
  if(/^(DSH_|DEEPSEEK_|OPENAI_|ANTHROPIC_)|(_API_KEY|_TOKEN|_SECRET)$/i.test(name))delete process.env[name]
}

// Serialized into the disposable profile only. The adapter has no access to
// WLY internals, the browser's draft, a shared plan or a previously saved reply.
function fixedAdapter(exports,require,{provider,model,digest,candidate}){
  const assert=require('node:assert/strict')
  const {createHash}=require('node:crypto')
  exports.name='wly-offline-test'
  exports.inject=['llm','webServer']
  exports.apply=ctx=>{
    assert.equal(ctx.webServer.host,'127.0.0.1')
    let calls=0
    const info={provider,id:model,name:'M0 本机固定回执',inputModalities:['text']}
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
        assert.equal(++calls,1)
        assert.ok(input.provider===provider && input.model===model && input.purpose==='wly-style-analysis')
        assert.ok(input.sessionId===undefined && !input.tools?.length && !input.toolHistory)
        assert.ok(input.messages.length===1 && input.messages[0].role==='user')
        const content=input.messages[0].content
        assert.ok(content.length===1 && content[0].type==='text')
        const lines=content[0].text.split('\n')
        const {analysisId,batchId,authorId}=JSON.parse(lines.at(-2))
        assert.ok(/^[a-f0-9]{32}$/.test(analysisId) && batchId==='B1' && authorId==='')
        const rows=JSON.parse(lines.at(-1))
        assert.ok(rows.length===7 && rows.every((r,i)=>r.at==='S1.P'+(i+1) &&
          r.offset===0 && r.size===r.text.length && input.system.includes('"'+r.at+'"')))
        const body=rows.map(r=>r.text).join('').trim().replaceAll('\r\n','\n')
        assert.ok(createHash('sha256').update(body).digest('hex')===digest)
        const answer=JSON.stringify({analysisId,batchId,authorId,candidates:[candidate]})
        yield {type:'block-start',index:0,blockType:'text'}
        for(let i=0;i<answer.length;i+=32){
          input.signal.throwIfAborted()
          yield {type:'text-delta',index:0,text:answer.slice(i,i+32)}
        }
        yield {type:'block-end',index:0,block:{type:'text',text:answer}}
        yield {type:'usage',usage:{inputTokens:111,outputTokens:11,totalTokens:122}}
        yield {type:'finish',reason:{kind:'stop'}}
      }
    })
  }
}

function beforeStart({home,profile}){
  const empty=join(home,'empty-credentials')
  mkdirSync(empty)
  const params=JSON.stringify({provider,model,digest,candidate})
  writeFileSync(join(profile,'wly-offline-test.cjs'),
    '('+fixedAdapter.toString()+')(exports,require,'+params+')\n',{flag:'wx'})
  writeFileSync(join(profile,'cordis.patch.yml'),JSON.stringify([
    {id:'ui-settings-general',config:{welcomeNoticeVersion:'2026-09-28.1'}},
    {id:'credentials',config:{dshHome:empty,watch:false}},
    {id:'remote-connection',disabled:true},
    {id:'session-title-llm',disabled:true},
    {insert:[{id:'wly-offline-test',name:'./wly-offline-test.cjs'}]},
    {id:'agent-default-model',config:{provider,model}}
  ],null,2))
}

async function check(ctx){
  const {p,home,root,errors}=ctx
  const origin=new URL(p.url()).origin
  assert.equal(new URL(origin).hostname,'127.0.0.1')
  const api=origin+'/api/write-like-yourself/analysis/'
  const report={carrier:'DSH Web',provider,model,synthetic:true,requests:0,passed:false}
  const dialog=p.locator('dialog.wl-dialog')
  const card=dialog.getByRole('region',{name:'单篇直调'})
  const click=name=>dialog.getByRole('button',{name,exact:true}).click()
  const response=action=>p.waitForResponse(r=>r.url()===api+action)
  const capture=name=>card.screenshot({path:join(root,name+'.png'),animations:'disabled',caret:'hide'})
  p.on('request',req=>{if(req.url()===api+'jobs')report.requests++})
  try{
    await openPanel(ctx)
    await click('创建 Skill')
    if(await dialog.getByRole('button',{name:'高级设置',exact:true}).count())await click('高级设置')
    await click('本人写作样本')
    await dialog.getByLabel('导入临时样本',{exact:true}).setInputFiles({
      name:filename,mimeType:'text/markdown',buffer:file
    })
    await dialog.getByRole('checkbox',{name:'选择样本 01-签收记录'}).waitFor()
    await dialog.getByRole('checkbox',{name:'允许将所选原文交给 DSH 分析'}).check()
    const [cap]=await Promise.all([response('capabilities'),click('预览分析材料 →')])
    const info=await cap.json()
    report.preflight=cap.status()
    report.code=info.code
    const session=cap.request().postDataJSON().sessionId
    assert.ok(typeof session==='string' && session)
    assert.equal(cap.status(),200)
    assert.equal(info.route.provider,provider)
    assert.equal(info.route.model,model)
    await card.getByText(/当前会话模型/).waitFor()
    await card.getByText(/wly-offline.*m0-fixture/).waitFor()
    await capture('fixed-host-preflight')
    const id=await dialog.locator('[data-analysis-id]').textContent()
    assert.equal(report.requests,0)
    const [res]=await Promise.all([response('jobs'),click('发送单篇并带回候选')])
    const data=res.request().postDataJSON(),result=await res.json()
    Object.assign(report,{http:res.status(),code:result.code,finish:result.finish,parts:result.parts,
      syntheticUsage:result.usage,status:result.reply?.candidates?.[0]?.status})
    assert.equal(res.status(),200)
    assert.ok(data.sessionId===session && data.consent===true)
    assert.deepEqual(data.route,info.route)
    assert.ok(data.snapshot.analysisId===id && result.reply.analysisId===id)
    assert.equal(result.finish,'stop')
    assert.equal(result.reply.batchId,'B1')
    assert.equal(result.reply.authorId,'')
    assert.ok(result.parts>1)
    assert.equal(result.usage.totalTokens,122)
    assert.deepEqual(result.reply.candidates,[{...candidate,source:'sample',resolution:'',status:'candidate'}])
    await card.getByText(/待确认/).first().waitFor()
    assert.match(await card.innerText(),/B1 已校验 1\/1 批/)
    assert.match(await card.innerText(),/122 tokens/)
    assert.ok((await card.innerText()).includes(candidate.action))
    assert.ok((await dialog.locator('[data-analysis-id]').textContent())===id)
    await capture('fixed-host-candidate')
    await click('审阅画像 →')
    const rows=dialog.locator('.wl-trait')
    await rows.first().waitFor()
    assert.equal(await rows.count(),1)
    assert.match(await rows.first().innerText(),/待确认/)
    assert.equal(report.requests,1)
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null)
    assert.ok(!existsSync(join(home,'skills'))||readdirSync(join(home,'skills')).length===0)
    assert.deepEqual(errors,[])
    report.passed=true
  }finally{
    writeFileSync(join(root,'fixed-host-result.json'),JSON.stringify(report,null,2))
    console.log('M0 local adapter, simulated content and usage',JSON.stringify(report))
  }
}

await run(check,{open:false,beforeStart,timeout:15000})
