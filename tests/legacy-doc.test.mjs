import test from 'node:test'
import assert from 'node:assert/strict'
import { readSampleFile } from '../import.js'

const END = 0xfffffffe, NONE = 0xffffffff
const load = data => readSampleFile(new File([data], '测试文稿.DOC'))

// Build a small, deterministic WordDocument and its CLX. The text is
// deliberately out of physical order. None of these samples are user files.
function document({ version = 3, mini = true, oneTable = true, flags = 0, old = false } = {}) {
  const sector = version === 3 ? 512 : 4096
  const docSectors = 4096 / sector, table = 2 + docSectors
  const sectors = table + (mini ? 2 : docSectors)
  const bytes = Buffer.alloc((sectors + 1) * sector)
  const block = id => bytes.subarray((id + 1) * sector)
  bytes.set(Buffer.from('d0cf11e0a1b11ae1', 'hex'))
  bytes.writeUInt16LE(0x3e, 24)
  bytes.writeUInt16LE(version, 26)
  bytes.writeUInt16LE(0xfffe, 28)
  bytes.writeUInt16LE(version === 3 ? 9 : 12, 30)
  bytes.writeUInt16LE(6, 32)
  bytes.writeUInt32LE(version === 4 ? 1 : 0, 40)
  bytes.writeUInt32LE(1, 44)
  bytes.writeUInt32LE(1, 48)
  bytes.writeUInt32LE(4096, 56)
  bytes.writeUInt32LE(mini ? table + 1 : END, 60)
  bytes.writeUInt32LE(mini ? 1 : 0, 64)
  bytes.writeUInt32LE(END, 68)
  bytes.fill(255, 80, 512)
  const fat = block(0).subarray(0, sector)
  fat.fill(255)
  fat.writeUInt32LE(0xfffffffd, 0)
  fat.writeUInt32LE(END, 4)
  const chain = (start, length) => {
    for (let i = 0; i < length; i++) {
      fat.writeUInt32LE(i + 1 === length ? END : start + i + 1, (start + i) * 4)
    }
  }
  chain(2, docSectors)
  if (mini) {
    chain(table, 1)
    chain(table + 1, 1)
    block(table + 1).writeUInt32LE(1, 0)
    block(table + 1).writeUInt32LE(END, 4)
  } else chain(table, docSectors)
  const dir = (n, name, start, size, sibling = NONE) => {
    const e = block(1).subarray(n * 128)
    e.write(name, 'utf16le')
    e.writeUInt16LE((name.length + 1) * 2, 64)
    e[66] = n ? 2 : 5
    e.writeUInt32LE(NONE, 68)
    e.writeUInt32LE(sibling, 72)
    e.writeUInt32LE(n ? NONE : 1, 76)
    e.writeUInt32LE(start, 116)
    e.writeUInt32LE(size, 120)
  }
  dir(0, 'Root Entry', mini ? table : END, mini ? 128 : 0)
  dir(1, 'WordDocument', 2, 4096, 2)
  dir(2, oneTable ? '1Table' : '0Table', mini ? 0 : table, mini ? 128 : 4096)
  const doc = block(2)
  doc.writeUInt16LE(0xa5ec)
  doc.writeUInt16LE(old ? 0x65 : 0xc1, 2)
  doc.writeUInt16LE((oneTable ? 0x200 : 0) | flags, 10)
  doc.writeUInt16LE(14, 32)
  doc.writeUInt16LE(22, 62)
  doc.writeUInt16LE(93, 152)
  const parts = [
    ['引文', 2600, false],
    ['\x93OK\x94\r', 1024, true],
    ['甲\t乙\x0b\x13HYPERLINK "private"\x14标题\x15。\r', 1800, false],
    ['注释不属于正文', 1160, false]
  ]
  const omit = parts[3][0].length
  const clx = block(table).subarray(24)
  clx.set([1, 2, 0, 3, 4, 2])
  const n = parts.length
  clx.writeUInt32LE(n * 12 + 4, 6)
  let cp = 0
  for (let i = 0; i < n; i++) {
    const [text, offset, packed] = parts[i]
    clx.writeUInt32LE(cp, 10 + i * 4)
    doc.write(text, offset, packed ? 'latin1' : 'utf16le')
    clx.writeUInt32LE(packed ? offset * 2 + 0x40000000 : offset, 10 + (n + 1) * 4 + i * 8 + 2)
    cp += text.length
  }
  clx.writeUInt32LE(cp, 10 + n * 4)
  doc.writeUInt32LE(cp - omit, 76)
  doc.writeUInt32LE(24, 418)
  doc.writeUInt32LE(10 + n * 12 + 4, 422)
  return { bytes, fat, doc, clx, miniFAT: block(table + 1), directory: block(1) }
}

