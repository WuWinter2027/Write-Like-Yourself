import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeStyle, reviewDraft } from '../core.js'

test('空样本不产生无效均值或推断', () => {
  const result = analyzeStyle()
  for (const key of ['chars','sentences','paragraphs','avgSentence','medianSentence','avgParagraph']) {
    assert.equal(result[key], 0)
  }
  assert.ok(result.markers.every(m => m.count === 0 && !m.example))
  assert.deepEqual(reviewDraft(), [])
})

test('排除标题、引用块、引语、代码和文末参考文献，保留作者自己的文字', () => {
  const result = analyzeStyle([
    '## 论题', '> 例如，笔者认为。', '“因此，笔者认为。”',
    '~~~', '但是，若甲成立。', '~~~', '甲乙。丙丁戊己！',
    '## 参考文献', '然而，这不足以证明。'
  ].join('\r\n'))
  const { chars, sentences, paragraphs, avgSentence, medianSentence, avgParagraph } = result
  assert.deepEqual([chars, sentences, paragraphs, avgSentence, medianSentence, avgParagraph], [6,2,1,3,3,6])
  assert.ok(result.markers.every(m => m.count === 0))
})

test('每句每类计一次，保留短证据，识别假阳性词和引号外的作者判断', () => {
  const result = analyzeStyle('假设甲已履行，如果乙拒收，如何处理？然而，笔者认为“反之，丙应当赔偿”未必妥当。\n反之，乙已收取。若干但书可供参考。')
  const markers = Object.fromEntries(result.markers.map(m => [m.label, m]))
  for (const label of ['条件推演','让步与转折','作者评价','举例与反例','限定与保留']) {
    assert.equal(markers[label].count, 1)
    assert.ok(markers[label].example.length > 0)
  }
  assert.equal(markers['归纳与收束'].count, 0)
  assert.ok(!markers['作者评价'].example.includes('丙应当赔偿'))
  assert.equal(result.paragraphs, 2)
  assert.equal(result.sentences, 4)
})

for (const [kind, before, after] of [
  ['范围或例外', '不能单独作为根据', '不能作为根据'],
  ['范围或例外', '若无特别约定，甲应履行。', '甲应履行。'],
  ['范围或例外', '原则上不应当支持。', '不应当支持。'],
  ['范围或例外', '甲享有该权利，但乙另有约定的除外。', '甲享有该权利。'],
  ['判断强度', '尚不足以证明', '不能证明'],
  ['判断强度', '甲可能构成违约。', '甲构成违约。'],
  ['规范用语', '甲不得解除合同。', '甲可以解除合同。'],
  ['否定或肯定', '该主张不成立。', '该主张成立。'],
  ['观点归属', '有学者认为，甲无权起诉。', '学界普遍认为，甲无权起诉。'],
  ['观点归属', '对此，甲认为乙无权起诉。', '对此，乙认为乙无权起诉。'],
  ['待核标记减少', '材料未给出来源【待核】。', '材料未给出来源。'],
  ['数字或法条', '材料第87条规定三个月。', '材料第88条规定六个月。'],
  ['数字对应关系', '甲收款20元。乙收款30元。', '甲收款30元。乙收款20元。'],
  ['引语变化', '甲说“并未收到”。', '甲说“已经收到”。'],
  ['引语变化', '> 乙尚未收到。', '> 乙已收到。']
]) {
  test(kind + ' ' + before, () => {
    const findings = reviewDraft(before, after)
    const match = findings.find(f => f.kind === kind && f.level === 'warn')
    assert.ok(match, JSON.stringify(findings))
    assert.ok(match.before && match.detail)
    assert.equal(typeof match.after, 'string')
  })
}

test('单纯换序、空格或标点调整不会触发立场警示', () => {
  const a = '甲认为，第13条不适用。乙说“仍需核实”。甲认为，第13条不适用。'
  const b = '乙说「仍需核实」！\n甲认为，第 13 条不适用。甲认为，第13条不适用。'
  assert.deepEqual(reviewDraft(a, b), [])
  assert.deepEqual(reviewDraft('甲已履行。', '甲已经履行。'), [])
})

test('以学说和检验项共同匹配，忽略引语、假设和不同对象', () => {
  const a = '报应刑论检验一未通过，检验二通过。'
  const b = '报应刑论与积极特殊预防论在检验二上部分通过、检验一均未通过。'
  const flags = reviewDraft('', a + b)
  assert.equal(flags.length, 1)
  assert.equal(flags[0].kind, '稿内判定差异')
  assert.match(flags[0].detail, /报应刑论 · 检验二/)
  assert.deepEqual(reviewDraft('', a + '其他学说检验二未通过。若报应刑论检验二未通过。“报应刑论检验二未通过。”'), [])
})

test('未能配对、超长或过多差异均显式提示', () => {
  assert.ok(reviewDraft('甲乙。丙丁。戊己。', '甲乙。').some(f => f.kind === '未对齐的句子'))
  const long = '“'.repeat(100001)
  assert.equal(analyzeStyle(long).truncated, true)
  assert.equal(reviewDraft('', long)[0].kind, '长度限制')
  assert.equal(reviewDraft('甲。'.repeat(1601), '甲。'.repeat(1601))[0].kind, '句数限制')
  const many = Array.from({length:50}, (_, i) => String.fromCharCode(0x4e00+i)+'有权领取。').join('')
  const flags = reviewDraft(many, many.replaceAll('有权', '无权'))
  assert.equal(flags.length, 33)
  assert.equal(flags.at(-1).kind, '提示已截断')
})
