import { legacyWordText } from './legacy-doc.js'

const INVALID = '无法识别文本编码或内容。请使用 UTF-8、带 BOM 的 UTF-16 或简体中文 GB18030 文本。'
const BINARY = '文件可能是二进制数据或其他格式。请检查扩展名，或另存为 UTF-8 纯文本。'
const RTF_BAD = '无法读取 RTF 正文。请检查文件是否完整，或另存为 DOCX 后重试。'
const hasUtf8Bom = b => b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf
const decode = (bytes, encoding) => new TextDecoder(encoding, { fatal: true }).decode(bytes)

// Honour explicit byte-order marks. Never retry broken Unicode with a more
// permissive code page. Unmarked valid UTF-8 always takes priority.
function detect(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    if (bytes[2] === 0 && bytes[3] === 0) throw new Error(INVALID)
    return decode(bytes, 'utf-16le')
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode(bytes, 'utf-16be')
  if (hasUtf8Bom(bytes)) return decode(bytes, 'utf-8')
  if (bytes.includes(0)) throw new Error(BINARY)
  try {
    return decode(bytes, 'utf-8')
  } catch {
    // GB18030 covers GBK and GB2312. Limit fallback to Chinese prose so that
    // an arbitrary non-UTF input is less likely to be mistaken for a sample.
    const text = decode(bytes, 'gb18030')
    if (!/\p{Script=Han}/u.test(text)) throw new Error(INVALID)
    return text
  }
}

function clean(text) {
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f\ufffe\uffff]/u.test(text)) throw new Error(BINARY)
  return text.replace(/\r\n?|\f/g, '\n')
}

export function readPlainText(bytes) {
  let text
  try {
    text = detect(bytes)
  } catch (error) {
    throw new Error(error.message === BINARY ? BINARY : INVALID)
  }
  // Some other formats have entirely textual headers and even valid UTF-8.
  if (/^(?:%PDF-\d\.|GIF8[79]a|\{\\rtf\d)/.test(text)) throw new Error(BINARY)
  return clean(text)
}

export function readRtf(bytes) {
  // Keep the payload as bytes until the RTF parser handles its own code page,
  // ANSI escapes, Unicode fallbacks, and lengths of embedded objects.
  const raw = hasUtf8Bom(bytes) ? bytes.subarray(3) : bytes
  if (!/^\{\\rtf1\b/.test(String.fromCharCode(...raw.subarray(0, 7)))) throw new Error(RTF_BAD)
  try {
    return clean(legacyWordText(raw))
  } catch {
    throw new Error(RTF_BAD)
  }
}
