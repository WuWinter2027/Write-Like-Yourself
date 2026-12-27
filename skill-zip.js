import { checkedName, skillManifest } from './skill-kit.js'

const paths = new Set(skillManifest.map(file => file.path))
const utf8 = new TextEncoder()
function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

// A small, reproducible ZIP with stored UTF-8 files. Never enumerate the
// filesystem or interpolate arbitrary paths into an archive.
export function skillZip(slug, files) {
  checkedName(slug)
  if (!files || typeof files !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(files)) ||
      !Object.hasOwn(files, 'SKILL.md')) throw Error('缺少技能入口 SKILL.md。')
  const entries = Reflect.ownKeys(files).map(path => {
    if (!paths.has(path)) throw Error('技能包中含有未获支持的文件路径。')
    const text = Object.getOwnPropertyDescriptor(files, path).value
    if (typeof text !== 'string' || text.length > 1048576 || /[\u0000\ud800-\udfff]/u.test(text)) {
      throw Error('技能文件过长或内容不是有效文本。')
    }
    const name = utf8.encode(slug + '/' + path)
    const bytes = utf8.encode(text)
    return { name, bytes, crc: crc32(bytes) }
  })
  const length = entries.reduce((n,e) => n + 30 + 46 + 2 * e.name.length + e.bytes.length, 22)
  const output = new Uint8Array(length)
  const view = new DataView(output.buffer)
  let at = 0
  const u16 = n => { view.setUint16(at, n, true); at += 2 }
  const u32 = n => { view.setUint32(at, n, true); at += 4 }
  const put = data => { output.set(data, at); at += data.length }
  function header(e) {
    u16(20); u16(0x800); u16(0) // version, UTF-8 flag, no compression
    u16(0); u16(33) // 1980-01-01, no local timestamps
    u32(e.crc); u32(e.bytes.length); u32(e.bytes.length)
    u16(e.name.length); u16(0)
  }
  for (const e of entries) {
    e.offset = at
    u32(0x04034b50); header(e); put(e.name); put(e.bytes)
  }
  const directory = at
  for (const e of entries) {
    u32(0x02014b50); u16(20); header(e)
    u16(0); u16(0); u16(0); u32(0); u32(e.offset); put(e.name)
  }
  const directorySize = at - directory
  u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length)
  u32(directorySize); u32(directory); u16(0)
  return output
}
