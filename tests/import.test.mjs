import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateRawSync } from 'node:zlib'
import { readSampleFile } from '../import.js'

const file = (name, content) => new File([content], name)
const xml = body => '<?xml version="1.0" encoding="UTF-8"?>' +
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:body>' + body + '</w:body></w:document>'
const plain = '<w:p><w:r><w:t>甲说</w:t></w:r></w:p>'

// Intentionally construct a tiny ZIP in memory, with controllable central
// records. This covers both stored data and the form used by stream writers.
function zip(parts, comment = '') {
  const files = [], headers = []
  let offset = 0
  for (const part of parts) {
    const { name = 'word/document.xml', text, method = 8, flags = 0 } = part
    const path = Buffer.from(name), data = Buffer.from(text)
    const payload = method ? deflateRawSync(data) : data
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(part.crc ?? crc32(data), 14)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(part.size ?? data.length, 22)
    local.writeUInt16LE(path.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    local.copy(central, 6, 4, 30)
    central.writeUInt32LE(offset, 42)
    const descriptor = flags & 8 ? Buffer.from(local.subarray(14, 26)) : Buffer.alloc(0)
    if (flags & 8) local.fill(0, 14, 26)
    files.push(local, path, payload, descriptor)
    headers.push(central, path)
    offset += local.length + path.length + payload.length + descriptor.length
  }
  const end = Buffer.alloc(22), directory = Buffer.concat(headers)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(parts.length, 8)
  end.writeUInt16LE(parts.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(Buffer.byteLength(comment), 20)
  return Buffer.concat([...files, directory, end, Buffer.from(comment)])
}

const load = parts => readSampleFile(file('判例.docx', zip(parts)))

test('UTF-8 BOM and line endings are normalized without stripping indentation', async () => {
  for (const ext of ['txt', 'MD', 'markdown']) {
    assert.equal(await readSampleFile(file('文稿.' + ext, '\uFEFF  “判断”\r\n段落二\r结尾')), '  “判断”\n段落二\n结尾')
  }
})

test('unsupported files and binary, invalid or empty text are rejected', async () => {
  await assert.rejects(readSampleFile(file('a.pdf', 'ok')), /PDF 文件不完整/)
  await assert.rejects(readSampleFile(file('a.md', new Uint8Array([255, 255]))), /UTF-8/)
  await assert.rejects(readSampleFile(file('a.md', 'x\0y')), /UTF-8/)
  await assert.rejects(readSampleFile(file('a.md', '\n  ')), /正文/)
  await assert.rejects(readSampleFile({ name: 'a.md', size: 8388609 }), /8 MiB/)
  await assert.rejects(readSampleFile({ name: 'a.md', size: 3 }), /无法读取/)
})

test('Word runs, inner quotes, character entities, paragraphs, manual breaks and tables', async () => {
  const doc = xml('<w:p><w:r><w:t>是否采纳“甲</w:t></w:r><w:r><w:t>说”？</w:t>' +
    '<w:br/><w:t xml:space="preserve"> &#x4E59;&#35828;&amp;&lt;AB&gt;</w:t><w:tab/>' +
    '<w:t>&quot;转引&quot; &apos;1&apos;</w:t></w:r></w:p><w:p/>' +
    '<w:tbl><w:tr><w:tc>' + plain + '</w:tc></w:tr></w:tbl>')
  const bytes = zip([
    { name: 'word/header1.xml', text: '不属于正文' },
    { text: doc, flags: 8 },
    { name: 'word/comments.xml', text: '意见不属于样本' }
  ], '备注')
  assert.equal(await readSampleFile(file('样本.DOCX', bytes)), '是否采纳“甲说”？\n 乙说&<AB>\t"转引" \'1\'\n\n甲说')
})

test('stored XML skips revisions marked deleted, field instructions and embedded objects', async () => {
  const text = xml('<w:p><w:del><w:r><w:t>不显示</w:t></w:r></w:del>' +
    '<w:r><w:instrText>FIELD COMMAND</w:instrText></w:r><w:object>' + plain + '</w:object>' +
    '<w:r><w:t><![CDATA[<保留>]]></w:t></w:r></w:p><!-- ignore -->' + plain)
  assert.equal(await load([{ text, method: 0 }]), '<保留>\n甲说')
})

test('unsupported, duplicate, truncated, encrypted, overlarge and corrupt ZIP payloads fail closed', async () => {
  const doc = { text: xml(plain) }
  await assert.rejects(load([{ ...doc, name: 'word/other.xml' }]), /不完整/)
  await assert.rejects(load([doc, doc]), /不完整/)
  await assert.rejects(load([{ ...doc, flags: 1 }]), /加密/)
  await assert.rejects(load([{ ...doc, crc: 0 }]), /不完整/)
  await assert.rejects(load([{ ...doc, method: 12 }]), /不完整/)
  await assert.rejects(load([{ ...doc, size: 16 * 1024 * 1024 + 1 }]), /16 MiB/)
  await assert.rejects(load([{ ...doc, size: 1 }]), /不完整/)
  const broken = zip([doc])
  await assert.rejects(readSampleFile(file('a.docx', broken.subarray(0, 10))), /不完整/)
  broken.writeUInt32LE(0xfffffffe, broken.length - 6)
  await assert.rejects(readSampleFile(file('a.docx', broken)), /不完整/)
})

test('empty Word body, DTD, invalid entities and mismatched XML fail safely', async () => {
  await assert.rejects(load([{ text: xml('<w:p/>') }]), /正文/)
  await assert.rejects(load([{ text: '<!DOCTYPE w:document>' + xml(plain) }]), /解析/)
  await assert.rejects(load([{ text: xml(plain.replace('甲说', '&unknown;')) }]), /解析/)
  await assert.rejects(load([{ text: xml(plain.replace('</w:r>', '</w:x>')) }]), /解析/)
})
