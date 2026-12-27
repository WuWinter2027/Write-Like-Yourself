// Offline main-story extractor. MS-CFB §2 and MS-DOC §§2.4.1, 2.5, 2.9.73.
// Do not scan unallocated bytes, execute fields or open embedded objects.
const BAD = '无法读取旧版 Word 正文。请使用完整的 Word 97–2003 DOC 文件，或将原文另存为 DOCX。'
const LOCKED = '不支持加密的 Word 文件，请先另存为未加密的 DOCX。'
const LARGE = '旧版 Word 正文过长或过于复杂，请分段另存后操作。'
const LIMIT = 1024 * 1024
const END = 0xfffffffe, NONE = 0xffffffff
const MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

function check(value, message = BAD) {
  if (!value) throw new Error(message)
}
function decode(bytes, encoding) {
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error(BAD)
  }
}
function view(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    u16(p) { check(p >= 0 && p + 2 <= v.byteLength); return v.getUint16(p, true) },
    u32(p) { check(p >= 0 && p + 4 <= v.byteLength); return v.getUint32(p, true) }
  }
}

function compound(bytes) {
  const { u16, u32 } = view(bytes)
  check(bytes.length >= 512 && u16(28) === 0xfffe && u16(32) === 6 && u32(56) === 4096)
  const version = u16(26)
  check((version === 3 && u16(30) === 9) || (version === 4 && u16(30) === 12))
  const sector = 2 ** u16(30), count = bytes.length / sector - 1
  check(Number.isInteger(count) && count >= 2)
  const fat = new Uint32Array(count)
  const used = new Uint8Array(count)
  function claim(id) {
    check(id < count && !used[id])
    used[id] = 1
    return (id + 1) * sector
  }

  // The first 109 FAT indices live in the header. Additional DIFAT sectors
  // use their final entry as a next-sector pointer (unlike FAT sectors).
  const fatCount = u32(44), extraCount = u32(72)
  check(fatCount <= count && fatCount * sector / 4 >= count && extraCount < count)
  let filled = 0, seen = 0
  function loadFAT(offset, slots) {
    for (let i = 0; i < slots && seen < fatCount; i++) {
      const start = claim(u32(offset + 4 * i))
      for (let p = start; filled < count && p < start + sector; p += 4) fat[filled++] = u32(p)
      seen++
    }
  }
  loadFAT(76, 109)
  let extra = u32(68)
  for (let i = 0; i < extraCount; i++) {
    const at = claim(extra)
    loadFAT(at, sector / 4 - 1)
    extra = u32(at + sector - 4)
  }
  check(filled === count && seen === fatCount)

  // Account for every visited sector, including padding. Re-use and cycles
  // are invalid. The directory's length is implicit in CFB version 3.
  function stream(id, size) {
    const parts = []
    while (id !== END) {
      parts.push(claim(id))
      id = fat[id]
    }
    const length = size ?? parts.length * sector
    check(Math.ceil(length / sector) === parts.length)
    const result = new Uint8Array(length)
    for (let i = 0; i < parts.length; i++) {
      const start = parts[i], offset = i * sector
      result.set(bytes.subarray(start, start + Math.min(sector, length - offset)), offset)
    }
    return result
  }
  const dir = stream(u32(48)), d = view(dir)
  check(dir[66] === 5)
  function entry(at) {
    if (version === 4) check(d.u32(at + 124) === 0)
    return { id: d.u32(at + 116), size: d.u32(at + 120) }
  }
  // Only siblings in the root directory. A nested Office attachment may
  // contain another WordDocument with its own text and table.
  const queue = [d.u32(76)], visited = new Set(), names = new Map()
  while (queue.length) {
    const index = queue.pop()
    if (index === NONE) continue
    check(index > 0 && index < dir.length / 128 && !visited.has(index))
    visited.add(index)
    const p = index * 128
    queue.push(d.u32(p + 68), d.u32(p + 72))
    if (dir[p + 66] !== 2) continue
    const length = d.u16(p + 64)
    check(length >= 2 && length <= 64 && length % 2 === 0)
    const key = decode(dir.subarray(p, p + length - 2), 'utf-16le').toLowerCase()
    check(!names.has(key))
    names.set(key, entry(p))
  }
  check(!names.has('encryptedpackage') && !names.has('encryptioninfo'), LOCKED)
  let mini, miniFat
  const smallUsed = new Set()
  return key => {
    const spec = names.get(key)
    check(spec && spec.size > 0 && spec.size <= bytes.length)
    if (spec.size >= 4096) return stream(spec.id, spec.size)
    if (!mini) {
      const root = entry(0)
      mini = stream(root.id, root.size)
      miniFat = view(stream(u32(60), u32(64) * sector))
    }
    const result = new Uint8Array(spec.size)
    let id = spec.id
    for (let i = 0; i < spec.size; i += 64) {
      const len = Math.min(64, spec.size - i), start = 64 * id
      check(start + len <= mini.length && !smallUsed.has(id))
      smallUsed.add(id)
      result.set(mini.subarray(start, start + len), i)
      id = miniFat.u32(id * 4)
    }
    check(id === END)
    return result
  }
}

