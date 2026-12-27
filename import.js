// Browser and Node. Only parse files selected by the user.
import { legacyWordText } from './legacy-doc.js'
import { readPlainText, readRtf } from './text-import.js'

export const supportedFiles = '.txt,.text,.md,.markdown,.mdown,.mkd,.rtf,.doc,.docx,.pdf'
const extensions = new Set(supportedFiles.split(',').map(s => s.slice(1)))
const FILE_LIMIT = 8 * 1024 * 1024
const PDF_LIMIT = 16 * 1024 * 1024
const XML_LIMIT = 16 * 1024 * 1024
const MAIN = new TextEncoder().encode('word/document.xml')
const BAD_ZIP = 'Word 文件不完整或格式不符，请用 Word 另存为普通 .docx 后重试。'
const BAD_XML = '无法解析 Word 正文，请另存为 .docx 或粘贴正文。'
const LOCKED = '不支持加密的 Word 文件，请先另存为未加密的 .docx。'
const TOO_LARGE = '文件超过 8 MiB，请选取较短的样本。'
const PDF_LARGE = 'PDF 超过 16 MiB，请分段后再导入。'
const XML_LARGE = 'Word 正文的 XML 超过 16 MiB，请拆分文档后再导入。'

function check(ok, message = BAD_ZIP) {
  if (!ok) throw new Error(message)
}

function decode(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n')
  } catch {
    throw new Error('内容并非有效 UTF-8，请转换编码或直接粘贴正文。')
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})

function crc32(bytes) {
  let crc = 0xffffffff
  for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255]
  return (crc ^ 0xffffffff) >>> 0
}

// Read sizes from the central directory. A local header may use a data descriptor.
function mainPart(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u16 = at => data.getUint16(at, true)
  const u32 = at => data.getUint32(at, true)
  const isMain = (at, size) => size === MAIN.length && MAIN.every((b, i) => bytes[at + i] === b)
  check(bytes.length >= 22)
  check(u32(0) !== 0xe011cfd0, LOCKED)
  const min = Math.max(0, bytes.length - 22 - 65535)
  let end = bytes.length - 22
  while (end >= min && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length)) end--
  check(end >= min && u32(end + 4) === 0)
  const count = u16(end + 10)
  const directory = u32(end + 16)
  check(count === u16(end + 8) && count < 65535 && directory + u32(end + 12) === end)
  let at = directory, part
  for (let i = 0; i < count; i++) {
    check(at + 46 <= end && u32(at) === 0x02014b50)
    const nameSize = u16(at + 28)
    const next = at + 46 + nameSize + u16(at + 30) + u16(at + 32)
    check(next <= end)
    if (isMain(at + 46, nameSize)) {
      check(!part && u16(at + 34) === 0)
      const local = u32(at + 42)
      check(local + 30 <= directory && u32(local) === 0x04034b50)
      check(isMain(local + 30, u16(local + 26)))
      check(!((u16(at + 8) | u16(local + 6)) & 0x41), LOCKED)
      const method = u16(at + 10), size = u32(at + 24)
      check(method === u16(local + 8) && (method === 0 || method === 8))
      check(size <= XML_LIMIT, XML_LARGE)
      const offset = local + 30 + nameSize + u16(local + 28)
      const stop = offset + u32(at + 20)
      check(stop <= directory)
      part = { method, size, crc: u32(at + 16), bytes: bytes.subarray(offset, stop) }
    }
    at = next
  }
  check(at === end && part)
  return part
}

async function inflate(part) {
  let stream
  try {
    stream = new DecompressionStream('deflate-raw')
  } catch {
    throw new Error('当前运行环境不支持 Word 解压，请粘贴正文或导入 UTF-8 文本。')
  }
  const reader = new Blob([part.bytes]).stream().pipeThrough(stream).getReader()
  const result = new Uint8Array(part.size)
  let used = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      // Enforce the limit even if the archive lies about its uncompressed size.
      check(used + value.byteLength <= result.length)
      result.set(value, used)
      used += value.byteLength
    }
    check(used === result.length)
    return result
  } catch {
    await reader.cancel().catch(() => {})
    throw new Error(BAD_ZIP)
  } finally {
    reader.releaseLock()
  }
}

const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function unescapeXml(s) {
  return s.replace(/&(#\d{1,7}|#x[\da-fA-F]{1,6}|amp|lt|gt|quot|apos);|&/g, (_, entity) => {
    check(entity, BAD_XML)
    if (named[entity]) return named[entity]
    const n = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    check(n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff), BAD_XML)
    return String.fromCodePoint(n)
  })
}

