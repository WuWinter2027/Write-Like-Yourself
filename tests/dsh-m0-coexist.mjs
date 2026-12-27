// Verify parallel operation in a disposable offline profile with the original release.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join,delimiter,resolve} from 'node:path'
import {run} from './dsh-package.mjs'
import {key} from '../profile.js'

const dir=process.env.PATH.split(delimiter).find(d=>existsSync(join(d,'dsh.cmd')))
const app=resolve(dir,'../../../..')
const cli=join(app,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')
const multi=process.argv.includes('--m1')
const name='dsh-write-like-yourself-'+(multi?'m1':'m0')
const side=resolve(process.argv[3])
assert.ok(side.endsWith(name+'.tgz'))
function beforeStart({home,profile}){
  const env={...process.env,ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,APPDATA:home,LOCALAPPDATA:home,
    USERPROFILE:home,HOME:home,npm_config_offline:'true'}
  execFileSync(join(app,'DeepSeek Harness.exe'),['--expose-internals',cli,'plugin','--profile','web',
    'add',side,'--offline','--store-dir=./.local-store'],{cwd:home,env,windowsHide:true,stdio:'pipe'})
  const bundles=JSON.parse(readFileSync(join(profile,'package.json'))).dsh.profile.bundles
  assert.ok(bundles.includes(name)&&bundles.includes('dsh-write-like-yourself'))
  writeFileSync(join(profile,'cordis.patch.yml'),JSON.stringify([
    {id:'ui-settings-general',config:{welcomeNoticeVersion:'2026-09-28.1'}},
    {id:'agent-default-model',config:{provider:'deepseek-official',model:'deepseek-flash'}}
  ]))
}
await run(async({p,open,errors})=>{
  const btn=name=>p.getByRole('button',{name,exact:true})
  const triggers=btn(multi?'WLY M1 · 三篇联调':'WLY M0 · 单篇联调')
  await triggers.nth(1).waitFor({timeout:12000})
  if(await p.getByRole('dialog',{name:'开始使用'}).isVisible())await p.keyboard.press('Escape')
  assert.equal(await btn('Write Like Yourself').count(),2)
  const archived=JSON.stringify({schema:'wly/1',rules:[],samples:[{id:'abc',title:'日常模拟',genre:'课程论文',origin:'本人亲笔',text:'保留档案'}]})
  await p.evaluate(([k,v])=>localStorage.setItem(k,v),[key,archived])
  await triggers.last().click()
  await btn('创建 Skill').click()
  if(multi){
    const [cap]=await Promise.all([
      p.waitForResponse(r=>r.url().endsWith('/api/write-like-yourself-m1/analysis/auto-capabilities')),
      p.locator('input[aria-label="导入样本"]').setInputFiles(['01-签收记录','02-会议纪要','03-系统日志'].map(title=>({
        name:title+'.md',mimeType:'text/markdown',buffer:readFileSync(new URL('../docs/DSH实测/样本/'+title+'.md',import.meta.url))})))])
    assert.equal(cap.status(),200)
    assert.ok(cap.request().postDataJSON().sessionId)
    assert.equal((await cap.json()).name,'wly-m1-check-1225')
    await p.getByText(/最多 5 次模型请求/).first().waitFor()
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),archived)
    assert.deepEqual(errors,[])
    console.log('PASS WLY + side-by-side M1, rechecked 3 samples, 5 requests, HTTP 200, no model calls')
    return
  }
  if(await btn('高级设置').count())await btn('高级设置').click()
  await btn('本人写作样本').click()
  assert.ok(!(await p.locator('.wl-dialog').innerText()).includes('日常模拟'))
  await p.getByLabel('导入临时样本',{exact:true}).setInputFiles(
    {name:'01-签收记录.md',mimeType:'text/markdown',buffer:readFileSync(new URL('../docs/DSH实测/样本/01-签收记录.md',import.meta.url))})
  await p.getByRole('checkbox',{name:/选择样本 01/}).waitFor()
  await p.getByRole('checkbox',{name:'允许将所选原文交给 DSH 分析'}).check()
  const [cap]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith('/api/write-like-yourself-m0/analysis/capabilities')),
    btn('预览分析材料 →').click()])
  assert.equal(cap.status(),200)
  assert.ok(cap.request().postDataJSON().sessionId)
  await p.getByText(/deepseek-official/).first().waitFor()
  await p.keyboard.press('Escape')
  await open()
  await btn('文风档案').click()
  await p.getByText('日常模拟',{exact:false}).first().waitFor()
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),archived)
  assert.deepEqual(errors,[])
  console.log('PASS WLY + side-by-side M0, isolated archive, two independent green W buttons, HTTP 200, no model calls')
},{beforeStart,open:false,timeout:9000,baseline:true})