function bodyText(text) {
  // A field is 0x13 + instruction [+ 0x14 + visible result] + 0x15.
  const fields = []
  let visible = true, out = ''
  for (const ch of text) {
    if (ch === '\x13') {
      check(fields.length < 128)
      fields.push(visible)
      visible = false
    } else if (ch === '\x14') {
      if (fields.length) visible = fields[fields.length - 1]
    } else if (ch === '\x15') {
      if (fields.length) visible = fields.pop()
    } else if (visible) {
      if (ch === '\x07' || ch === '\t') out += '\t'
      else if (/[\r\v\f\n]/.test(ch)) out += '\n'
      else if (ch === '\x1e') out += '\u2011'
      else if (ch >= ' ' && ch !== '\ufeff') out += ch
    }
  }
  check(!fields.length)
  return out.replace(/\n$/, '')
}

function word97(bytes) {
  const get = compound(bytes)
  const doc = get('worddocument'), fib = view(doc)
  check(fib.u16(0) === 0xa5ec)
  check(fib.u16(2) >= 0xc1, '暂不支持 Word 6.0/95 及更早的 DOC，请另存为 DOCX。')
  const flags = fib.u16(10)
  check(!(flags & 0x100), LOCKED)
  const table = get(flags & 0x200 ? '1table' : '0table')
  // FibRgLw97.ccpText excludes footnotes, comments, headers and text boxes.
  const lw = 34 + 2 * fib.u16(32)
  check(fib.u16(lw) >= 4)
  const pairs = lw + 2 + 4 * fib.u16(lw)
  check(fib.u16(pairs) > 33)
  const main = fib.u32(lw + 14)
  check(main <= LIMIT, LARGE)
  const clx = pairs + 2 + 33 * 8
  const start = fib.u32(clx), end = start + fib.u32(clx + 4)
  check(start < end && end <= table.length)
  let p = start
  const t = view(table)
  while (p < end && table[p] === 1) p += 3 + t.u16(p + 1)
  check(p + 5 <= end && table[p] === 2)
  const length = t.u32(p + 1)
  p += 5
  const count = (length - 4) / 12
  check(p + length <= end && count >= 1 && Number.isInteger(count) && t.u32(p) === 0)
  check(count <= 100000, LARGE)
  const pcs = p + (count + 1) * 4
  const out = []
  let cp = 0
  for (let i = 0; i < count && cp < main; i++) {
    const next = Math.min(main, t.u32(p + (i + 1) * 4))
    check(next >= cp)
    const fc = t.u32(pcs + i * 8 + 2)
    const packed = (fc & 0x40000000) !== 0
    const at = (fc & 0x3fffffff) / (packed ? 2 : 1)
    const stop = at + (next - cp) * (packed ? 1 : 2)
    check(Number.isInteger(at) && stop <= doc.length)
    // Use a single Unicode buffer so a surrogate pair can cross a piece boundary.
    const slice = doc.subarray(at, stop)
    if (packed) out.push(decode(slice, 'windows-1252'))
    else {
      let s = ''
      for (let j = 0; j < slice.length; j += 2) s += String.fromCharCode(slice[j] | (slice[j + 1] << 8))
      out.push(s)
    }
    cp = next
  }
  check(cp === main)
  const text = out.join('')
  check(!/[\ud800-\udfff]/u.test(text))
  return bodyText(text)
}

