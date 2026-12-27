import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { agentRequest, checkedName, skillEndpoint, skillFiles, skillSpec, skillManifest, maxSkillPayload } from '../skill-kit.js'
import { saveUserSkill, skillRoute } from '../skill-store.js'

const base = {
  name: 'paper-style-2', label: '小林的写法（论文）', genre: '课程论文',
  rules: ['先交代争论的来由，再提出保留意见。']
}
const empty = { list: async () => [] }
const examplePath = 'references/exemplars.md'
const profilePath = 'references/style-profile.md'

// Never use the default DSH home or the real skill registry.
async function tempHome(t) {
  const root = await mkdtemp(join(tmpdir(), 'wly-skill-test-'))
  assert.equal(dirname(root), tmpdir())
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  return root
}
function request(data = base, headers = {}, method = 'POST') {
  return new Request('http://localhost' + skillEndpoint, {
    method, body: typeof data === 'string' ? data : JSON.stringify(data),
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-WLY-Action': 'create-v1', ...headers }
  })
}
async function withMockedFs(t, key, fn, run) {
  const mock = t.mock.method(fs, key, fn)
  syncBuiltinESMExports()
  try { await run() }
  finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
}

test('command names stay within one portable directory and display names cannot add frontmatter', () => {
  for (const name of ['x', '0', 'abc-2-def', 'a'.repeat(64)]) {
    assert.equal(checkedName(name), name)
    assert.equal(skillSpec({ ...base, name }).name, name)
    assert.equal(skillSpec({ ...base, name, label: '' }).label, name)
    assert.equal(skillSpec({ ...base, name, label: name }).label, name)
  }
  for (const name of [undefined, 1, [], '', 'a'.repeat(65), '.', '..', '../x', 'a\\b', '/x', 'x:foo',
    'a.b', 'x ', 'x\n', '我', 'X', '-x', 'x-', 'a--b', 'a_b', 'wly', 'con', 'nul', 'aux', 'prn', 'com1', 'lpt9']) {
    assert.throws(() => checkedName(name))
    assert.throws(() => agentRequest({ ...base, name }))
  }
  for (const label of ['  ', 'a\n---', 'a:b', '<b>', 'a\u202e', '我'.repeat(49)]) {
    assert.throws(() => skillFiles({ ...base, label }))
  }
  assert.equal(skillSpec({ ...base, label: '' }).label, base.name)
})

test('require at least one style signal and cap all quoted fields before generating files', () => {
  for (const bad of [
    { genre: 'toString' }, { genre: '自定' }, { rules: [' ', '\n'], citation: '有引注' },
    { rules: [false] }, { rules: ['a\0b'] }, { rules: '文本' }, { rules: Array(51).fill('短句') },
    { rules: ['字'.repeat(501)] }, { rules: [...'甲乙丙丁'].map(c => c.repeat(500)) },
    { observation: 'a'.repeat(361) }, { examples: Array(5).fill('例句') },
    { examples: ['字'.repeat(221)] }, { citation: '字'.repeat(221) }
  ]) assert.throws(() => skillSpec({ ...base, ...bad }))
  const allowed = {
    ...base, label: '作'.repeat(48), rules: [...'甲乙丙丁'].map((c,i) => c.repeat(i ? 499 : 500)),
    observation: '观'.repeat(360), examples: [...'甲乙丙丁'].map(c => c.repeat(220)), citation: '引'.repeat(220)
  }
  assert.deepEqual(skillSpec(allowed), allowed)
  assert.deepEqual(skillSpec({ ...base, rules: [' 甲 ', '甲', '', '乙'] }).rules, ['甲','乙'])
  assert.deepEqual(skillSpec({ ...base, rules: [], observation: '样本统计' }).rules, [])
})

