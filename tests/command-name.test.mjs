import test from 'node:test'
import assert from 'node:assert/strict'
import {suggestCommand} from '../command-name.js'
import {checkedName,skillSpec} from '../skill-kit.js'
import groups from '../vendor/pinyin/table.js'

test('ordinary titles use toneless pinyin while the personal writing template uses write-like',()=>{
  for(const [label,slug] of [
    ['小林的论文写法','xiao-lin-de-lun-wen-xie-fa'],
    ['像小林一样写作','write-like-xiao-lin'],
    ['像 小林 一样 写作','write-like-xiao-lin'],
    ['像曾明一样写作','write-like-zeng-ming'],
    ['像单同学一样写作','write-like-shan-tong-xue'],
    ['像 Alex 一樣寫作','write-like-alex'],
    ['民法案例 2026','min-fa-an-li-2026'],
    ['讀書筆記','du-shu-bi-ji'],
    ['吕女士的法律笔记','lv-nv-shi-de-fa-lv-bi-ji']
  ]){
    assert.equal(suggestCommand(label),slug)
    assert.equal(skillSpec({label,name:slug,genre:'读书笔记',rules:['保留个人疑问。']}).name,slug)
  }
})

test('common legal terms and place names use contextual readings',()=>{
  for(const [label,slug] of [
    ['重庆银行行为分析','chong-qing-yin-hang-xing-wei-fen-xi'],
    ['知识产权与著作权','zhi-shi-chan-quan-yu-zhu-zuo-quan'],
    ['返还与给付','fan-huan-yu-ji-fu'],
    ['地方法院重审','di-fang-fa-yuan-chong-shen'],
    ['重罪与重复处罚','zhong-zui-yu-chong-fu-chu-fa'],
    ['民法典合同编','min-fa-dian-he-tong-bian'],
    ['长篇行政法论文','chang-pian-xing-zheng-fa-lun-wen']
  ])assert.equal(suggestCommand(label),slug)
})

test('normalizes full-width forms and separators and retains alphanumeric groups',()=>{
  for(const [label,slug] of [
    ['  ＬＡＷ　２０２６（案例）  ','law-2026-an-li'],
    ['  --Civil_Law..读书·笔记  V2--- ','civil-law-du-shu-bi-ji-v2'],
    ['LAW123中文A9','law123-zhong-wen-a9'],
    ['Lǚ（诉讼）','lv-su-song'],
    ['///α 法条---','u3b1-fa-tiao']
  ])assert.equal(suggestCommand(label),slug)
})

test('nothing is suggested for blank labels or punctuation, reserved names stay safe',()=>{
  for(const input of [null,undefined,1,'','　 ','「」','···','--.-','🚀','像。。一样写作']){
    assert.equal(suggestCommand(input),'')
  }
  for(const item of ['WLY','Con','ＡＵＸ','nuL','prn','COM9','lpt0']){
    const slug=suggestCommand(item)
    assert.equal(checkedName(slug),slug)
    assert.equal(slug,'style-'+item.normalize('NFKC').toLowerCase())
  }
})

test('long suggestions avoid trailing dashes and distinguish different endings',()=>{
  const prefix='物权法课程论文案例分析'.repeat(3)
  for(const label of [prefix,'长'.repeat(48),'x'.repeat(100),'像'+prefix+'一样写作']){
    const slug=suggestCommand(label)
    assert.equal(checkedName(slug),slug)
    assert.equal(suggestCommand(slug),slug)
    assert.ok(slug.length<=64)
  }
  assert.notEqual(suggestCommand(prefix+'甲'),suggestCommand(prefix+'乙'))
  assert.equal(suggestCommand('a'.repeat(64)), 'a'.repeat(64))
})

test('the static table has no duplicate characters, supports rare Han and keeps unlisted readings legal',()=>{
  const all=new Set()
  for(const [syllable,chars] of Object.entries(groups)){
    assert.match(syllable,/^[a-z]+$/)
    for(const ch of chars){
      assert.ok(!all.has(ch))
      all.add(ch)
    }
  }
  assert.equal(all.size,43997)
  assert.equal(suggestCommand('𰻞'), 'biang')
  assert.equal(suggestCommand('𠮷'), 'u20bb7')
  assert.equal(suggestCommand('〇'), 'ling')
})
