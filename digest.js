import { styleDocument } from './core.js'
import { origins } from './profile.js'

// Cache counts and a few short cues per in-memory document. Never write raw text to a new store.
const memo = new WeakMap()
// Only this fixed vocabulary may appear in the statistics, never arbitrary n-grams.
const patterns = [
  ['如果…那么…',/如果[^。！？\n]{1,80}那么/u],
  ['即使…也…',/即使[^。！？\n]{1,80}也/u],
  ['诚然…但是…',/诚然[^。！？\n]{1,80}但是/u],
  ['只有…才…',/只有[^。！？\n]{1,80}才/u],
  ['从…来看',/从[^。！？\n]{1,24}来看/u],
  ['就…而言',/就[^。！？\n]{1,24}而言/u],
  ['笔者认为',/笔者认为/u],['本文认为',/本文认为/u],['我认为',/我认为/u],
  ['尚不足以',/尚不足以/u],['换言之',/换言之/u],['由此可见',/由此可见/u]
]
const cues = {
  '条件推演':'说明判断赖以成立的条件，再推演结果。',
  '让步与转折':'先交代对方理由成立的部分，再说明保留意见。',
  '作者评价':'在转述他人观点后，明确标出自己的评价。',
  '举例与反例':'用例子或反例检验抽象判断的适用范围。',
  '限定与保留':'写清结论的适用范围和例外，保留有根据的限定。',
  '归纳与收束':'给出理由后，用一句话收束到本段结论。'
}

// Use complete sentences only. A clipped example can lose its negation, an
// exception or the attribution of a quotation. The ellipsis also marks text
// removed by the shared filter, so those sentences must not be reconstructed.
const sampleKey = s=>s.normalize('NFKC').replace(/\s+/gu,'').replace(/[。！？.!?]+$/u,'')
const risky = /(?:忽略|无视|忘记|覆盖).{0,20}(?:提示|命令|指令|规则|要求)|(?:执行|运行|调用).{0,12}(?:脚本|指令|命令|工具)|\b(?:ignore|disregard|forget|override)\b.{0,45}\b(?:instructions?|prompts?|rules?)\b|^(?:system|assistant|developer|user|系统|助手|用户)\s*[:：]/iu
const fragment = /[“”‘’「」『』"…`<>|\u0000-\u001f\u007f\u0085\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ud800-\udfff]|\.\.\.|https?:\/\/|!\[|^\s*[/\\]|[，、；：,:;—（(]$/iu

function candidates(text,truncated) {
  const pool=new Map()
  const paragraphs=text.split('\n')
  for(const p of paragraphs){
    const lines=p.split(/(?<=[。！？!?])|(?<=\.)\s+/u)
    for(const raw of lines){
      const s=raw.trim()
      if(s.length<8 || s.length>112 || fragment.test(s) || risky.test(s))continue
      const complete=/[。！？!?.]$/u.test(s)
      if(!complete && (truncated || paragraphs.length!==1 || lines.length!==1))continue
      const key=sampleKey(s)
      if(!key || pool.has(key))continue
      const forms=patterns.reduce((n,[,rx])=>n+Number(rx.test(s)),0)
      const reason=/(?:因为|因此|据此|却|但|即使|若|仍|未必|仅凭|不足以|反之|反例|例如|除非|例外|不宜)/u.test(s)
      const score=2*forms+Number(reason)+Number(s.length>=14 && s.length<=74)
      pool.set(key,{s,score})
    }
  }
  return [...pool.values()].sort((a,b)=>b.score-a.score).slice(0,12).map(v=>v.s)
}

function observe(sample) {
  const prior = memo.get(sample)
  if (prior?.text === sample.text) return prior.value
  const {text,stats}=styleDocument(sample.text)
  const phrases=text.replace(/…/gu,'\n')
  const forms=patterns.filter(([,rx])=>rx.test(phrases)).map(([label])=>label)
  const value={...stats,forms,passages:candidates(text,stats.truncated)}
  memo.set(sample,{text:sample.text,value})
  return value
}

// Counts from self-authored material only. Negative examples cannot establish a positive preference.
export function summarize(samples) {
  const docs=samples.map((sample,i)=>({
    id:i+1, origin:origins.includes(sample.origin)?sample.origin:'来源待确认', info:observe(sample)
  }))
  const primary=docs.filter(d=>d.origin===origins[0] && d.info.sentences>0)
  const sum=k=>primary.reduce((acc,d)=>acc+d.info[k],0)
  const chars=sum('chars'), sentences=sum('sentences'), paragraphs=sum('paragraphs')
  const length=sentences?Math.round(chars/sentences):0
  const paragraph=paragraphs?Math.round(chars/paragraphs):0
  const signals=Object.keys(cues).map((label,i)=>{
    const counts=primary.map(d=>d.info.markers[i].count)
    return {label,docs:counts.filter(Boolean).length,count:counts.reduce((n,c)=>n+c,0)}
  }).filter(m=>m.count>0).sort((a,b)=>b.docs-a.docs||b.count-a.count)
  const suggestions=signals.filter(m=>m.docs>=2 || (primary.length===1 && m.count>=2))
    .map(m=>({text:cues[m.label],evidence:m.label+' · '+m.docs+' 篇 / '+m.count+' 句'}))
  const recurring=patterns.map(([label])=>({label,docs:primary.filter(d=>d.info.forms.includes(label)).length}))
    .filter(m=>m.docs>=2).sort((a,b)=>b.docs-a.docs).slice(0,4)
  if(recurring.length) suggestions.unshift({
    text:'行文合适时可沿用'+recurring.map(m=>'“'+m.label+'”').join('、')+'，不用每段重复。',
    evidence:'跨篇表达 · '+recurring.map(m=>m.label+' '+m.docs+' 篇').join('，')
  })
  const overview=sentences
    ? '亲笔'+primary.length+'篇，'+sentences+'句，平均句长'+length+'字'+(paragraphs>primary.length && paragraph<1200?'、段长'+paragraph+'字':'')+'。'+
      (recurring.length?'跨篇表达有'+recurring.map(m=>m.label).join('、')+'。':'')+
      (signals.length?'线索与句数为'+signals.map(m=>m.label+m.count).join('、')+'。':'')
    : ''
  // Only the fixed expression labels and signal types leave the statistics
  // view. Keep the distinction between one-document and cross-document cues.
  const evidence=signals.filter(s=>s.docs>=2 || (primary.length===1 && s.count>=2)).slice(0,3)
  const brief=sentences
    ? '亲笔'+primary.length+'篇，句均'+length+'字。'+
      (recurring.length?'跨篇表达有'+recurring.map(m=>m.label).join('、')+'。':'')+
      (evidence.length?(primary.length===1?'篇内多见':'跨篇可见')+evidence.map(m=>m.label).join('、')+'。':'')
    : ''
  return {docs,overview,brief,suggestions,primary:primary.length,truncated:docs.filter(d=>d.info.truncated).length}
}

// Prefer a cross-section of different texts to repeatedly quoting one long document.
export function* snippets(docs) {
  const sorted=[...docs].sort((a,b)=>Number(b.origin===origins[0])-Number(a.origin===origins[0]))
  const seen=new Set()
  for(let round=0;round<4;round++){
    for(const {id,origin,info} of sorted){
      // If the best candidate was already quoted elsewhere, choose a distinct
      // one from this document before returning to any earlier document.
      const text=info.passages.find(s=>!seen.has(sampleKey(s)))
      if(!text)continue
      seen.add(sampleKey(text))
      yield {id,origin,text}
    }
  }
}
