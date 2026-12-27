import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validate, parse, commit, key, blank, relevant } from '../profile.js'

const sample={id:'s',title:'正例',text:'仅在一定条件下。',origin:'本人亲笔',genre:'课程论文'}
const profile={schema:'wly/1',samples:[sample,{...sample,id:'b',genre:'读书笔记'}],rules:[
  {genre:'通用',id:'r1',text:'偏好一',enabled:true},
  {genre:'课程论文',id:'r2',text:'偏好二',enabled:true},
  {genre:'读书笔记',id:'r3',text:'偏好三',enabled:true},
  {genre:'课程论文',id:'r4',text:'偏好四',enabled:false}
]}
test('文体之间不自动带入样本或本地偏好',()=>{
  assert.deepEqual(relevant(profile,'课程论文',[]),{samples:[],rules:['偏好一','偏好二']})
  assert.deepEqual(relevant(profile,'课程论文',['s','b'],false),{samples:[sample],rules:[]})
  assert.deepEqual(relevant(profile,'案例分析',['b']),{samples:[],rules:['偏好一']})
})
test('档案备份可恢复，未知属性被丢弃',()=>{
  assert.deepEqual(parse(JSON.stringify({...profile,draft:'未保存草稿'})),profile)
  assert.deepEqual(parse(null),blank())
  assert.throws(()=>parse('null'))
  assert.throws(()=>parse('123'))
  assert.throws(()=>parse('档案'))
})
test('拒绝冲突 id、无效来源、超限样本和类型错误',()=>{
  for(const attrs of [{id:'r2'},{id:null},{origin:'unknown'},{text:'x'.repeat(100001)},{genre:'其他'}]){
    assert.throws(()=>validate({...profile,samples:[{...sample,...attrs}]}))
  }
  assert.throws(()=>validate({...profile,rules:[{...profile.rules[0],enabled:'false'}]}))
})
test('跨窗口保存冲突时保留最新档案，全部删除清除存储键',()=>{
  const store=new Map()
  const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
  const first=commit(storage,null,profile)
  assert.ok(store.has(key))
  assert.throws(()=>commit(storage,null,blank()),/其他窗口/)
  assert.deepEqual(parse(store.get(key)),profile)
  commit(storage,first.raw,blank())
  assert.equal(store.has(key),false)
})
