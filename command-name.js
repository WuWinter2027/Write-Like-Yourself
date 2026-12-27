import { checkedName } from './skill-kit.js'
import groups from './vendor/pinyin/table.js'

// Expand the reverse index on the first non-ASCII lookup, not on plugin startup.
let readings
function syllable(ch) {
  if (!readings) {
    readings = new Map()
    for (const [key, chars] of Object.entries(groups)) {
      for (const c of chars) readings.set(c,key)
    }
  }
  return readings.get(ch) ?? 'u'+ch.codePointAt(0).toString(16)
}

// The default character reading is not always the one used by a legal term.
// These substitutions keep the surrounding text available for adjacent matches.
function contextual(text) {
  return text
    .replace(/重(?=[庆慶审審复複新构構叠疊塑组組读讀述整启啟写寫])/gu,' chong ')
    .replace(/(?<=[银銀])行|行(?=[业業规規情家长長])/gu,' hang ')
    .replace(/[长長](?=[安沙江篇短久期文城度遠远达達])/gu,' chang ')
    .replace(/著(?=[作名录錄述者])|(?<=[专專原编編合])著/gu,' zhu ')
    .replace(/[还還](?=[款债債贷貸清原本钱錢])|(?<=[返偿償归歸])[还還]/gu,' huan ')
    .replace(/[给給](?=[付予])/gu,' ji ')
    .replace(/地(?=[方产產位区區理址域法权權])|(?<=[土用领領场場房])地/gu,' di ')
    .replace(/(?<=音)[乐樂]|[乐樂](?=[器谱譜团團])/gu,' yue ')
    .replace(/自[传傳]/gu,' zi zhuan ')
    .replace(/了(?=[解结結])/gu,' liao ')
}

const surnames = {单:'shan',單:'shan',曾:'zeng',仇:'qiu',解:'xie',查:'zha',区:'ou',區:'ou',朴:'piao',翟:'zhai',缪:'miao',繆:'miao'}
function nameReading(text) {
  return text.replace(/^[单單曾仇解查区區朴翟缪繆]/u, ch=>surnames[ch]+' ')
}

function shorten(slug) {
  if (slug.length<=64) return slug
  // Preserve a readable prefix, but distinguish long labels sharing that prefix.
  let hash=2166136261
  for (const ch of slug) hash=Math.imul(hash^ch.charCodeAt(0),16777619)
  const suffix=(hash>>>0).toString(36)
  const max=63-suffix.length
  const end=slug.lastIndexOf('-',max)
  return slug.slice(0,end>0 ? end : max)+'-'+suffix
}

export function suggestCommand(label) {
  if (typeof label!=='string') return ''
  const text=label.trim().normalize('NFKC').toLowerCase()
  const match=/^像\s*(.+?)\s*一[样樣]\s*[写寫]作$/u.exec(text)
  const subject=(match ? nameReading(match[1]) : text)
    .normalize('NFD').replace(/u\u0308/gu,'v').replace(/\p{M}/gu,'')
  const tokens=contextual(subject).match(/[a-z0-9]+|[\p{L}\p{N}]/gu) ?? []
  if (!tokens.length) return ''
  const words=tokens.map(t=>/^[a-z0-9]/.test(t) ? t : syllable(t))
  const slug=shorten((match?'write-like-':'')+words.join('-'))
  // The syntax and length are already valid. Leave the reserved set to the
  // same validator used by the creator, ZIP exporter and local backend.
  try { return checkedName(slug) } catch { return checkedName('style-'+slug) }
}
