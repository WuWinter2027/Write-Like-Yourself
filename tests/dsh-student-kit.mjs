// node tests/dsh-student-kit.mjs <extracted Windows kit TGZ> [--capture]
// Disposable DSH Web only. No credentials or model requests.
import {run} from './dsh-package.mjs'
import {openPanel} from './skill-round2.mjs'
import {join,dirname,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {statSync,readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'

const archive=resolve(process.argv[2]), kit=dirname(dirname(archive))
const capture=process.argv.includes('--capture')
const pkg=createRequire(import.meta.url)('../package.json')
await run(async ctx=>{
  const {p,errors,root}=ctx
  let calls=0
  p.on('request',r=>{if(r.url().includes('/analysis/auto-start')||r.url().endsWith('/analysis/jobs'))calls++})
  await openPanel(ctx)
  const dialog=p.locator('dialog.wl-dialog')
  const click=name=>dialog.getByRole('button',{name,exact:true}).click()
  const shot=name=>dialog.screenshot({path:join(root,'student-'+name+'.png'),animations:'disabled'})
  assert.ok((await dialog.innerText()).includes(pkg.version))
  await click('对照审读')
  await click('载入示例 ↗')
  await click('本地检查')
  await dialog.getByRole('heading',{name:'有 3 处值得复核',exact:true}).waitFor()
  await shot('compare')
  await click('快速提示词')
  await shot('quick')
  console.log('PASS local reading exercise, three changes flagged, current panel version')
  if(!capture){
    const guide=join(kit,'02-WLY图文说明书.pdf')
    const files=[guide,...['原稿.txt','改稿.txt'].map(f=>join(kit,'试用素材',f))]
    files.forEach(f=>assert.ok(statSync(f).size>100))
    await click('文风档案')
    await dialog.getByLabel('批量选择样本',{exact:true}).setInputFiles(files)
    await dialog.getByText('可导入 3 份',{exact:false}).waitFor({timeout:20000})
    await click('取消导入')
    // Isolate this static local-file test from DSH's loopback-only route handler.
    const page=await p.context().browser().newPage({locale:'zh-CN'})
    const local=join(kit,'01-双击这里开始.html')
    assert.ok(readFileSync(local,'utf8').includes(pkg.version))
    await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort())
    await page.goto(pathToFileURL(local).href)
    const field=page.locator('#path')
    assert.equal(await field.inputValue(),archive)
    assert.equal(await page.locator('#copy').isEnabled(),true)
    assert.ok(await page.evaluate(()=>Array.from(document.images).every(i=>i.naturalWidth>0)))
    assert.ok(await page.evaluate(()=>document.querySelector('a[href$=".pdf"]').href.endsWith(encodeURIComponent('02-WLY图文说明书.pdf'))))
    // Replace the clipboard with an in-page collector; never touch the real clipboard.
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.copied=s}}}))
    await page.locator('#copy').click()
    assert.equal(await page.evaluate(()=>window.copied),archive)
    await page.screenshot({path:join(root,'student-guide.png'),fullPage:true})
    for(const width of [390,1024]){
      await page.setViewportSize({width,height:850})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    await page.close()
    console.log('PASS Chinese path, offline path copy, images, PDF link, layout, PDF + two TXT imports')
  }
  assert.deepEqual(errors,[])
  assert.equal(calls,0)
},{open:false,timeout:9000})