// A bounded WordprocessingML text reader, not a general XML or HTML renderer.
// Reject declarations such as DTDs. Ignore field instructions, deleted runs,
// objects and drawings. No external relationships are ever resolved.
function wordText(xml) {
  const stack = [], out = []
  let pos = 0, prefix, body = 0, paragraph = 0, skip = 0, nodes = 0
  const ignored = new Set(['del', 'moveFrom', 'drawing', 'pict', 'object'])
  function emit(s) {
    if (!skip && paragraph && stack[stack.length - 1] === prefix + 't') out.push(s)
  }
  function close() {
    const depth = stack.length
    if (skip === depth) skip = 0
    if (paragraph === depth) { out.push('\n'); paragraph = 0 }
    if (body === depth) body = 0
    stack.pop()
  }
  while (pos < xml.length) {
    const start = xml.indexOf('<', pos)
    if (start < 0) { check(!xml.slice(pos).trim(), BAD_XML); break }
    if (pos < start && !skip && paragraph && stack[stack.length - 1] === prefix + 't') {
      emit(unescapeXml(xml.slice(pos, start)))
    }
    check(++nodes <= 1000000, BAD_XML)
    const cdata = xml.startsWith('<![CDATA[', start)
    const tail = cdata ? ']]>' : xml.startsWith('<!--', start) ? '-->' : xml.startsWith('<?', start) ? '?>' : ''
    if (tail) {
      const end = xml.indexOf(tail, start + 2)
      check(end >= 0, BAD_XML)
      if (cdata) emit(xml.slice(start + 9, end))
      pos = end + tail.length
      continue
    }
    check(xml[start + 1] !== '!', BAD_XML)
    let end = start + 1
    for (; end < xml.length && xml[end] !== '>'; end++) {
      if (xml[end] === '"' || xml[end] === "'") {
        end = xml.indexOf(xml[end], end + 1)
        check(end >= 0, BAD_XML)
      }
    }
    check(end < xml.length, BAD_XML)
    pos = end + 1
    const tag = xml.slice(start + 1, end)
    if (tag.startsWith('/')) {
      check(stack.length && tag.slice(1).trim() === stack[stack.length - 1], BAD_XML)
      close()
      continue
    }
    const full = /^[\w.:-]+/.exec(tag)?.[0]
    check(full && stack.length < 256, BAD_XML)
    if (!stack.length) {
      check(prefix === undefined && /^(?:[\w.-]+:)?document$/.test(full), BAD_XML)
      prefix = full.slice(0, -'document'.length)
    }
    stack.push(full)
    const name = full.startsWith(prefix) ? full.slice(prefix.length) : ''
    if (!skip) {
      if (ignored.has(name)) skip = stack.length
      else if (name === 'body' && stack.length === 2) body = stack.length
      else if (body && name === 'p' && !paragraph) paragraph = stack.length
      else if (paragraph && (name === 'br' || name === 'cr')) out.push('\n')
      else if (paragraph && name === 'tab') out.push('\t')
    }
    if (tag.endsWith('/')) close()
  }
  check(!stack.length && prefix !== undefined, BAD_XML)
  return out.join('').replace(/\n$/, '')
}

export async function readSampleFile(file) {
  const ext = /\.([a-z]+)$/i.exec(file?.name || '')?.[1].toLowerCase()
  check(extensions.has(ext), '请选择 TXT、Markdown、RTF、DOC、DOCX 或 PDF 文件。')
  const sizeLimit = ext === 'pdf' ? PDF_LIMIT : FILE_LIMIT
  const tooLarge = ext === 'pdf' ? PDF_LARGE : TOO_LARGE
  check(file.size <= sizeLimit, tooLarge)
  let bytes
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    throw new Error('无法读取所选文件，请检查文件是否可用。')
  }
  check(bytes.length <= sizeLimit, tooLarge)
  let text
  if (ext === 'pdf') {
    check(bytes.length >= 8, 'PDF 文件不完整，请检查文件。')
    const { readPdf } = await import('./pdf-import.js')
    text = await readPdf(bytes)
  } else if (ext === 'rtf') {
    text = readRtf(bytes)
  } else if (ext === 'doc' && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    text = legacyWordText(bytes)
  } else if (ext === 'docx' || ext === 'doc') {
    const part = mainPart(bytes)
    const plain = part.method === 8 ? await inflate(part) : part.bytes
    check(plain.length === part.size && crc32(plain) === part.crc)
    text = wordText(decode(plain))
  } else {
    text = readPlainText(bytes)
  }
  check(text.trim(), '未找到可读取的正文。请粘贴文字或改用含文本的文件。')
  return text
}