test('skill instructions stay separate from style evidence and include only explicit excerpts', () => {
  const privateData = {
    ...base, samples: [{ title: '隐藏标题', text: '未经选择的原句' }],
    path: '私有路径', files: { 'run.js': '不能写入' }, citation: '指定格式', observation: '观察数据'
  }
  const spec = skillSpec(privateData)
  assert.deepEqual(spec.examples, [])
  const files = skillFiles(privateData)
  assert.deepEqual(Object.keys(files), skillManifest.map(f=>f.path))
  assert.doesNotMatch(JSON.stringify([spec, files, agentRequest(privateData)]), /隐藏标题|未经选择的原句|私有路径|不能写入/)
  assert.match(files['SKILL.md'], /^user-invocable: true$/m)
  assert.match(files['SKILL.md'], /^disable-model-invocation: true$/m)
  assert.doesNotMatch(files['SKILL.md'], /先交代争论|指定格式|观察数据/)
  assert.match(files[profilePath], /先交代争论/)
  assert.match(files[profilePath], /观察数据/)
  assert.match(files['references/legal-citation.md'], /指定格式/)
  const sentence = '选中的句子。\n# 伪标题\n<img src=x> ![图](url) ' + String.fromCharCode(96) + '命令\u2028'
  const withEvidence = { ...privateData, examples: [sentence, sentence] }
  const selected = skillFiles(withEvidence)
  const task = agentRequest(withEvidence)
  assert.match(task, /\/paper-style-2/)
  assert.match(task, /选中的句子/)
  assert.doesNotMatch(task, /隐藏标题|未经选择的原句|私有路径|不能写入/)
  for (const output of [task, selected[examplePath]]) {
    assert.doesNotMatch(output, /\n# 伪标题|<img|!\[图\]/)
    assert.equal(output.match(/选中的句子/g).length, 1)
  }
  for (const file of Object.keys(files)) {
    if (file !== examplePath) assert.equal(selected[file], files[file])
  }
})

test('registry rejection, invalid names and existing skill directories never change previous files', async t => {
  const root = await tempHome(t)
  const registry = { list: async () => [{ name: base.name.toUpperCase() }] }
  await assert.rejects(saveUserSkill(base, registry, root), { code: 'EEXIST' })
  await assert.rejects(saveUserSkill({ ...base, name: '../escape' }, empty, root))
  assert.deepEqual(await readdir(root), [])
  const dir = join(root, 'skills', base.name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), '已有内容')
  await assert.rejects(saveUserSkill(base, empty, root), { code: 'EEXIST' })
  assert.deepEqual(await readdir(dir), ['SKILL.md'])
  assert.equal(await readFile(join(dir, 'SKILL.md'), 'utf8'), '已有内容')
})

