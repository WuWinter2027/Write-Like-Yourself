// Lazy-loaded by import.js. Keep worker code independent of the browser origin,
// including DSH's custom desktop scheme. Only static code enters the Blob.
// Document bytes are always structured-cloned data and are never executable.
import { parserFactory } from './vendor/pdfjs/engine.mjs'
import cmaps from './vendor/pdfjs/cmaps.mjs'

async function extractDocument(factory, input, maps) {
  const errors = {
    pages: 'PDF 超过 200 页，请分段导入。',
    size: 'PDF 正文超过 10 万字符，请分段导入。',
    empty: 'PDF 没有可提取的文字。扫描件请先做 OCR，再导入带文字层的 PDF。',
    locked: 'PDF 受密码保护，请先另存为未加密的文件。',
    broken: 'PDF 无法读取，请检查文件是否完整，或另存为带文字层的 PDF。'
  }
  class LocalData {
    async fetch({kind,filename}) {
      if (kind === 'cMapUrl' && Object.hasOwn(maps,filename)) {
        return Uint8Array.from(atob(maps[filename]), c => c.charCodeAt(0))
      }
      throw new Error('Local PDF resource unavailable')
    }
  }
  let task
  try {
    const open = factory()
    task = open({
      data: input, BinaryDataFactory: LocalData, verbosity: 0,
      useWorkerFetch: false, useWasm: false, isEvalSupported: false, enableXfa: false,
      isOffscreenCanvasSupported: false, isImageDecoderSupported: false,
      useSystemFonts: false, disableFontFace: true, maxImageSize: 1,
      disableRange: true, disableStream: true, disableAutoFetch: true
    })
    const doc = await task.promise
    if (doc.numPages > 200) return { error:errors.pages }
    const pages = []
    let length = 0, pieces = 0
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const reader = page.streamTextContent({ includeMarkedContent: false }).getReader()
      const lines = []
      try {
        for (;;) {
          const {value,done} = await reader.read()
          if (done) break
          for (const item of value.items) {
            if (typeof item.str !== 'string') continue
            const text = item.str + (item.hasEOL ? '\n' : '')
            length += text.length
            // Bound pathological documents with very many empty positioning operations, too.
            if (length > 100000 || ++pieces > 400000) {
              await reader.cancel(new Error('PDF text limit')).catch(()=>{})
              return {error:errors.size}
            }
            if (text) lines.push(text)
          }
        }
      } finally {
        reader.releaseLock()
        page.cleanup()
      }
      const pageText = lines.join('').replace(/\u0000/g,'').replace(/[ \t]+\n/g,'\n').trim()
      if (pageText) {
        if (pages.length) length += 2
        if (length > 100000) return {error:errors.size}
        pages.push(pageText)
      }
    }
    const text = pages.join('\n\n')
    if (!text || !/[\p{Letter}\p{Number}]/u.test(text)) return {error:errors.empty}
    return {text}
  } catch (e) {
    return {error:e?.name === 'PasswordException' ? errors.locked : errors.broken}
  } finally {
    if (task) await task.destroy().catch(()=>{})
  }
}

// Normal installations process untrusted PDF data off the UI thread, one file
// per disposable worker. If the host disallows blob workers, an identical local
// parser runs in-page. A parse failure is never retried outside the worker.
async function runParser(bytes) {
  if (typeof Worker !== 'function' || typeof URL.createObjectURL !== 'function') {
    return extractDocument(parserFactory, new Uint8Array(bytes), cmaps)
  }
  let worker, url, timer, started = false
  try {
    const script = new Blob([
      '"use strict";\nconst extract = (',extractDocument.toString(),');\nconst init = (',
      parserFactory.toString(),');\n',
      'onmessage = async ({data})=>{ postMessage(await extract(init,data.bytes,data.maps)) };',
      'postMessage("ready");'
    ], { type:'text/javascript' })
    url = URL.createObjectURL(script)
    worker = new Worker(url, { name:'wly-pdf' })
    return await new Promise((resolve,reject)=>{
      timer = setTimeout(()=>resolve({error:'PDF 解析超时，请分段导入。'}),30000)
      worker.onerror = event=>{ event.preventDefault(); reject(new Error('PDF Worker')) }
      worker.onmessage = ({data})=>{
        if (data === 'ready' && !started) {
          started = true
          const copy = new Uint8Array(bytes)
          worker.postMessage({bytes:copy,maps:cmaps},[copy.buffer])
        } else if (started) {
          resolve(data)
        }
      }
    })
  } catch {
    if (started) throw new Error('PDF 解析中止，请另存为带文字层的 PDF 后重试。')
    return extractDocument(parserFactory,new Uint8Array(bytes),cmaps)
  } finally {
    clearTimeout(timer)
    worker?.terminate()
    if (url) URL.revokeObjectURL(url)
  }
}

export async function readPdf(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('PDF 文件为空或无效。')
  if (bytes.byteLength > 16*1024*1024) throw new Error('PDF 单文件上限为 16 MiB，请分段导入。')
  if (!/%PDF-\d\.\d/.test(String.fromCharCode(...bytes.subarray(0,1024)))) {
    throw new Error('无法识别 PDF 文件，请检查扩展名及文件内容。')
  }
  const result = await runParser(bytes)
  if (!result?.text) throw new Error(result?.error || '未能读取 PDF 正文。')
  return result.text
}