// Some archives export an HTML page or RTF with the extension .doc. Parse
// these as inert strings. No renderer, attachment, URL or object is opened.
function htmlText(bytes) {
  const prefix = decode(bytes.subarray(0, 8192), 'windows-1252')
  const charset = /charset\s*=\s*['"]?([\w-]+)/i.exec(prefix)?.[1] || ''
  let text
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = decode(bytes, 'utf-16le')
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = decode(bytes, 'utf-16be')
  else if (/^(?:gb2312|gbk|gb18030|cp936)$/i.test(charset)) text = decode(bytes, 'gb18030')
  else {
    try { text = decode(bytes, 'utf-8') }
    catch { text = decode(bytes, 'gb18030') }
  }
  text = text.replace(/^\s+/, '')
  check(!text.includes('\0') && /^(?:<\?xml\b|<!doctype\s+html\b|<!--|<(?:html|head|meta|body|p|div|table)\b)/i.test(text))
  const ignore = new Set(['head', 'script', 'style', 'object', 'iframe', 'svg', 'template', 'del', 'xml', 'noscript'])
  const breaks = new Set(['br', '/p', '/div', '/tr', '/li', '/h1', '/h2', '/h3', '/h4', '/h5', '/h6'])
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', mdash: '—', hellip: '…' }
  const out = []
  let at = 0, hidden = '', depth = 0, total = 0, count = 0
  while (at < text.length) {
    const lt = text.indexOf('<', at)
    if (!hidden) {
      const part = text.slice(at, lt < 0 ? text.length : lt).replace(/\s+/g, ' ')
      if (part.trim()) {
        total += part.length
        check(total <= LIMIT, LARGE)
        out.push(part.replace(/&(#[0-9]{1,7}|#x[\da-fA-F]{1,6}|[a-z]{2,8});/g, (entity, code) => {
          if (!code.startsWith('#')) return Object.hasOwn(named, code) ? named[code] : entity
          const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
          return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : entity
        }))
      }
    }
    if (lt < 0) break
    check(++count <= 200000, LARGE)
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4)
      check(end >= 0)
      at = end + 3
      continue
    }
    let end = lt + 1
    for (; end < text.length && text[end] !== '>'; end++) {
      if (text[end] === '"' || text[end] === "'") {
        end = text.indexOf(text[end], end + 1)
        check(end >= 0)
      }
    }
    check(end < text.length)
    at = end + 1
    const tag = /^\/?[\w:-]+/.exec(text.slice(lt + 1, end))?.[0]?.toLowerCase()
    if (hidden) {
      if (tag === hidden && text[end - 1] !== '/') depth++
      if (tag === '/' + hidden && --depth === 0) hidden = ''
    } else if (ignore.has(tag) && text[end - 1] !== '/') { hidden = tag; depth = 1 }
    else if (breaks.has(tag)) out.push('\n')
    else if (tag === '/td' || tag === '/th') out.push('\t')
  }
  return out.join('').replace(/\t\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function rtfText(bytes) {
  // One code unit per input byte so that \bin lengths and \'hh sequences
  // are consumed before decoding runs with the declared ANSI code page.
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  const skip = new Set(('fonttbl colortbl stylesheet info pict object header footer headerl headerr headerf footerl footerr footerf ' +
    'footnote annotation fldinst listtable listoverridetable xmlnstbl generator filetbl datastore themedata').split(' '))
  const controls = { par: '\n', line: '\n', page: '\n', tab: '\t', cell: '\t', row: '\n', emdash: '—', endash: '–',
    lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•' }
  const cp = { 936: 'gb18030', 950: 'big5', 932: 'shift_jis', 949: 'euc-kr', 65001: 'utf-8' }
  const states = [], run = []
  const token = /([a-zA-Z]{1,40})(-?\d{1,10})? ?/y
  let state = { hidden: false, uc: 1, encoding: 'windows-1252' }, out = '', fallback = 0, i = 0
  function flush() {
    if (!run.length) return
    out += decode(Uint8Array.from(run), state.encoding)
    run.length = 0
  }
  function byte(value) {
    if (fallback) fallback--
    else if (!state.hidden) run.push(value)
  }
  while (i < text.length) {
    check(run.length + out.length <= LIMIT, LARGE)
    const c = text[i++]
    if (c === '\r' || c === '\n') continue
    if (c === '{') {
      check(states.length < 128, LARGE)
      flush()
      states.push(state)
      state = { ...state }
      continue
    }
    if (c === '}') {
      check(states.length)
      flush()
      state = states.pop()
      if (!states.length) { check(!text.slice(i).trim()); break }
      continue
    }
    if (c !== '\\') { byte(c.charCodeAt(0)); continue }
    if (text[i] === "'") {
      const hex = text.slice(i + 1, i + 3)
      check(/^[\da-fA-F]{2}$/.test(hex))
      i += 3
      byte(parseInt(hex, 16))
      continue
    }
    flush()
    token.lastIndex = i
    const match = token.exec(text)
    if (!match) {
      const sym = text[i++]
      if (sym === '*') state.hidden = true
      else if (sym === '~') byte(32)
      else if (sym === '\\' || sym === '{' || sym === '}') byte(sym.charCodeAt(0))
      continue
    }
    i = token.lastIndex
    const key = match[1], n = Number(match[2])
    if (key === 'bin') {
      check(n >= 0 && n <= text.length - i)
      i += n
    } else if (skip.has(key)) state.hidden = true
    else if (state.hidden) continue
    else if (key === 'uc') { check(n >= 0 && n <= 16); state.uc = n }
    else if (key === 'u') {
      check(n >= -32768 && n <= 65535)
      out += String.fromCharCode(n & 65535)
      fallback = state.uc
    } else if (key === 'ansicpg') state.encoding = cp[n] || 'windows-' + n
    else if (Object.hasOwn(controls, key)) out += controls[key]
  }
  check(!states.length && !/[\ud800-\udfff]/u.test(out))
  return out.replace(/\t\n/g, '\n').replace(/\n$/, '')
}

export function legacyWordText(bytes) {
  check(bytes.length <= 8 * 1024 * 1024, LARGE)
  if (MAGIC.every((b, i) => bytes[i] === b)) return word97(bytes)
  if (String.fromCharCode(...bytes.subarray(0, 5)) === '{\\rtf') return rtfText(bytes)
  return htmlText(bytes)
}
