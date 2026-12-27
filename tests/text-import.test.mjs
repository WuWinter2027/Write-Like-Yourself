import test from 'node:test'
import assert from 'node:assert/strict'
import { readSampleFile, supportedFiles } from '../import.js'

const read = (name, content) => readSampleFile(new File([content], name))
const hex = s => Buffer.from(s, 'hex')

test('TXT and Markdown aliases support UTF-8, Chinese headings, indentation and mixed line endings', async () => {
  for (const ext of ['txt','text','md','markdown','mdown','mkd']) {
    assert.ok(supportedFiles.split(',').includes('.' + ext))
    const input = '\ufeff# 案例分析\r\n  甲与乙\r\t* 争点一\f二。'
    assert.equal(await read('备份.2026.' + ext.toUpperCase(), input), '# 案例分析\n  甲与乙\n\t* 争点一\n二。')
  }
  await assert.rejects(read('笔记.md.exe','不可用'), /请选择/)
})

test('UTF-16 handles both BOM byte orders, surrogate pairs, and rejects incomplete Unicode', async () => {
  const doc = Buffer.from('\ufeff开庭记录 𠀀\r\n第二段。','utf16le')
  assert.equal(await read('甲.txt', doc), '开庭记录 𠀀\n第二段。')
  assert.equal(await read('乙.md', Buffer.from(doc).swap16()), '开庭记录 𠀀\n第二段。')
  for (const buf of [doc.subarray(0,doc.length-1),hex('fffe00d8'),hex('fffE00002d4e0000'),hex('efbbbfd6d0')]) {
    await assert.rejects(read('错误.txt',buf), /UTF-8/)
  }
})

test('GBK and four-byte GB18030 Chinese text is recognized only after strict UTF-8 decoding fails', async () => {
  assert.equal(await read('旧笔记.txt',hex('d6d0cec40d0a414243')), '中文\nABC')
  assert.equal(await read('罕见字.markdown',hex('95328236a1a3')), '𠀀。')
  assert.equal(await read('utf8.mkd',Buffer.from('中文')), '中文')
})

test('binary signatures, invalid encodings and hidden control characters are rejected', async () => {
  for (const bad of ['%PDF-1.4\n1 0 obj','GIF89a','{\\rtf1 hello}','ABC\u0000123','ABC\u001b123',
    hex('d0cf11e0a1b11ae1'),hex('504b0304'),hex('ff'),hex('c328'),hex('81308130'),hex('ffd8ffe0')]) {
    await assert.rejects(read('伪装.md',bad), /UTF-8/)
  }
  await assert.rejects(read('空白.txt',hex('fffe2000')), /正文/)
})

test('RTF honors declared ANSI and Unicode runs and ignores hidden object data', async () => {
  const rtf = "{\\rtf1\\ansi\\ansicpg936{\\fonttbl hidden;}\\'d6\\'d0\\'ce\\'c4\\par " +
    "{\\field{\\*\\fldinst HYPERLINK hidden}{\\fldrslt \\u20013?\\u25991?}}\\tab \\{ok\\}{\\pict\\bin3 {}x}}"
  for (const prefix of ['', '\uFEFF']) assert.equal(await read('案例.RTF', prefix+rtf), '中文\n中文\t{ok}')
  for (const bad of ['<html><body>正文</body></html>', '{\\rtf1 ','{\\rtf1\\bin99 x}','{\\rtfake1 test}']) {
    await assert.rejects(read('错误.rtf',bad), /RTF/)
  }
})

test('dispatch enforces 16 MiB for PDFs and 8 MiB otherwise before and after reading', async () => {
  for (const [name,max] of [['f.PdF',16],['f.doc',8],['f.docx',8],['f.text',8],['f.rtf',8]]) {
    const rx = new RegExp(max + ' MiB')
    const size = max*1024*1024+1
    await assert.rejects(readSampleFile({name,size}),rx)
    await assert.rejects(readSampleFile({name,size:1,arrayBuffer:async()=>new ArrayBuffer(size)}),rx)
    await assert.rejects(readSampleFile({name,size:size-1}),/无法读取/)
  }
})
