import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readPdf } from '../pdf-import.js'

// Synthetic, self-contained PDF 1.4. No user files, PDF editor or network needed.
const bytes = text => new TextEncoder().encode(text)
const hex = text => Array.from(text,c=>c.charCodeAt(0).toString(16).padStart(4,'0')).join('')
const chinese = text => 'BT /C 14 Tf 55 734 Td <'+hex(text)+'> Tj ET'
const english = text => 'BT /E 12 Tf 55 690 Td ('+text+') Tj ET'
function pdf(streams,locked=false) {
  const pages=streams.map((_,i)=>(5+i*2)+' 0 R').join(' ')
  const objs=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count '+streams.length+' /Kids ['+pages+'] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H '+
      '/DescendantFonts [ << /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light '+
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 0 >> /DW 1000 '+
      '/FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /FontBBox [-50 -250 1000 850] '+
      '/Flags 6 /Ascent 750 /Descent -250 /CapHeight 740 /ItalicAngle 0 /StemV 57 >> >> ] >>'
  ]
  for (const stream of streams) {
    objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] '+
      '/Resources << /Font << /E 3 0 R /C 4 0 R >> >> /Contents '+(objs.length+2)+' 0 R >>')
    objs.push('<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream')
  }
  const protection=locked ? '/Encrypt '+(objs.length+1)+' 0 R /ID [<FF00> <FF00>]' : ''
  if (locked) objs.push('<< /Filter /Standard /V 1 /R 2 /P -4 /O <'+'00'.repeat(32)+'> /U <'+'11'.repeat(32)+'> >>')
  let text='%PDF-1.4\n'
  const lines=['0000000000 65535 f ']
  for (let i=0;i<objs.length;i++){
    lines.push(String(text.length).padStart(10,'0')+' 00000 n ')
    text+=(i+1)+' 0 obj\n'+objs[i]+'\nendobj\n'
  }
  const offset=text.length
  return bytes(text+'xref\n0 '+lines.length+'\n'+lines.join('\n')+
    '\ntrailer\n<< /Root 1 0 R /Size '+lines.length+' '+protection+' >>\nstartxref\n'+offset+'\n%%EOF\n')
}
test('PDF 读取中文 CID 字体、混排英文和多页段落，保留原字节',async()=>{
  const first='仅凭这份材料，尚不能认定甲知情。'
  const last='例外情况有待查明。'
  const file=pdf([chinese(first)+'\n'+english('Source text'),chinese(last)])
  const copy=file.slice()
  assert.equal(await readPdf(file),first+'\nSource text\n\n'+last)
  assert.deepEqual(file,copy)
})
test('PDF 空白页与纯图形页提示 OCR，不编造正文',async()=>{
  await assert.rejects(readPdf(pdf(['0 0 100 100 re f'])),/PDF.*OCR/)
  assert.equal(await readPdf(pdf(['0 0 90 90 re f',english('Second page')])), 'Second page')
})
test('PDF 受保护、签名错误、结构损坏时给出明确消息',async()=>{
  await assert.rejects(readPdf(pdf([english('Locked')],true)),/PDF.*密码/)
  await assert.rejects(readPdf(bytes('ok')),/PDF/)
  await assert.rejects(readPdf(bytes('%PDF-1.4\nbroken')),/PDF.*无法读取/)
  await assert.rejects(readPdf(null),/PDF/)
})
test('PDF 文件大小、总页数和正文长度受限',async()=>{
  await assert.rejects(readPdf(new Uint8Array(16*1024*1024+1)),/PDF.*16 MiB/)
  await assert.rejects(readPdf(pdf(Array(201).fill(english('Limit')))),/PDF.*200 页/)
  const page='BT /E 9 Tf 40 710 Td 12 TL '+('(abcdefghijklmnopqrstuvwxyz) Tj T* '.repeat(45))+'ET'
  await assert.rejects(readPdf(pdf(Array(90).fill(page))),/PDF.*10 万/)
})
test('PDF 模块不覆盖宿主的全局 PDF.js 实例',async()=>{
  const lib=globalThis.pdfjsLib, worker=globalThis.pdfjsWorker
  assert.equal(await readPdf(pdf([english('Hello')])), 'Hello')
  assert.equal(globalThis.pdfjsLib,lib)
  assert.equal(globalThis.pdfjsWorker,worker)
})
