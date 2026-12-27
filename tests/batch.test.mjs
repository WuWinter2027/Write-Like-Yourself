import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareBatch } from '../batch.js'
import { blank, validate } from '../profile.js'

const read = async file => file.body

test('sequential imports preserve input order, include failures in progress, and never retain rejected text', async () => {
  const files = [
    { name: '甲.doc', body: '若甲在场，仍需核实。' },
    { name: '乙.docx', body: '损坏的文件内容' },
    { name: '丙.txt', body: '' },
    { name: '丁.MD', body: '原稿前后保留空白。  \n' }
  ]
  const progress = []
  let active = 0, maxActive = 0
  const rows = await prepareBatch(files, [], {
    onProgress: (done, total) => progress.push([done, total]),
    async read(file) {
      maxActive = Math.max(maxActive, ++active)
      await Promise.resolve()
      --active
      if (file === files[1]) throw new Error('文档已加密')
      return file.body
    }
  })
  assert.equal(maxActive, 1)
  assert.deepEqual(progress, [[1, 4], [2, 4], [3, 4], [4, 4]])
  assert.deepEqual(rows.map(row => row.filename), files.map(f => f.name))
  assert.deepEqual(rows.map(row => row.status), ['ready', 'error', 'error', 'ready'])
  assert.deepEqual(rows.map(row => row.text), [files[0].body, '', '', files[3].body])
  assert.match(rows[1].detail, /已加密/)
  assert.match(rows[2].detail, /正文/)
  assert.equal(new Set(rows.map(row => row.id)).size, files.length)
})

test('deduplicates normalized whitespace across files and existing samples, without mutating the archive', async () => {
  const existing = Object.freeze([Object.freeze({text: '第一段\n第二段。'})])
  const files = [
    { name: '重名.doc', body: '  第一段\u3000 第二段。\n' },
    { name: '重名.doc', body: '仅有 A\t和 B。' },
    { name: '异名.docx', body: '仅有 A 和  B。\r\n' },
    { name: '重名.doc', body: '仅有 A 和 B？' }
  ]
  const rows = await prepareBatch(files, existing, {read})
  assert.deepEqual(rows.map(row => row.status), ['duplicate', 'ready', 'duplicate', 'ready'])
  assert.match(rows[0].detail, /已保存/)
  assert.match(rows[2].detail, /第 2 份/)
  assert.equal(rows[0].text, '')
  assert.equal(rows[2].text, '')
  assert.equal(rows[1].text, files[1].body)
  assert.deepEqual(existing, [{text: '第一段\n第二段。'}])
})

test('derives short labels without file paths, extensions, bidi controls or incomplete surrogate pairs', async () => {
  const names = ['C:\\目录\\甲.第一版.DOC', '/tmp/乙.教学.docx', '丙\u202e.md', '.doc', '丁'.repeat(99) + '🌐.txt']
  const files = names.map((name, index) => ({name, body: '段落 ' + index}))
  const rows = await prepareBatch(files, [], {read})
  assert.deepEqual(rows.map(r => r.title), ['甲.第一版', '乙.教学', '丙', '样本 4', '丁'.repeat(99)])
  assert.equal(rows[0].filename, '甲.第一版.DOC')
  assert.equal(rows[1].filename, '乙.教学.docx')
  const profile = validate({...blank(), samples: rows.map(row => ({...row, genre:'课程论文', origin:'本人亲笔'}))})
  assert.equal(profile.samples.length, names.length)
  assert.equal('filename' in profile.samples[0], false)
})

test('checks per-file and aggregate character caps without truncation and accepts later files that fit', async () => {
  const files = Array.from({length: 17}, (_, i) => ({name: '样本' + i + '.txt', body: String.fromCharCode(65 + i).repeat(100000)}))
  files.push({body: '超'.repeat(100001)}, {body: '溢'.repeat(50001)}, {body: '满'.repeat(50000)}, {body: '增'})
  const rows = await prepareBatch(files, [], {read})
  assert.equal(rows.filter(r => r.status === 'ready').length, 18)
  assert.equal(rows.reduce((sum, row) => sum + row.text.length, 0), 1_750_000)
  assert.match(rows[17].detail, /10 万/)
  assert.match(rows[18].detail, /175 万/)
  assert.equal(rows[19].status, 'ready')
  assert.match(rows[20].detail, /175 万/)
  assert.ok(rows.filter(r => r.status === 'error').every(r => r.text === ''))
})

test('never reads beyond the first 100 selections and reports each excess row', async () => {
  const files = Array.from({length: 102}, (_, i) => ({name: i + '.txt'}))
  let reads = 0
  const rows = await prepareBatch(files, [], {read: async () => String(++reads)})
  assert.equal(reads, 100)
  assert.equal(rows.length, 102)
  assert.ok(rows.slice(100).every(r => r.status === 'error' && r.text === '' && /100 份/.test(r.detail)))
  assert.deepEqual(await prepareBatch([]), [])
})

test('cancellation before or during a read aborts the batch without further reads or progress', async () => {
  const files = [{name:'甲.txt'}, {name:'乙.doc'}]
  const controller = new AbortController()
  let count = 0, progress = 0
  const options = {
    signal: controller.signal,
    onProgress: () => ++progress,
    read: async () => { ++count; controller.abort(); return '暂存文字' }
  }
  await assert.rejects(prepareBatch(files, [], options), {name:'AbortError'})
  await assert.rejects(prepareBatch(files, [], options), {name:'AbortError'})
  assert.equal(count, 1)
  assert.equal(progress, 0)
})

test('real text reader accepts a mixed selection and continues past unsupported files', async () => {
  const files = [
    new File(['x'], '不可读.pdf'),
    new File(['我认为，仍需举证。'], '笔记.txt'),
    new File(['# 另一份\n要点。'], '案例.md')
  ]
  const rows = await prepareBatch(files)
  assert.deepEqual(rows.map(r => r.status), ['error', 'ready', 'ready'])
  assert.equal(rows[2].text, '# 另一份\n要点。')
})
