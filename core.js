// Pure text operations shared by the DSH client and Node. No I/O or model calls.
const TEXT_LIMIT = 100_000
const MAX_UNITS = 1600
const MAX_FINDINGS = 32
const visible = /[\p{L}\p{N}]/gu
const size = s => (s.match(visible) || []).length
const round = n => Math.round(n * 10) / 10
const compact = s => s.replace(/\s+/gu, '')
const normalize = s => compact(s.normalize('NFKC'))
const clip = (s, at = 0, length = 96) => {
  const start = Math.max(0, Math.min(at - 24, s.length - length))
  return (start ? '…' : '') + s.slice(start, start + length) + (start + length < s.length ? '…' : '')
}
function contrast(left, right) {
  let i = 0
  while (i < left.length && left[i] === right[i]) i++
  return [clip(left, i), clip(right, i)]
}

// Ignore headings and code. Keep the quoted passages separate so that an author's
// own syntax can be analysed without losing the ability to compare quotations.
function extract(input, styleOnly = false) {
  const lines = [], quotes = []
  let fence = '', refs = false
  for (const raw of input.slice(0, TEXT_LIMIT).split(/\r\n?|\n/)) {
    let s = raw.trim()
    if (/^(?:`{3}|~{3})/.test(s)) {
      if (!fence || s[0] === fence) fence = fence ? '' : s[0]
      continue
    }
    if (!s || fence) continue
    if (styleOnly && /^(?:#+\s*)?(?:参考文献|注释|参考资料|参考书目|References)\s*[:：]?$/iu.test(s)) refs = true
    if (refs || /^#{1,6}(?:\s|$)/.test(s)) continue
    if (styleOnly && /^(?:\||\[\^\w+\]:|[［\[]\d+[］\]]|[一二三四五六七八九十]+、[^。！？]{0,30}$|第[一二三四五六七八九十百千万零〇\d]+条(?:之[一二三四五六七八九十\d]+)?(?:\s|【|$)|https?:\/\/)/.test(s)) continue
    if (s.startsWith('>')) {
      if (!styleOnly) quotes.push(s.replace(/^>+\s*/, ''))
      continue
    }
    s = s.replace(/^(?:[-*+]|\d+[.)、])\s+/, '').replace(/\*\*|__/g, '').replace(/`[^`]*`/g, styleOnly ? '…' : '')
    lines.push(s)
  }
  const text = lines.join('\n').replace(/“[^“”]*”|「[^「」]*」|『[^『』]*』|‘[^‘’]*’|"[^"]*"/gu, q => {
    if (!styleOnly) quotes.push(q.slice(1, -1))
    return '…'
  })
  return { text, quotes, truncated: input.length > TEXT_LIMIT }
}

const markerPatterns = [
  ['条件推演', /假设|假定|若(?!干)|如果|只要|只有|倘使|假如|一旦|但凡|在此(?:种)?前提下/],
  ['让步与转折', /诚然|当然[，,]|固然|即使|尽管|虽(?:然|说)|然而|但(?!书|凡)|不过[，,]|即便|纵使/],
  ['作者评价', /笔者|我(?:认为|主张|以为|赞同)|在我看来|本文(?:认为|主张)|似有不妥|值得商榷|难以赞同/],
  ['举例与反例', /例如|譬如|举例|反例|试想|以.{1,15}为例|不妨(?:设想|假设)|反过来|反之|设若/],
  ['限定与保留', /仅(?:仅|在|限|就|凭)|原则上|未必|尚(?:难|不|有待|待)|一定程度|恐怕|似乎|并非所有|除非|不足以/],
  ['归纳与收束', /由此可见|由此看来|据此|综上|综合来看|因此|可见|总而言之|综而观之/]
]

/** Count sentences that carry each signal. Do not infer permanent preferences. */
export function analyzeStyle(input = '') {
  return styleDocument(input).stats
}

// Share a single pass and the same redactions between local metrics, expression
// detection and the optional examples. Never store the filtered body in stats.
export function styleDocument(input = '') {
  const { text, truncated } = extract(String(input ?? ''), true)
  const paragraphs = text.split('\n').filter(s => size(s))
  const markers = markerPatterns.map(([label]) => ({ label, count: 0, example: '' }))
  const lengths = []
  let chars = 0
  for (const p of paragraphs) {
    for (const raw of p.split(/(?<=[。！？!?])|(?<=\.)\s+/u)) {
      const line = raw.trim()
      const n = size(line)
      if (!n) continue
      chars += n
      lengths.push(n)
      markerPatterns.forEach(([, pattern], i) => {
        const m = pattern.exec(line)
        if (!m) return
        markers[i].count++
        if (!markers[i].example) markers[i].example = clip(line, m.index, 78)
      })
    }
  }
  lengths.sort((a, b) => a - b)
  const n = lengths.length, mid = n >> 1
  const stats = {
    chars, sentences: n, paragraphs: paragraphs.length,
    avgSentence: n ? round(chars / n) : 0,
    medianSentence: n ? (lengths[mid] + lengths[(n - 1) >> 1]) / 2 : 0,
    avgParagraph: paragraphs.length ? round(chars / paragraphs.length) : 0,
    markers, truncated
  }
  return { text, stats }
}

