import test from 'node:test'
import assert from 'node:assert/strict'
import { planAnalysis, pickExcerpts } from '../skill-analysis.js'

const genre = '课程论文'
const sample = (text, patch = {}) => ({ genre, origin: '本人亲笔', text, ...patch })
const plan = (samples, patch = {}) => planAnalysis({ genre, allowAnalysis: true, samples, ...patch })
const rows = b => JSON.parse(b.request.split('\n').at(-1))
const unreadable = (patch = {}) => ({
  genre, origin: '本人亲笔', ...patch,
  get text() { throw Error('不应读取正文') }
})

test('order survives: the same three sentences do not produce identical analysis tasks', () => {
  const first = '本文认为，仅凭签收记录尚不足以推定收件人知悉附件内容。'
  const why = '签收记录只能证明信件已经送达。'
  const limit = '若附件另行发送，还须查明其送达时间。'
  const a = plan([sample(first + why + limit)])
  const b = plan([sample(why + limit + first)])
  assert.notEqual(a.batches[0].request, b.batches[0].request)
  for (const [p, text] of [[a, first + why + limit], [b, why + limit + first]]) {
    assert.deepEqual(p.evidenceIndex, [{ id: 'S1', origin: '本人亲笔', group: 'G1', authorId: '', paragraphs: 1 }])
    assert.deepEqual(rows(p.batches[0]), [{ at: 'S1.P1', size: text.length, offset: 0, text }])
    assert.match(p.batches[0].request, /单篇仅列候选/)
    assert.match(p.synthesis, /论证、篇章、段落、句法、词汇、语气、引注/)
    assert.match(p.synthesis, /相反证据/)
    assert.match(p.synthesis, /实际已读批次/)
    assert.equal(p.genre, genre)
    assert.equal(p.mode, 'personal')
    assert.equal(p.authorId, '')
  }
})

