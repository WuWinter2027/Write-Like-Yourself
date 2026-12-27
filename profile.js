export const genres = ['课程论文','读书笔记','案例分析']
export const origins = ['本人亲笔','本人修改','认可的代拟稿','反面样本']
export const key = 'dsh-write-like-yourself.v1'
export const maxLength = 100000
export const blank = () => ({ schema: 'wly/1', samples: [], rules: [] })
function check(ok) {
  if (!ok) throw Error('档案结构、内容或容量不符合要求。请使用本插件导出的 JSON 备份。')
}
function txt(value, limit) {
  check(typeof value === 'string' && !!value.trim() && value.length <= limit)
  return value
}
export function validate(obj) {
  check(obj && obj.schema === 'wly/1' && Array.isArray(obj.samples) && Array.isArray(obj.rules))
  check(obj.samples.length <= 100 && obj.rules.length <= 500)
  const ids = new Set()
  const idOf = item => {
    check(item && typeof item.id === 'string' && /^[\w-]{1,64}$/.test(item.id) && !ids.has(item.id))
    ids.add(item.id)
    return item.id
  }
  const samples = obj.samples.map(s => {
    const id = idOf(s)
    check(genres.includes(s.genre) && origins.includes(s.origin))
    return { id, genre:s.genre, origin:s.origin, title:txt(s.title,100), text:txt(s.text,maxLength) }
  })
  const rules = obj.rules.map(r => {
    const id = idOf(r)
    check((genres.includes(r.genre) || r.genre === '通用') && typeof r.enabled === 'boolean')
    return { id, genre:r.genre, enabled:r.enabled, text:txt(r.text,500) }
  })
  const result = {schema:'wly/1', samples, rules}
  check(JSON.stringify(result).length <= 1800000)
  return result
}
export function parse(raw) {
  if (raw === null) return blank()
  check(typeof raw === 'string' && raw.length <= 2400000)
  return validate(JSON.parse(raw))
}
export function relevant(profile, genre, chosen, useRules = true) {
  return {
    samples: profile.samples.filter(s => s.genre === genre && chosen.includes(s.id)),
    rules: useRules ? profile.rules.filter(r => r.enabled && [genre,'通用'].includes(r.genre)).map(r=>r.text) : []
  }
}
export function commit(storage, previous, next) {
  const clean = validate(next)
  if (storage.getItem(key) !== previous) throw Error('档案已在其他窗口修改。请重新载入档案。')
  const raw = (clean.rules.length || clean.samples.length) ? JSON.stringify(clean) : null
  if (raw === null) storage.removeItem(key)
  else storage.setItem(key,raw)
  return { profile:clean, raw }
}