// Compare multisets so moving paragraphs does not look like a changed quotation.
function minus(a, b, limit = 4) {
  const counts = new Map(), out = []
  for (const item of b) {
    const k = compact(item)
    counts.set(k, (counts.get(k) || 0) + 1)
  }
  for (const item of a) {
    const k = compact(item), n = counts.get(k)
    if (n) counts.set(k, n - 1)
    else if (out.length < limit) out.push(item)
  }
  return out
}

const numberPattern = /第[零〇一二三四五六七八九十百千万两\d之]+[条款项目编章节点](?:之[一二三四五六七八九十\d]+)?|[零〇一二三四五六七八九十百千万两]{1,18}(?:年|个?月|日|天|元|小时|倍|周岁|万元)|\d+(?:[.,]\d+)*(?:%|年|个?月|日|天|小时|周岁|万元|元|倍)?/gu
const pendingPattern = /[【〔\[（(]?待(?:核(?:实|对|验)?|查证|确认|补(?:充)?)[】〕\]）)]?/gu
const cueGroups = [
  ['判断强度', /尚不足以|不足以|尚(?:无法|难以?|不能|待)|可能|推定|不排除|未必|大概|或许|存疑|持保留意见|保留意见|反对|赞同|似乎|倾向于|当然|必然|一定(?!的)|难以|确定|显然|无疑|一般而言/g],
  ['范围或例外', /不适用|适用范围|原则上|一般情况下|所有|全部|一律|一概|均|任何|部分|大多数|多数|少数|单独|仅限于?|仅仅|仅|唯一|除非|除外|但书|例外|但.{0,12}的除外|除.{1,24}以?外|限于|若(?!干)|如果|假设|只要|只有|在.{1,24}(?:条件|前提)下/g],
  ['规范用语', /不得|可以|应当|必须|有权|禁止|无权|无需|有义务|有必要|不可|应予|应(?=由|予|承担|适用|认定|当|负|为|受|以)/g],
  ['否定或肯定', /没有|不能|无须|不得|不应|并非|无需|尚未|不(?!法|动产|当得利)|未(?!来|成年)|无(?=效|罪|权|法|需|须|过错|责任)|否认|拒绝/g],
]
const attributionPattern = /(?:^|[,，；。:：、])(?:然而|因此)?([\p{Script=Han}·]{1,14}?)(?:曾|亦|则|明确|普遍|一致|通常)?(?:认为|主张|提出|指出|表示|强调|判决|裁定|称|认定)/gu

function features(raw) {
  const s = normalize(raw).replace(pendingPattern, '')
  const signals = cueGroups.map(([, re]) => (s.match(re) || []).sort().join('、'))
  const authors = Array.from(s.matchAll(attributionPattern), m => m[1]).sort().join('、')
  let key = s.replace(attributionPattern, '').replace(numberPattern, '')
  for (const [, re] of cueGroups) key = key.replace(re, '')
  key = key.replace(/[^\p{L}\p{N}]/gu, '')
  return { raw, key, signals, authors, numbers: (s.match(numberPattern) || []).sort().join('|') }
}

function units(text) {
  return text.split(/[。！？；;!?\n]+/u)
    .filter(s => size(s)).slice(0, MAX_UNITS + 1)
}

// Prefer exact matches, then sentences whose content differs only in protected
// terms. For more varied rewrites, use a bounded bigram index with a high bar.
function align(source, revision) {
  const remaining = minus(source, revision, MAX_UNITS)
  const candidates = minus(revision, source, MAX_UNITS).map(features)
  const exact = new Map(), index = new Map(), pairs = [], used = new Set()
  function tokens(key) {
    if (key.length < 3) return new Set([key])
    const out = new Set()
    for (let i = 0; i < Math.min(key.length - 1, 220); i++) out.add(key.slice(i, i + 2))
    return out
  }
  candidates.forEach((unit, id) => {
    if (!exact.has(unit.key)) exact.set(unit.key, [])
    exact.get(unit.key).push(id)
    unit.tokens = tokens(unit.key)
    for (const token of unit.tokens) {
      if (!index.has(token)) index.set(token, [])
      const list = index.get(token)
      if (list.length < 24) list.push(id)
    }
  })
  for (const ids of exact.values()) ids.reverse()
  const fuzzy = []
  for (const s of remaining) {
    const a = features(s)
    const id = exact.get(a.key)?.pop()
    if (id === undefined) fuzzy.push(a)
    else { used.add(id); pairs.push([a, candidates[id]]) }
  }
  for (const a of fuzzy) {
    const grams = tokens(a.key), votes = new Map()
    for (const g of grams) {
      for (const id of index.get(g) || []) {
        if (!used.has(id)) votes.set(id, (votes.get(id) || 0) + 1)
      }
    }
    let best = -1, score = 0.56
    for (const [id, count] of votes) {
      const val = 2 * count / (grams.size + candidates[id].tokens.size)
      if (val > score) { best = id; score = val }
    }
    if (best === -1 && remaining.length === 1 && candidates.length === 1) best = 0
    if (best !== -1) { used.add(best); pairs.push([a, candidates[best]]) }
  }
  return { pairs, unmatched: remaining.length - pairs.length, added: candidates.length - used.size }
}