test('DOC imports Unicode and compressed pieces in logical order, omitting instructions and later stories', async () => {
  for (const version of [3, 4]) for (const mini of [true, false]) {
    assert.equal(await load(document({ version, mini, oneTable: mini }).bytes), '引文“OK”\n甲\t乙\n标题。')
  }
})

test('DOC rejects passwords, missing starts and unsupported prior Word versions', async () => {
  await assert.rejects(load(document({ flags: 0x100 }).bytes), /加密/)
  await assert.rejects(load(document({ old: true }).bytes), /95/)
  await assert.rejects(load(document().bytes.subarray(0, 400)), /旧版 Word/)
  await assert.rejects(load('plain text'), /旧版 Word/)
})

test('DOC guards sector chains, directory cycles, magic offsets and declared lengths', async () => {
  for (const mutate of [
    f => f.fat.writeUInt32LE(2, 8),
    f => f.miniFAT.writeUInt32LE(0, 0),
    f => f.directory.writeUInt32LE(1, 128 + 72),
    f => f.directory.writeUInt32LE(NONE, 128 + 120),
    f => f.bytes.writeUInt32LE(NONE, 72),
    f => f.bytes.writeUInt16LE(42, 30),
    f => f.doc.writeUInt32LE(NONE, 418),
    f => f.doc.writeUInt32LE(NONE, 76),
    f => f.clx.writeUInt32LE(NONE, 6),
    f => f.clx.writeUInt32LE(NONE, 32),
    f => f.clx.writeUInt32LE(1, 18)
  ]) {
    const f = document()
    mutate(f)
    await assert.rejects(load(f.bytes), /旧版 Word/)
  }
})

test('DOC files exported as HTML are read inertly, without scripts, external objects, or style tags', async () => {
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>drop()</style></head>' +
    '<body><!--omit--><p>甲&amp;乙<br>法院&#12290;</p><script>drop()</script>' +
    '<object data="https://example.invalid"><p>omit</p></object><div>“第二段”</div></body></html>'
  assert.equal(await load(html), '甲&乙\n法院。\n“第二段”')
  assert.equal(await load(Buffer.concat([Buffer.from('<html><meta charset=gbk><p>'), Buffer.from('d6d0cec4','hex'), Buffer.from('</p></html>')])), '中文')
  await assert.rejects(load('<html><!--'), /旧版 Word/)
})

test('DOC files exported as RTF preserve Chinese, escaped braces and fields, with bounded fallback', async () => {
  const rtf = "{\\rtf1\\ansi\\ansicpg936{\\fonttbl{\\f0 Font;}}{\\*\\generator Foo;}\\'d6\\'d0\\'ce\\'c4\\par " +
    "{\\field{\\*\\fldinst HYPERLINK hidden}{\\fldrslt \\u20013?\\u25991?}}\\tab \\{ok\\}{\\pict\\bin3 {}x}}"
  assert.equal(await load(rtf), '中文\n中文\t{ok}')
  await assert.rejects(load('{\\rtf1\\bin100 x}'), /旧版 Word/)
  await assert.rejects(load('{\\rtf1 unclosed'), /旧版 Word/)
})
