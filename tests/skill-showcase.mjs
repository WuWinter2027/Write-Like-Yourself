// Offline reader for the exact nine strings returned by skillPreview().
import {dimensions, skillManifest} from '../skill-kit.js'

const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;').replaceAll('\r','&#13;')
const number = i => String(i+1).padStart(2,'0')
const profile = 'references/style-profile.md'

// Only numbered rules under the seven profile headings count. Shared workflow
// instructions and the evidence index can also mention these dimensions.
function coverage(text) {
  const totals = dimensions.map(()=>0)
  let active = -1
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('## ')) active = dimensions.indexOf(line.slice(3))
    else if (active>=0 && /^\d+\. /.test(line)) totals[active]++
  }
  return totals
}

// Interpret only the block types emitted by the generator. Never render HTML,
// arbitrary Markdown links or images supplied by the model.
function reading(text, path) {
  const lines = text.split(/\r?\n/), blocks = []
  let i = 0
  if (lines[0]==='---') {
    const end = lines.indexOf('---',1)
    if (end>0) {
      blocks.push('<pre class="meta">'+escape(lines.slice(0,end+1).join('\n'))+'</pre>')
      i = end+1
    }
  }
  while (i<lines.length) {
    const line = lines[i++]
    if (!line) continue
    const heading = /^(#{1,3}) (.+)$/.exec(line)
    if (heading) {
      const level = heading[1].length+1
      const dim = path===profile && level===3 ? dimensions.indexOf(heading[2]) : -1
      const id = dim>=0 ? ` id="dim-${dim}"` : ''
      blocks.push(`<h${level}${id}>${escape(heading[2])}</h${level}>`)
    } else if (line.startsWith('|') && /^\|(?: --- \|)+$/.test(lines[i])) {
      i++
      const cells = line.slice(1,-1).split('|').map(cell=>'<th scope="col">'+escape(cell.trim())+'</th>')
      blocks.push('<div class="table" tabindex="0"><table><thead><tr>'+cells.join('')+'</tr></thead></table></div>')
    } else if (/^\d+\. /.test(line)) {
      const split = line.indexOf(' ')
      blocks.push('<p class="item"><b>'+escape(line.slice(0,split))+'</b>'+escape(line.slice(split+1))+'</p>')
    } else if (/^\s*- /.test(line)) {
      blocks.push('<p class="bullet">'+escape(line.trimStart().slice(2))+'</p>')
    } else {
      blocks.push(line==='未指定，不推断。' ? '<p class="empty">'+line+'</p>' : '<p>'+escape(line)+'</p>')
    }
  }
  return blocks.join('\n')
}

const css = `
*{box-sizing:border-box}
:root{--ink:#193430;--muted:#536861;--accent:#096453;--line:#d7e1d9;--paper:#fafbf7;--serif:"Songti SC","Noto Serif CJK SC","SimSun",serif}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.7 "PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
a{color:inherit;text-decoration:none}a:hover,summary:hover,button:hover{color:var(--accent);text-decoration:underline}
:focus-visible{outline:3px solid #be6b30;outline-offset:3px}
header,main,footer{width:min(1100px,92%);margin:auto}
.mast,.row,.file,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.mast,footer{justify-content:space-between;padding:20px 0;color:var(--muted);font-size:14px}
.mast{border-bottom:1px solid var(--line);font-family:Georgia,serif;font-weight:bold;letter-spacing:.065em}
.state{font:14px/1.8 sans-serif;letter-spacing:0;background:#f4e9d1;color:#754411;padding:2px 12px;border-radius:4px}
h1,h2,h3,h4{font-family:var(--serif);line-height:1.4;text-wrap:pretty}
h1{font-size:clamp(30px,4vw,44px);margin:0}header .row{margin-top:32px}
code,pre{font:14px/1.7 Consolas,monospace}
.row code{background:#e0eee6;color:var(--accent);border-radius:4px;padding:4px 10px}
header p{margin:12px 0 22px;color:var(--muted)}
dl{display:flex;gap:12px 36px;flex-wrap:wrap;margin:0 0 18px}
dt{color:var(--muted);font-size:13px}dd{font-size:18px;font-weight:600;margin:2px 0}
.dims{display:grid;grid-template-columns:repeat(7,1fr);gap:6px}
.dims a{display:flex;flex-direction:column;text-align:center;border:1px solid var(--line);padding:8px 0;border-radius:5px;background:white}
.dims small{color:var(--muted)}.dims .used{background:var(--accent);border-color:var(--accent);color:white}.used small{color:inherit}
main{display:grid;grid-template-columns:185px minmax(0,1fr);gap:36px;margin-top:40px;align-items:start}
nav{position:sticky;top:24px;max-height:calc(100vh - 42px);overflow:auto;font-size:15px}
nav a{display:block;padding:8px 10px;border-left:3px solid transparent}
nav a[aria-current]{color:var(--accent);border-color:currentColor;background:#e3efe7;font-weight:bold}
nav span,.file span{color:var(--muted);font:13px Consolas,monospace;margin-right:12px}
nav>a:first-child{font-size:13px;color:var(--muted);border-bottom:1px solid var(--line);padding-bottom:12px;margin-bottom:8px}
article{background:white;border:1px solid var(--line);border-radius:9px;margin-bottom:26px;padding:clamp(18px,4vw,48px);scroll-margin-top:20px}
.file{color:var(--accent);font-size:14px;border-bottom:1px solid var(--line);padding-bottom:14px}
.file code{color:var(--muted);font-size:13px}
.body{line-height:1.95}.body p{margin:12px 0}.body h2{font-size:27px;margin:24px 0 14px}
.body h3{font-size:21px;margin:30px 0 10px;color:var(--accent);scroll-margin-top:24px}
.body h3:target{background:#fff1cc}.body h4{font-size:17px;margin:20px 0 8px}
.body .item,.body .bullet{padding-left:1.8em;position:relative}.item b,.bullet:before{position:absolute;left:0;color:var(--accent)}
.bullet:before{content:"•";left:6px}.body .bullet{margin:5px 0}
.body .empty{color:var(--muted);font-size:14px;margin:0}
pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px;border-radius:5px;background:#f1f5ef}
.meta{font-size:13px;color:var(--muted);margin-top:22px}
.table{overflow:auto}table{width:100%;border-collapse:collapse}
th{font-size:14px;padding:8px;min-width:6em;background:#f3f6f2;border:1px solid var(--line)}
details{border-top:1px solid var(--line);margin-top:25px;padding-top:14px}
summary,button{color:var(--accent);font-size:14px;cursor:pointer}
button{margin-top:10px;background:white;border:1px solid var(--line);border-radius:4px;padding:6px 12px}
details pre{max-height:65vh;overflow:auto}footer{border-top:1px solid var(--line)}
@media(max-width:800px){
  main{display:block;margin-top:24px}nav{position:static;max-height:none;display:grid;grid-template-columns:repeat(3,1fr);margin-bottom:18px}
  nav a{padding:6px 2px;font-size:14px}nav span{margin-right:4px}nav>a:first-child{grid-column:1/-1}
  .dims{grid-template-columns:repeat(4,1fr)}.file{gap:4px 12px}.body h2{font-size:24px}
}
@media(max-width:440px){nav{grid-template-columns:repeat(2,1fr)}.body{font-size:15px}dl{gap:12px 20px}}
@media print{body{background:white;font-size:11pt}nav,details,footer{display:none}main{display:block}article{break-before:page;border:none;padding:0}.dims .used,.dims .used small{color:black}h2,h3,h4{break-after:avoid}th{min-width:0}}
`

const script = `
const links = Array.from(document.querySelectorAll('nav a[href^="#file-"]'))
const articles = Array.from(document.querySelectorAll('article'))
let current
function update() {
  const index = articles.findLastIndex(el=>el.getBoundingClientRect().top<=window.innerHeight*.3)
  if (index===current) return
  if (links[current]) links[current].removeAttribute('aria-current')
  if (links[index]) links[index].setAttribute('aria-current','location')
  current=index
}
addEventListener('scroll',update,{passive:true})
addEventListener('resize',update)
update()
for (const detail of document.querySelectorAll('details')) {
  const button = detail.querySelector('button'), code = detail.querySelector('code')
  button.hidden = false
  button.onclick = async ()=>{
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = '已复制'
    } catch {
      const range = document.createRange(), selection = getSelection()
      range.selectNodeContents(code)
      selection.removeAllRanges()
      selection.addRange(range)
      button.textContent = '已选中原文，请手动复制'
    }
    setTimeout(()=>button.textContent='复制原文',2800)
  }
}
`

export function showcase({files,name,model,counts,source}) {
  if (!files || skillManifest.some(({path})=>typeof files[path]!=='string')) throw Error('需要完整的九份 Skill 文件。')
  const totals = coverage(files[profile])
  if (!Number.isInteger(counts) || counts!==totals.reduce((a,b)=>a+b,0)) throw Error('采用数量与七维画像的规则总数不符。')
  const links = skillManifest.map(({label},i)=>`<a href="#file-${i}"><span>${number(i)}</span>${escape(label)}</a>`)
  const matrix = dimensions.map((dim,i)=>`<a class="${totals[i]?'used':''}" href="#dim-${i}">
    <b>${escape(dim)}</b><small>${totals[i]?totals[i]+' 条':'未指定'}</small></a>`)
  const articles = skillManifest.map(({path,label},i)=>`<article id="file-${i}" aria-label="${escape(label)}">
    <div class="file"><strong><span>${number(i)}</span>${escape(label)}</strong><code>${escape(path)}</code></div>
    <div class="body">${reading(files[path],path)}</div>
    <details><summary>查看 Markdown 原文</summary><button type="button" hidden aria-live="polite">复制原文</button>
    <pre><code>${escape(files[path])}</code></pre></details></article>`)
  const command = '/'+escape(name).replace(/^\//,'')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${command} · 写作 Skill 预览</title><style>${css}</style></head>
<body id="top"><header>
<div class="mast">Write Like Yourself <span class="state">本地预览 · 未安装</span></div>
<div class="row"><h1>写作 Skill 预览</h1><code>${command}</code></div>
<p>${escape(source)}</p>
<dl><div><dt>分析模型</dt><dd>${escape(model)}</dd></div><div><dt>测试材料</dt><dd>三篇虚构样本</dd></div>
<div><dt>实际采用</dt><dd>${counts} 条写法</dd></div><div><dt>文风维度覆盖</dt><dd>${totals.filter(Boolean).length} / ${dimensions.length}</dd></div></dl>
<div class="dims" aria-label="按维度查看文风画像">${matrix.join('')}</div>
</header><main><nav aria-label="文件目录"><a href="#top">↑ 返回概览</a>${links.join('\n')}</nav>
<div>${articles.join('\n')}</div></main>
<footer><span>共 ${articles.length} 份文件 · 仅供离线查阅</span><a href="#top">↑ 返回概览</a></footer>
<script>${script}</script></body></html>`
}