function checkVerdicts(text, add) {
  const seen = new Map()
  for (const raw of text.split(/[。；！？\n]/)) {
    if (!/(?:检验|标准)/.test(raw) || /如果|假设|若|是否|例如|即使|可能|假如|能否/.test(raw)) continue
    const s = compact(raw).replace(/(?<=[说论])[（(]((?:检验|标准)[^（）()]{1,54})[）)]/g, '$1；')
    let names = []
    for (let clause of s.split(/[，；：]|、(?=检验|标准)/)) {
      clause = clause.replace(/^、|^笔者认为|^因此/, '')
      const subject = /^([\u4e00-\u9fff、]{1,62}?[说论])(?=(?:在|的)?(?:检验|标准))/.exec(clause)
      if (subject) {
        names = subject[1].split(/(?<=[说论])[、与和及]/)
        clause = clause.slice(subject[0].length)
      }
      const m = /^(?:在|的)?((?:检验|标准)[一二三四五六七八九十\d]+)(?:上|中)?(?:均|都)?(部分通过|未通过|不通过|不适用|待定|通过)$/.exec(clause)
      if (!m) { names = []; continue }
      for (const name of names) {
        const id = name + ' · ' + m[1], state = m[2].replace('不通过', '未通过')
        const previous = seen.get(id)
        if (previous && previous !== state) {
          add('稿内判定差异', 'warn', '', clip(raw, raw.indexOf(name)), id + ' 在新稿中分别为“' + previous + '”与“' + state + '”，请核对前提是否一致。')
        }
        seen.set(id, state)
      }
    }
  }
}

/** Signals for human review only. With a blank original, only check the new draft. */
export function reviewDraft(original = '', revised = '') {
  const a = extract(String(original ?? '')), b = extract(String(revised ?? ''))
  const findings = []
  let overflow = false
  function add(kind, level, before, after, detail) {
    if (findings.length >= MAX_FINDINGS) { overflow = true; return }
    findings.push({ kind, level, before, after, detail })
  }
  if (a.truncated || b.truncated) add('长度限制', 'info', '', '', '仅检查每份文本的前 100,000 个字符，请分节复核。')
  checkVerdicts(b.text, add)
  if (String(original ?? '').trim()) {
    const orig = units(a.text), next = units(b.text)
    if (orig.length > MAX_UNITS || next.length > MAX_UNITS) add('句数限制', 'info', '', '', '句间比较只覆盖前 1600 句，请分节复核。')
    const oldQuotes = minus(a.quotes, b.quotes), newQuotes = minus(b.quotes, a.quotes)
    if (oldQuotes.length || newQuotes.length) add('引语变化', 'warn', ...contrast(oldQuotes.join(' ｜ '), newQuotes.join(' ｜ ')), '引号内或引用块的文字有变化。请对照出处核实原话与术语。')
    const pending = minus(a.text.match(pendingPattern) || [], b.text.match(pendingPattern) || [])
    if (pending.length) add('待核标记减少', 'warn', clip(pending.join(' ｜ ')), '', '请确认对应材料已核实，或仍保留待查说明。')
    const oldValues = normalize(a.text).match(numberPattern) || [], newValues = normalize(b.text).match(numberPattern) || []
    const lost = minus(oldValues, newValues), gained = minus(newValues, oldValues)
    if (lost.length || gained.length) add('数字或法条', 'warn', clip(lost.join(' ｜ ')), clip(gained.join(' ｜ ')), '请核对法条、期限、数值及引注编号，排除纯格式变动。')
    const { pairs, unmatched, added } = align(orig.slice(0, MAX_UNITS), next.slice(0, MAX_UNITS))
    for (const [left, right] of pairs) {
      const flags = cueGroups.filter((_, i) => left.signals[i] !== right.signals[i]).map(([label]) => label)
      if (left.authors !== right.authors) flags.unshift('观点归属')
      if (!lost.length && !gained.length && left.numbers !== right.numbers) flags.push('数字对应关系')
      if (!flags.length) continue
      add(flags[0], 'warn', ...contrast(left.raw, right.raw), '请核对' + flags.join('、') + '，确认改写保留了原文的适用条件与立场。')
    }
    if (unmatched || added) add('未对齐的句子', 'info', '', '', '原稿有 ' + unmatched + ' 句、新稿有 ' + added + ' 句未可靠配对。请检查拆句、合句、遗漏或新增理由。')
  }
  if (overflow) findings.push({ kind: '提示已截断', level: 'info', before: '', after: '', detail: '仅展示前 32 项，请分节复核。' })
  return findings
}
