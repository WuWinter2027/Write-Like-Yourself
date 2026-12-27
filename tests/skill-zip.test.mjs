import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import { skillFiles, skillManifest, skillPreview } from '../skill-kit.js'
import { skillZip } from '../skill-zip.js'

// Validate both directory and local records, independently using Node's CRC.
function unpack(bytes) {
  assert.ok(bytes instanceof Uint8Array)
  const zip = Buffer.from(bytes)
  const end = zip.length - 22
  assert.equal(zip.readUInt32LE(end), 0x06054b50)
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  assert.equal(at + zip.readUInt32LE(end + 12), end)
  const files = {}
  for (let n = 0; n < count; n++) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50)
    const local = zip.readUInt32LE(at + 42)
    assert.equal(zip.readUInt32LE(local), 0x04034b50)
    assert.deepEqual(zip.subarray(at + 6, at + 32), zip.subarray(local + 4, local + 30))
    assert.equal(zip.readUInt16LE(local + 6), 0x800)
    assert.equal(zip.readUInt16LE(local + 8), 0)
    const size = zip.readUInt32LE(local + 18)
    assert.equal(size, zip.readUInt32LE(local + 22))
    const len = zip.readUInt16LE(local + 26)
    const path = zip.toString('utf8', at + 46, at + 46 + len)
    assert.equal(path, zip.toString('utf8', local + 30, local + 30 + len))
    const start = local + 30 + len
    const data = zip.subarray(start, start + size)
    assert.equal(crc32(data), zip.readUInt32LE(local + 14))
    files[path] = data.toString('utf8')
    at += 46 + len
  }
  assert.equal(at, end)
  return files
}

test('offline skill ZIP includes the complete generated manifest with UTF-8 intact', () => {
  const name = 'case-note-2'
  const files = skillFiles({ name, genre: '案例分析', rules: ['保留原文中的反例。'], examples: ['示例“𠀀”。'] })
  const archive = skillZip(name, files)
  assert.deepEqual(skillZip(name, files), archive)
  assert.deepEqual(Object.keys(files), skillManifest.map(f=>f.path))
  assert.deepEqual(unpack(archive), Object.fromEntries(Object.entries(files).map(([key,v])=>[name+'/'+key,v])))
})

test('minimal skill ZIP accepts length boundaries and a null-prototype mapping', () => {
  const files = Object.assign(Object.create(null), { 'SKILL.md': '甲\r\n乙。', 'references/review.md': '' })
  for (const name of ['x', 'x'.repeat(64)]) {
    assert.deepEqual(unpack(skillZip(name,files)), {
      [name+'/SKILL.md']: '甲\r\n乙。', [name+'/references/review.md']: ''
    })
  }
})

test('compiled presets and authorized long excerpts have identical ZIP, preview and Agent contents',()=>{
  const common={name:'trial',genre:'课程论文'}
  for (const spec of [
    {...common,mode:'preset',presetId:'compare-first'},
    {...common,mode:'personal',keepExcerpts:true,
      evidenceIndex:[{id:'S1',origin:'反面样本',paragraphs:1,group:'G1'}],
      excerpts:[{at:'S1.P1',text:'示范𠀀与反例。'.repeat(5000),purpose:'反例'}]}
  ]) {
    const out=skillPreview(spec)
    const zip=unpack(skillZip(out.spec.name,out.files))
    const agent=JSON.parse(out.request.split('\n').at(-1))
    assert.deepEqual(agent,out.files)
    for(const {path,text} of out.entries) assert.equal(zip['trial/'+path],text)
  }
})

test('offline ZIP rejects unsafe slugs, unexpected paths, and non-text values', () => {
  const files = { 'SKILL.md': '# 合成样本' }
  for (const name of ['', 'x'.repeat(65), null, 5, '-edge','edge-', 'A', 'a--b','../x', 'a\\b', 'a/b','x:','con','wly']) {
    assert.throws(() => skillZip(name,files))
  }
  for (const bad of ['../SKILL.md','references/../review.md','/root','run.cmd','references\\review.md','SKILL.md:abc','__proto__',Symbol()]) {
    assert.throws(() => skillZip('safe',{...files,[bad]:'data'}))
  }
  for (const val of [0, null, false, {}, '\0', '\ud800', 'a'.repeat(1048577)]) {
    assert.throws(() => skillZip('safe',{'SKILL.md':val}))
  }
  for (const obj of [[], {}, null, Object.create(files), Object.defineProperty({},'SKILL.md',{get(){return 'do not execute'}})]) {
    assert.throws(() => skillZip('safe',obj))
  }
})
