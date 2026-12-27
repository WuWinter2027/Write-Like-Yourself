import { readSampleFile } from './import.js'
import { maxLength } from './profile.js'

const fileLimit = 100
const textLimit = 1_750_000
const normalized = text => text.trim().replace(/\s+/gu, ' ')

function checkCancelled(signal) {
  if (signal?.aborted) throw new DOMException('已取消批量导入。', 'AbortError')
}

function baseName(file, index) {
  // File.name normally excludes the directory. Also strip paths supplied by a
  // desktop file picker or test adapter, and remove bidi overrides in labels.
  const fallback = '样本 ' + (index + 1)
  const filename = String(file?.name || '').split(/[/\\]/).pop()
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim() || fallback
  const title = filename.replace(/\.[^.]+$/, '').trim()
    .slice(0, 100).replace(/[\ud800-\udbff]$/, '').trim() || fallback
  return { filename, title }
}

/**
 * Stage a selection for review, without modifying the archive. Only the caller
 * decides which rows to save and under which genre and provenance. Decoding one
 * file at a time bounds transient memory when Word documents expand in memory.
 */
export async function prepareBatch(files, existing = [], { onProgress, signal, read = readSampleFile } = {}) {
  checkCancelled(signal)
  const selected = Array.from(files)
  const seen = new Map(existing.map(s => [normalized(s.text), '与当前文体中已保存的样本重复。']))
  const batchId = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
  const rows = []
  let chars = 0
  for (const [i, file] of selected.entries()) {
    checkCancelled(signal)
    const row = {
      id: batchId + '-' + i, ...baseName(file, i),
      status: 'error', text: '', detail: ''
    }
    if (i >= fileLimit) {
      row.detail = '每批最多读取 100 份文件，请另分一批。'
    } else {
      try {
        const text = await read(file)
        if (typeof text !== 'string' || !text.trim()) {
          row.detail = '没有可读取的正文，请检查文件。'
        } else if (text.length > maxLength) {
          row.detail = '单份样本超过 10 万字符，请先分段。'
        } else {
          const key = normalized(text)
          if (seen.has(key)) {
            row.status = 'duplicate'
            row.detail = seen.get(key)
          } else if (chars + text.length > textLimit) {
            row.detail = '本批样本合计超过 175 万字符，请分批导入。'
          } else {
            row.status = 'ready'
            row.text = text
            chars += text.length
            seen.set(key, '与本批第 ' + (i + 1) + ' 份样本重复。')
          }
        }
      } catch (error) {
        row.detail = error?.message || '文件读取失败，请检查格式。'
      }
    }
    checkCancelled(signal)
    rows.push(row)
    onProgress?.(rows.length, selected.length)
  }
  checkCancelled(signal)
  return rows
}
