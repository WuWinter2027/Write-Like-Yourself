// Windows-only offline DSH integration. Use a trusted TGZ after verify-package.
// Runs real plugin installation, not the source tree. The test never sends a message.
import fs from 'node:fs'
import path, {join} from 'node:path'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {spawn,execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {checkSkillPanel} from './skill-panel.mjs'
import {openPanel,checkRound2} from './skill-round2.mjs'
import {key} from '../profile.js'
const require=createRequire(import.meta.url)
const playwright=require('playwright')
const pkg=require('../package.json')
const tgz=path.resolve(process.argv[2]||'')
assert.ok(tgz.endsWith('.tgz') && fs.statSync(tgz).isFile(),'Supply a verified local .tgz')
const read = file => fs.readFileSync(file,'utf8')
const hostPath = process.env.PATH.split(path.delimiter).find(dir=>fs.existsSync(join(dir,'dsh.cmd')))
const host = hostPath && path.resolve(hostPath,'../../../..')
const dsh = host && join(host,'DeepSeek Harness.exe')
const cli = host && join(host,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')

function environment(root,home){
  const env={...process.env,ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,
    APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),HOME:join(root,'user'),USERPROFILE:join(root,'user'),
    TEMP:join(root,'temp'),TMP:join(root,'temp'),NO_PROXY:'127.0.0.1,localhost',HTTP_PROXY:'http://127.0.0.1:1',
    HTTPS_PROXY:'http://127.0.0.1:1',NODE_USE_ENV_PROXY:'1',npm_config_offline:'true'}
  for(const dir of ['user','roaming','local','temp'])fs.mkdirSync(join(root,dir),{recursive:true})
  return env
}

// Read the manifest, not the filename. The upgrade test only accepts these
// historical releases and checks the installed version again on rollback.
function upgradeSource(archive){
  const manifest=JSON.parse(execFileSync('tar',['-xOzf',archive,'package/package.json'],{windowsHide:true}))
  assert.equal(manifest.name,pkg.name)
  assert.ok(['0.3.1','0.4.0-rc.1','0.4.1'].includes(manifest.version),'Unsupported WLY upgrade source')
  return manifest.version
}

function install(root,archive=tgz,baseline=false){
  const previous=archive!==tgz?upgradeSource(archive):null
  const home=join(root,'home'), profile=join(home,'profiles/web')
  const dest=join(profile,'node_modules',pkg.name)
  const env=environment(root,home)
  const args=['--expose-internals',cli,'plugin','--profile','web','add',archive,'--offline','--store-dir=./.local-store']
  execFileSync(dsh,args,{cwd:root,env,windowsHide:true,timeout:60000,stdio:'pipe'})
  // Omit the first-run overlay only in this freshly created, disposable profile.
  fs.writeFileSync(join(profile,'cordis.patch.yml'),[
    '- id: ui-settings-general','  name: "@deepseek-ai/dsh-client-ui-settings-general"',
    '  config:','    welcomeNoticeVersion: 2026-09-28.1',''
  ].join('\n'))
  assert.ok(JSON.parse(read(join(profile,'package.json'))).dsh.profile.bundles.includes(pkg.name))
  if(baseline){
    assert.equal(JSON.parse(read(join(dest,'package.json'))).version,'0.4.0-rc.1')
    return {home,profile,dest}
  }
  if(previous){
    assert.equal(JSON.parse(read(join(dest,'package.json'))).version,previous)
    const client=execFileSync('tar',['-xOzf',archive,'package/client.js'],{windowsHide:true,maxBuffer:16*1024*1024})
    assert.ok(client.equals(fs.readFileSync(join(dest,'client.js'))),'Historical client differs from its archive')
    console.log('PASS DSH Web historical install and client comparison',previous)
    return {home,profile,dest}
  }
  assert.equal(JSON.parse(read(join(dest,'package.json'))).version,pkg.version)
  for(const file of pkg.files){
    assert.ok(fs.readFileSync(join(dest,file)).equals(fs.readFileSync(new URL('../'+file,import.meta.url))),file)
  }
  console.log('PASS DSH Web offline install and binary comparison',pkg.version)
  return {home,profile,dest}
}

async function start(root,home,port='0',accountModel=false){
  const env=environment(root,home)
  // Only the explicit single-sample live test uses the host's normal network.
  if(accountModel)for(const name of ['NO_PROXY','HTTP_PROXY','HTTPS_PROXY','NODE_USE_ENV_PROXY']){
    if(process.env[name]===undefined)delete env[name]
    else env[name]=process.env[name]
  }
  const proc=spawn(dsh,['--expose-internals',cli,'--profile','web','--no-open','--host','127.0.0.1','--port',port],{env,cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']})
  let logs=''
  function stop(){if(proc.exitCode===null&&!proc.killed)proc.kill()}
  process.once('exit',stop)
  return await new Promise((resolve,reject)=>{
    const fail=e=>{clearTimeout(timer);stop();reject(e)}
    const timer=setTimeout(()=>fail(new Error('Host timeout: '+logs.replace(/http\S+/g,'(URL)').slice(-900))),25000)
    proc.once('error',fail)
    proc.once('exit',code=>fail(new Error('Host exit '+code+': '+logs.replace(/http\S+/g,'(URL)').slice(-1200))))
    const push=chunk=>{
      logs+=chunk.toString('utf8')
      const url=logs.replace(/\x1b\[[0-9;]*m/g,'').match(/http:\/\/127\.0\.0\.1:\d+[^\s]*/)?.[0]
      if(!url)return
      clearTimeout(timer)
      resolve({url,stop,close:()=>new Promise(done=>{
        if(proc.exitCode!==null||proc.signalCode!==null)return done()
        proc.once('exit',done)
        stop()
      })})
    }
    proc.stdout.on('data',push); proc.stderr.on('data',push)
  })
}

export async function run(test,options={}){
  const root=fs.mkdtempSync(join(process.env.WLY_TEST_DIR||tmpdir(),'wly-web-'))
  console.log('Test workspace',root)
  const {home,profile}=install(root,options.legacy,options.baseline)
  options.beforeStart?.({home,profile})
  let server=await start(root,home,'0',options.accountModel===true)
  const {url}=server
  let browser,p
  try{
    browser=await playwright.chromium.launch({headless:true,executablePath:process.env.WLY_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run']})
    p=await browser.newPage({viewport:options.viewport||{width:1270,height:890},locale:'zh-CN',permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'})
    p.setDefaultTimeout(options.timeout||6000)
    const errors=[]
    p.on('pageerror',e=>{errors.push(e.message);console.error('Page',e.message.slice(0,300))})
    p.on('console',m=>{if(options.verbose&&(/wly|write-like/i.test(m.text())||m.type()==='error'))console.log('Console',m.text().replace(/http\S+/g,'(URL)').slice(0,320))})
    await p.route('**/*',route=>route.request().url().startsWith(new URL(url).origin+'/')?route.continue():route.abort())
    const button=name=>p.getByRole('button',{name,exact:true})
    const click=async name=>button(name).click()
    const label=name=>p.getByLabel(name,{exact:true})
    const snap=name=>p.screenshot({path:join(root,name+'.png')})
    const open=async (sidebar=false)=>{
      const btn=button('Write Like Yourself')
      await (sidebar?btn.first():btn.last()).click()
      await p.locator('dialog.wl-dialog').waitFor()
    }
    await p.goto(url,{waitUntil:'domcontentloaded'})
    await p.locator('button[aria-label="Write Like Yourself"],button:text-is("继续")').first().waitFor({timeout:15000})
    if(await button('继续').count())await click('继续')
    await p.waitForTimeout(500)
    if(await p.getByText('开始使用',{exact:true}).count()){
      await p.mouse.click(Math.round(p.viewportSize().width*.62),Math.round(p.viewportSize().height*.435))
      await p.waitForTimeout(250)
    }
    if(options.open!==false) await open(options.sidebar)
    const restart=async archive=>{
      const origin=new URL(url)
      await p.goto('about:blank')
      await server.close()
      install(root,archive)
      server=await start(root,home,origin.port)
      assert.equal(new URL(server.url).origin,origin.origin)
      await p.goto(server.url,{waitUntil:'domcontentloaded'})
      await openPanel({p,open})
    }
    await test({p,home,root,button,click,label,snap,open,errors,restart})
  }catch(e){
    if(p)await p.screenshot({path:join(root,'failure.png')}).catch(()=>{})
    throw e
  }finally{
    if(browser)await browser.close()
    await server.close()
  }
}

async function checkInstall(ctx){
  await openPanel(ctx)
  assert.ok((await ctx.p.locator('dialog.wl-dialog').innerText()).includes(pkg.version))
}

async function checkDiscovery({p,open,errors}){
  // No Enter, submit or model interaction. Restore a mock v0.3.1 archive in the
  // disposable origin and reopen the installed panel to check the storage key.
  const old={schema:'wly/1',samples:[{id:'old1',genre:'课程论文',origin:'本人亲笔',title:'旧版本模拟样本',text:'仍有待核实。'}],
    rules:[{id:'old2',genre:'通用',enabled:true,text:'保留限定语'},{id:'old3',genre:'通用',enabled:false,text:'旧偏好'}]}
  await p.evaluate(([k,data])=>localStorage.setItem(k,JSON.stringify(data)),[key,old])
  await p.reload({waitUntil:'domcontentloaded'})
  await openPanel({p,open})
  const dialog=p.locator('dialog.wl-dialog')
  await dialog.getByRole('button',{name:'文风档案',exact:true}).click()
  await dialog.getByText('旧版本模拟样本',{exact:false}).first().waitFor()
  const dir=path.dirname(tgz)
  const guide=join(dir,'Write-Like-Yourself-'+pkg.version+'-快速上手.pdf')
  if(fs.existsSync(guide)){
    const files=[guide,join(dir,'试用素材','原稿.txt'),join(dir,'试用素材','改稿.md')]
    await dialog.getByLabel('批量选择样本',{exact:true}).setInputFiles(files)
    await dialog.getByText('可导入 3 份',{exact:true}).waitFor({timeout:20000})
    await dialog.getByRole('button',{name:'取消导入',exact:true}).click()
    console.log('PASS Packaged PDF, TXT and MD read locally, cancelled before saving')
  }
  assert.deepEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),old)
  console.log('PASS wly/1 sample and enabled/disabled rules preserved')
  await p.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  const editor=p.locator('[contenteditable=true]').last()
  await editor.focus()
  await editor.press('Control+a')
  await editor.press('Backspace')
  await p.keyboard.type('/lin-paper-v2',{delay:35})
  await p.waitForTimeout(900)
  const matches=await p.locator('body').innerText()
  const lines=matches.split('\n').filter(x=>x.includes('lin-paper-v2'))
  console.log('DSH command results',lines.map(x=>x.slice(0,95)))
  assert.ok(lines.length>=2,'No /lin-paper-v2 suggestion')
  assert.deepEqual(errors,[])
  console.log('PASS DSH command discovery without invoking model')
}

async function checkUpgrade(ctx,legacy){
  const {p,click,label,restart,errors}=ctx
  const previous=upgradeSource(legacy)
  const panel=p.locator('dialog.wl-dialog')
  const version=async v=>assert.ok((await panel.innerText()).includes(v),'Panel version '+v)
  const data=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key)
  await openPanel(ctx)
  await version(previous)
  await click('文风档案')
  for(const genre of ['读书笔记','案例分析','课程论文']){
    await label('选择文体').selectOption(genre)
    await label('样本标题').fill('旧版示例'+genre)
    await label('样本内容').fill(genre+'。仅有签收记录时，尚不足以认定收件人已经阅读附件。')
    await click('保存样本')
  }
  for(const rule of ['保留限定语','先讨论例外']){
    await label('偏好范围').selectOption(rule==='保留限定语'?'通用':'课程论文')
    await label('文风偏好').fill(rule)
    await click('确认偏好')
  }
  await panel.getByRole('checkbox',{name:/先讨论例外/}).uncheck()
  const old=await data()
  assert.equal(old.schema,'wly/1')
  assert.equal(old.samples.length,3)
  assert.equal(old.rules.length,2)
  assert.equal(old.rules.filter(r=>r.enabled).length,1)
  assert.ok(old.rules.some(r=>r.genre==='通用'&&r.enabled))
  await click('数据管理')
  const saved=p.waitForEvent('download')
  await click('导出 JSON')
  const backup=read(await (await saved).path())
  assert.deepEqual(JSON.parse(backup),old)
  await restart(tgz)
  await version(pkg.version)
  await click('文风档案')
  await panel.getByText('旧版示例',{exact:false}).first().waitFor()
  assert.deepEqual(await data(),old)
  await label('文风偏好').fill('测试备份还原')
  await click('确认偏好')
  assert.equal((await data()).rules.length,3)
  await click('数据管理')
  await panel.locator('input[type=file][accept=".json"]').setInputFiles({
    name:'old.json',mimeType:'application/json',buffer:Buffer.from(backup)
  })
  await click('确认继续')
  assert.deepEqual(await data(),old)
  await restart(legacy)
  await version(previous)
  await click('文风档案')
  await panel.getByText('旧版示例',{exact:false}).first().waitFor()
  assert.deepEqual(await data(),old)
  assert.deepEqual(errors,[])
  console.log('PASS Same-origin DSH Web',previous,'→',pkg.version,'→',previous,
    'three genres, two rule states, JSON backup restored')
}

if(!dsh) throw Error('Missing DSH desktop CLI on PATH')
const mode=path.resolve(process.argv[1])===import.meta.filename ? process.argv[3]||'all' : null
if(mode)assert.ok(['all','panel','round2','upgrade'].includes(mode))
if(['all','panel'].includes(mode))await run(async ctx=>{await checkInstall(ctx);await checkSkillPanel(ctx)},{open:false,timeout:9000})
if(['all','round2'].includes(mode))await run(async ctx=>{
  await checkInstall(ctx)
  await checkRound2(ctx,process.env.WLY_SNAPSHOT_DIR)
  await checkDiscovery(ctx)
},{open:false,timeout:9000})
if(mode==='upgrade'){
  const legacy=path.resolve(process.argv[4]||'')
  assert.ok(legacy!==tgz&&legacy.endsWith('.tgz')&&fs.statSync(legacy).isFile(),
    'Supply the original 0.3.1, 0.4.0-rc.1 or 0.4.1 TGZ as the final argument')
  await run(ctx=>checkUpgrade(ctx,legacy),{open:false,legacy,timeout:9000})
}