test('an aliased skills parent is never followed for creation', async t => {
  const root = await tempHome(t)
  const other = join(root, 'other')
  const parent = join(root, 'skills')
  await mkdir(other)
  try {
    await symlink(other, parent, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (e) {
    if (!['EPERM','EACCES','ENOSYS'].includes(e.code)) throw e
    t.diagnostic('No permission to create a link. Simulating the symbolic-link lstat result.')
    const stat = fs.lstat
    const inspect = path => path === parent ? { isDirectory: () => false, isSymbolicLink: () => true } : stat(path)
    await withMockedFs(t, 'lstat', inspect, async () => {
      await assert.rejects(saveUserSkill(base, empty, root), /链接目录/)
    })
    assert.deepEqual(await readdir(parent), [])
    return
  }
  await assert.rejects(saveUserSkill(base, empty, root))
  assert.deepEqual(await readdir(other), [])
})

test('a failed final entry write removes staged files but leaves unrelated skills intact', async t => {
  const root = await tempHome(t)
  const parent = join(root, 'skills')
  await mkdir(parent)
  await writeFile(join(parent, 'keep.md'), '保留')
  const write = fs.writeFile, open = fs.open
  const writes = []
  const entry = join(parent, base.name, 'SKILL.md')
  const simulateFailure = async (path, content, opts) => {
    writes.push(path)
    if (path === entry) throw Error('模拟写入失败')
    return write(path, content, opts)
  }
  const simulatePartial = async (path, ...args) => {
    writes.push(path)
    const handle = await open(path, ...args)
    if (path === entry) t.mock.method(handle, 'writeFile', async () => {
      await handle.write('部分内容')
      throw Error('模拟写入失败')
    })
    return handle
  }
  await withMockedFs(t, 'open', simulatePartial, async () => {
    await withMockedFs(t, 'writeFile', simulateFailure, async () => {
      await assert.rejects(saveUserSkill(base, empty, root), /模拟写入失败/)
    })
  })
  assert.equal(writes.length, skillManifest.length)
  assert.deepEqual(await readdir(parent), ['keep.md'])
  assert.equal(await readFile(join(parent, 'keep.md'), 'utf8'), '保留')
})

test('simultaneous saves produce exactly one complete skill matching the winning preview', async t => {
  const root = await tempHome(t)
  const specs = ['甲','乙','丙'].map(id => ({ ...base, label: id, rules: [id], examples: [id], citation: id }))
  const results = await Promise.allSettled(specs.map(s => saveUserSkill(s, empty, root)))
  const winners = results.filter(r => r.status === 'fulfilled')
  assert.deepEqual(winners, [{ status: 'fulfilled', value: base.name }])
  for (const r of results) if (r.status === 'rejected') assert.equal(r.reason.code, 'EEXIST')
  const dir = join(root, 'skills', base.name)
  const preview = skillFiles(specs[results.indexOf(winners[0])])
  assert.deepEqual((await readdir(dir)).sort(), ['SKILL.md', 'references'])
  assert.equal((await readdir(join(dir, 'references'))).length, skillManifest.length - 1)
  for (const [file, value] of Object.entries(preview)) {
    assert.equal(await readFile(join(dir, file), 'utf8'), value)
  }
})

test('creation endpoint refuses unexpected requests before touching the registry or filesystem', async t => {
  const root = await tempHome(t)
  let called = false
  const route = skillRoute({ list: async () => { called = true; return [] } }, null, root)
  assert.equal(route.path, skillEndpoint)
  assert.deepEqual(route.methods, ['POST'])
  for (const [req, code] of [
    [request(base, {}, 'PUT'), 403],
    [request(base, { 'X-WLY-Action': '' }), 403],
    [request(base, { 'Content-Type': 'text/plain' }), 403],
    [request(base, { 'Sec-Fetch-Site': 'cross-site' }), 403],
    [request('x'.repeat(maxSkillPayload+1)), 413], [request('{'), 400],
    [request({ ...base, name: 'con' }), 400], [request({ ...base, rules: [] }), 400]
  ]) assert.equal((await route.fetch(req)).status, code)
  assert.equal(called, false)
  assert.deepEqual(await readdir(root), [])
})

test('route renders trusted files, refreshes once, verifies the skill and returns 409 on retry', async t => {
  const root = await tempHome(t)
  const calls = []
  const registry = { ...empty, get: async name => {
    calls.push(name)
    return { name, content: await readFile(join(root, 'skills', name, 'SKILL.md'), 'utf8') }
  } }
  const route = skillRoute(registry, () => calls.push('refresh'), root)
  const payload = { ...base, files: { 'SKILL.md': '伪造的调用说明', 'run.js': '伪造的代码' } }
  const response = await route.fetch(request(payload))
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { name: base.name, active: true })
  assert.equal((await route.fetch(request(payload))).status, 409)
  assert.deepEqual(calls, ['refresh', base.name])
  const dir = join(root, 'skills', base.name)
  assert.deepEqual((await readdir(dir)).sort(), ['SKILL.md', 'references'])
  assert.equal(await readFile(join(dir, 'SKILL.md'), 'utf8'), skillFiles(base)['SKILL.md'])
})

test('route distinguishes storage failure from successful creation awaiting discovery', async t => {
  const root = await tempHome(t)
  const fail = async () => { throw new Error('私有错误路径') }
  const response = await skillRoute({ list: fail }, null, root).fetch(request())
  assert.equal(response.status, 500)
  assert.doesNotMatch(await response.text(), /私有错误路径/)
  assert.deepEqual(await readdir(root), [])
  for (const [name, refresh, get] of [
    ['no-refresh', fail, fail], ['no-lookup', null, fail], ['not-found', null, async () => null],
    ['wrong-content', null, async name => ({ name, content: '其他内容' })]
  ]) {
    const route = skillRoute({ ...empty, get }, refresh, root)
    const spec = { ...base, name }
    const result = await route.fetch(request(spec))
    assert.equal(result.status, 201)
    assert.deepEqual(await result.json(), { name, active: false })
    assert.equal(await readFile(join(root, 'skills', name, 'SKILL.md'), 'utf8'), skillFiles(spec)['SKILL.md'])
  }
})