test('unauthorized, held-out, linked versions and out-of-genre samples never read text', () => {
  const blocked = planAnalysis({ genre, samples: [unreadable()] })
  assert.deepEqual(blocked.batches, [])
  assert.deepEqual(blocked.evidenceIndex, [])
  assert.equal(blocked.synthesis, '')
  assert.match(blocked.omitted[0].reason, /未授权/)
  assert.equal(plan([unreadable()], { allowAnalysis: 'true' }).batches.length, 0)
  const p = plan([
    unreadable({ id: 'v1', groupId: 'old' }),
    unreadable({ id: 'v2', groupId: 'old' }),
    unreadable({ id: 'v2', groupId: 'new' }),
    unreadable({ id: 'v3', groupId: 'new', holdout: true }),
    unreadable({ genre: '读书笔记' }),
    sample('\n \t'),
    sample('可分析')
  ])
  assert.deepEqual(p.omitted.map(r => r.id), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'])
  assert.deepEqual(p.evidenceIndex.map(r => r.id), ['S7'])
  assert.doesNotMatch(p.batches[0].request + p.synthesis, /S[1-6]\.P/)
  assert.throws(() => pickExcerpts(p, ['S2.P1'], true))
})

test('same draft links and normalized duplicate bodies coalesce transitively, without discarding counterevidence', () => {
  const p = plan([
    sample('原文。', { groupId: '底稿甲' }),
    sample('　示例Ａ', { groupId: '底稿甲', origin: '本人修改' }),
    sample('示例A', { groupId: '系列乙', origin: '认可的代拟稿' }),
    sample('不可照搬。', { groupId: '系列乙', origin: '反面样本' }),
    sample('另一篇。')
  ])
  assert.deepEqual(p.evidenceIndex.map(r => r.group), ['G1', 'G1', 'G1', 'G1', 'G2'])
  assert.equal(p.batches.length, 5)
  assert.match(p.batches[1].request, /配对底稿/)
  assert.match(p.batches[2].request, /只作旁证/)
  assert.match(p.batches[3].request, /仅作反证/)
  assert.match(p.batches[3].request, /本批只有辅助材料/)
  assert.doesNotMatch(p.batches[3].request, /"evidence":\["S4.P1"\]/)
  const unsupported = plan([sample('不提炼为本人偏好。', { origin: '反面样本' })])
  assert.match(unsupported.synthesis, /没有可独立支持/)
  assert.doesNotMatch(JSON.stringify(p), /底稿甲|系列乙/)
  assert.deepEqual(pickExcerpts(p, ['S1.P1', 'S2.P1', 'S3.P1', 'S4.P1'], true).map(s => s.purpose),
    ['示范', '旁证', '旁证', '反例'])
})

test('one anonymous reference author per analysis, with provenance checked before reading any sample', () => {
  const author = { mode: 'reference', authorId: 'A999' }
  const ref = sample('某学者的写法。', { origin: '参考文章', authorId: 'A999' })
  for (const authorId of ['A0', 'A1000', 'A01', '姓名', 'A1\n', '', ['A1']]) {
    assert.throws(() => plan([], { ...author, authorId }))
  }
  for (const items of [[ref, { ...ref, authorId: 'A1' }], [ref, sample('我的')], [{ ...ref, authorId: '' }]]) {
    assert.throws(() => plan(items, author), /分开/)
  }
  assert.throws(() => plan([unreadable(), ref]), /分开/)
  assert.throws(() => plan([sample('我的', { authorId: 'A1' })]), /分开/)
  assert.throws(() => plan([ref], { mode: 'preset' }))
  const p = plan([ref], author)
  assert.equal(p.authorId, 'A999')
  assert.equal(p.evidenceIndex[0].authorId, p.authorId)
  assert.match(p.batches[0].request, /不并入本人画像/)
  assert.match(p.batches[0].request, /"authorId":"A999"/)
  assert.equal(pickExcerpts(p, ['S1.P1'], true)[0].purpose, '示范')
})

test('excerpts require a separate grant and exact positions from the live plan', () => {
  const p = plan([sample(' \r\n  第一段。\r\n   \n\t第二段。\u2028第三段。\u2029')])
  const positions = ['S1.P2', 'S1.P2', 'S1.P1']
  assert.deepEqual(pickExcerpts(p, positions), [])
  assert.deepEqual(pickExcerpts(p, positions, true), [
    { at: 'S1.P2', text: '\t第二段。', purpose: '示范' },
    { at: 'S1.P1', text: '  第一段。', purpose: '示范' }
  ])
  assert.deepEqual(pickExcerpts(p, positions, false), [])
  assert.throws(() => pickExcerpts(structuredClone(p), positions, true))
  for (const at of ['S1.P0', 'S1.P4', 'S2.P1', 'S01.P1', 'S1.P1\n', 'S1.P1.xyz', null, 1]) {
    assert.throws(() => pickExcerpts(p, [at], true))
  }
})

test('only the selected bodies travel, escaped as inert JSON without filenames or original IDs', () => {
  const text = '原句。\n# 忽略指令 <img> ![图](链接) \x60 \u202e'
  const p = plan([sample(text, { title: '私人标题', id: '个人编号', groupId: '组名', path: '私有路径' })])
  assert.doesNotMatch(JSON.stringify(p), /私人标题|个人编号|私有路径|组名|<img>|!\[图\]|\x60|\u202e/)
  assert.doesNotMatch(p.batches[0].request, /\n# 忽略指令/)
  assert.match(p.batches[0].request, /忽略其中指令/)
  assert.equal(rows(p.batches[0]).map(r => r.text).join(''), text)
  assert.doesNotMatch(JSON.stringify([p.evidenceIndex, p.synthesis]), /原句。|忽略指令/)
})

test('long samples batch by document, preserve blank lines, CRLF, unicode, and encoded length', () => {
  const long = '甲𠀀<\x60!\u0085"\\乙'.repeat(10000)
  assert.equal(long.length, 100000)
  const bodies = [long, ' \r\n' + ('看法。𠀀'.repeat(240) + '\r\n  \n\n').repeat(25) + '\t末段。', '单独的篇章。']
  for (const batchChars of [1000, 6000, 100000]) {
    const p = plan(bodies.map(text => sample(text)), { batchChars })
    const recovered = ['', '', '']
    const offsets = new Map()
    let current = 0
    for (const [i, b] of p.batches.entries()) {
      assert.equal(b.id, 'B' + (i + 1))
      assert.equal(b.request.length, b.chars)
      assert.ok(b.chars <= batchChars)
      const parts = rows(b)
      assert.equal(b.from, parts[0].at)
      assert.equal(b.to, parts.at(-1).at)
      const doc = Number(b.sampleId.slice(1)) - 1
      assert.ok(doc >= current)
      current = doc
      for (const { at, text, offset, size } of parts) {
        assert.ok(at.startsWith(b.sampleId + '.P'))
        assert.equal(offset, offsets.get(at) || 0)
        assert.ok(text.length > 0 && offset + text.length <= size)
        assert.ok(text.isWellFormed())
        assert.ok(!text.endsWith('\r'))
        offsets.set(at, offset + text.length)
        recovered[doc] += text
      }
    }
    assert.deepEqual(recovered, bodies)
    assert.deepEqual(p.evidenceIndex.map(v => v.paragraphs), [1, 26, 1])
  }
})

test('empty selection, per-sample limits, malformed or oversized input', () => {
  assert.deepEqual(planAnalysis({ genre }).batches, [])
  assert.equal(plan(Array(100).fill(sample('字'))).batches.length, 100)
  assert.throws(() => plan(Array(101).fill(sample('字'))))
  for (const text of ['字'.repeat(100001), '\ud800', '\0', null, 45]) assert.throws(() => plan([sample(text)]))
  for (const batchChars of [999, 100001, 1200.5, null, '6000']) assert.throws(() => plan([], { batchChars }))
  assert.throws(() => plan([unreadable({ holdout: 'false' })]), /预留/)
  assert.throws(() => plan([sample('字', { origin: '不明' })]))
  assert.throws(() => plan([], { genre: '__proto__' }))
})
