// Optional, explicitly selected offline build for this source tree. No Playwright
// code is required at run time. Keep the compiler version pinned: its API is private.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join, dirname, posix } from 'node:path'

const require = createRequire(import.meta.url)

export function bundle(base) {
  const root = dirname(require.resolve('playwright/package.json'))
  if (require(join(root,'package.json')).version !== '1.62.1') {
    throw Error('The offline build requires Playwright 1.62.1')
  }
  const { babelTransform } = require(join(root,'lib/transform/babelBundle.js'))
  const modules = new Map()
  function visit(id) {
    if (modules.has(id)) return
    if (!/^\.\/(?:[\w-]+\/)*[\w.-]+\.(jsx?|mjs|css|png)$/.test(id)) throw Error('Unsupported file '+id)
    modules.set(id, null)
    const bytes = readFileSync(join(base,id))
    let code
    if (id.endsWith('.css') || id.endsWith('.png')) {
      const content = id.endsWith('.css') ? bytes.toString('utf8') : 'data:image/png;base64,'+bytes.toString('base64')
      code = 'module.exports='+JSON.stringify(content)
    } else {
      // The test compiler drops bare CSS imports. Treat them as text modules.
      const input = bytes.toString('utf8')
        .replace(/^import\s+(\w+)\s+from\s+['"](\.\/[^'"]+\.css)['"]/gm,'const $1 = require("$2")')
        .replace(/\bimport\((['"])(\.\/[^'"]+)\1\)/g,'Promise.resolve().then(()=>require("$2"))')
      const result = babelTransform('/** @jsxRuntime classic */\n'+input,id,false,[],[])
      code = result.code.split('//# sourceMappingURL=')[0]
      code = code.replace(/\brequire\((['"])([^'"]+)\1\)/g,(_,quote,dep)=>{
        if (!/^\.\.?\//.test(dep)) throw Error('Unexpected dependency '+dep)
        const resolved = './'+posix.join(posix.dirname(id),dep)
        visit(resolved)
        return 'require('+JSON.stringify(resolved)+')'
      })
    }
    modules.set(id,JSON.stringify(id)+':function(module,exports,require){\n'+code+'\n}')
  }
  visit('./client.jsx')
  return [
    'const WlyClient=(()=>{',
    'const factories={'+[...modules.values()].join(',\n')+'};',
    'const cache=Object.create(null);',
    'function load(id){',
    '  if(cache[id])return cache[id].exports;',
    '  const mod=cache[id]={exports:{}};',
    '  factories[id](mod,mod.exports,load);',
    '  return mod.exports;',
    '}',
    'return load("./client.jsx");',
    '})();'
  ].join('\n')
}
