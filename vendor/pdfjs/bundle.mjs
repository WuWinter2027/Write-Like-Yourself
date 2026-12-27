/**
 * One-time vendor rebuild, separate from the application build.
 * Usage: node vendor/pdfjs/bundle.mjs /path/to/pdfjs-dist
 * Requires pdfjs-dist 5.6.205 and esbuild 0.28.2.
 */
import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const esbuild = require('esbuild')
const base = dirname(fileURLToPath(import.meta.url))
const vendor = process.argv[2] || dirname(require.resolve('pdfjs-dist/package.json'))
const get = f => readFileSync(join(vendor, f), 'utf8')
assert.equal(esbuild.version, '0.28.2')
assert.equal(JSON.parse(get('package.json')).version, '5.6.205')
copyFileSync(join(vendor, 'LICENSE'), join(base,'LICENSE'))
writeFileSync(join(base,'CMAPS-LICENSE'), get('cmaps/LICENSE').replace(/[ \t]+$/gm,''))

// The only bundled CMaps are the Adobe simplified/traditional Chinese sets.
// No lookup on disk, no remote URL, no assets copied from application users.
const cmaps = {}
for(const file of readdirSync(join(vendor,'cmaps')).sort()) {
  if (!/^(?:Adobe-(?:CNS1|GB1)-|Uni(?:CNS|GB)-|GB|B5|ETen|ETHK|HK|CNS)[\w-]*\.bcmap$/u.test(file)) continue
  cmaps[file]=readFileSync(join(vendor,'cmaps',file)).toString('base64')
}
assert.ok(cmaps['UniGB-UCS2-H.bcmap'] && cmaps['Adobe-CNS1-UCS2.bcmap'])
writeFileSync(join(base,'cmaps.mjs'),
  '// Generated with bundle.mjs, Adobe CMap data from pdfjs-dist. See CMAPS-LICENSE.\nexport default '+
  JSON.stringify(cmaps,null,1)+'\n')

function change(text,old,replacement){
  assert.match(text,old)
  return text.replace(old,replacement)
}
function strip(text){
  let t=change(text,/^const isNodeJS = .*;$/m,'const isNodeJS = false;')
  t=t.replaceAll('import.meta.url','"about:blank"')
  // Neither the generic loader nor any image codec may do network/file I/O.
  return t
}
let core=strip(get('build/pdf.worker.mjs'))
core=change(core,/globalThis\.pdfjsWorker = \{[\s\S]*?^};/m,'')
core=change(core,/if \(typeof window === "undefined" && !isNodeJS .*?\) \{\s*this\.initializeFromPort\(self\);\s*}/,'')
core=change(core,/hashOriginal\.toHex\(\), hashModified\?\.toHex\(\) \?\? null/,'__hex(hashOriginal), hashModified ? __hex(hashModified) : null')
core=change(core,/const mod = await import\([\s\S]*?\bpath\);/,'const mod = __blockedFetch();')
let display=strip(get('build/pdf.mjs'))
display=change(display,/globalThis\.pdfjsLib = \{[\s\S]*?^};/m,'')
display=change(display,/const SCALE_MATRIX = new DOMMatrix\(\);/,'const SCALE_MATRIX = null;')
display=change(display,/return globalThis\.pdfjsWorker\?\.WorkerMessageHandler \|\| null;/,'return LocalWorker;')
display=change(display,/const worker = await import\([\s\S]*?this\.workerSrc\);/,'const worker = __blockedFetch();')
display=change(display,/static #isWorkerDisabled = false;/,'static #isWorkerDisabled = true;')
display='import { WorkerMessageHandler as LocalWorker } from "local-core";\n'+display
display=change(display,/^export \{.*\};$/m,'export { getDocument };')
const out=await esbuild.build({
  write:false, bundle:true, minify:true, format:'iife',globalName:'LocalParser',target:'chrome110',platform:'browser',
  stdin:{contents:display,sourcefile:'pdf.mjs',loader:'js'},
  plugins:[{name:'local-core',setup(build){
    build.onResolve({filter:/^local-core$/},()=>({path:'parser',namespace:'local-core'}))
    build.onLoad({filter:/.*/,namespace:'local-core'},()=>({contents:core,loader:'js'}))
  }}],
  legalComments:'none'
})
const body=out.outputFiles[0].text
assert.ok(!body.includes('import.meta'))
const prelude = [
  '// Local, text-only build derived from Mozilla PDF.js 5.6.205. Copyright 2024 Mozilla Foundation.',
  '// Generated and modified by bundle.mjs. See LICENSE, CMAPS-LICENSE and NOTICE.md.',
  'export function parserFactory() {',
  '"use strict";',
  'const __blockedFetch = () => { throw new Error("External resource disabled") };',
  'const fetch = __blockedFetch;',
  'const __hex = a => Array.from(a, n=>n.toString(16).padStart(2,"0")).join("");',
  'const Math = Object.create(globalThis.Math);',
  'class Map extends globalThis.Map { getOrInsertComputed(k,f){ if(!this.has(k))this.set(k,f(k));return this.get(k) } }',
  'class WeakMap extends globalThis.WeakMap { getOrInsertComputed(k,f){ if(!this.has(k))this.set(k,f(k));return this.get(k) } }',
  body,
  'return LocalParser.getDocument;',
  '}',
  ''
].join('\n')
writeFileSync(join(base,'engine.mjs'),prelude)
