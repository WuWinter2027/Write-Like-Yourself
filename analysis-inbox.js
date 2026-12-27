import {candidatesFrom} from './skill-kit.js'

// Recognise a single reply copied from chat. Never infer an identity from the
// active screen, relabel an old response or concatenate results from two tasks.
export function readReply(input){
  const text=input.trim()
  if(!text)throw Error('请先粘贴 DSH 返回的完整结果。')
  if(text.length>1000000)throw Error('这段回复太长。请只复制当前批次的结果，不要粘贴整段对话。')
  let value
  try{value=JSON.parse(text)}catch{
    const fenced=text.match(/^[^{}\[\]\x60]*\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}[^{}\[\]\x60]*$/iu)
    const plain=text.match(/^[^\x60{}\[\]]*(\{[\s\S]*\}|\[[\s\S]*\])[^\x60{}\[\]]*$/u)
    const body=fenced?.[1]??plain?.[1]
    if(!body||body.includes('\x60\x60\x60'))throw Error('未找到一份完整的 JSON 结果。请只复制一批回复，包含最外层的花括号。')
    try{value=JSON.parse(body)}catch{
      throw Error('JSON 格式不完整或有多份结果。请重新复制整份回复，或请 DSH 按原任务格式重新输出。')
    }
  }
  if(Array.isArray(value))throw Error('这是旧版候选数组，无法核对任务和批次。请用当前分析任务重新取得完整回复，不要手动补编号。')
  if(!value||typeof value!=='object'||!['analysisId','batchId','authorId','candidates'].every(k=>Object.hasOwn(value,k))){
    throw Error('回复缺少任务信息或候选列表。请复制含任务编号、批次、作者和候选的完整结果，不要只复制其中一条。')
  }
  return value
}

export const targetId=(draft,plan)=>plan.batches[draft.batch]?.id??plan.synthesisId
export const shortId=plan=>plan.analysisId?.slice(-8)||'未生成'
export const batchName=id=>id==='summary'?'汇总':id

export function progress(draft,plan){
  const {sent,received,placed}=draft
  const ids=plan.batches.map(b=>b.id)
  const waiting=ids.filter(id=>!sent.includes(id)&&!received.includes(id))
  const state=id=>received.includes(id)?'已带回':sent.includes(id)?'已标发送':placed.includes(id)?'已放入草稿':'待处理'
  return {waiting,state,returned:ids.filter(id=>received.includes(id)).length,
    marked:ids.filter(id=>sent.includes(id)).length}
}

export function validateReply(draft,plan){
  if(!draft.allowAnalysis||!plan?.batches.length)throw Error('请先授权并核对本轮分析材料。')
  if(!plan.analysisId||!plan.synthesisId)throw Error('当前分析任务缺少身份校验。请更新配套组件后重新分析。')
  const batchId=targetId(draft,plan)
  const reply=readReply(draft.inbox)
  if(reply.analysisId!==plan.analysisId)throw Error('这份回复来自另一轮分析。请回原对话找到任务尾号 '+shortId(plan)+' 的回复。更换材料或重新分析后，旧回复已失效。')
  if(reply.authorId!==plan.authorId)throw Error('回复中的作者与当前作者不符。请回到'+(plan.authorId?'参考作者 '+plan.authorId:'本人组')+'的分析对话重新复制。')
  if(reply.batchId!==batchId){
    const actual=plan.batches.some(b=>b.id===reply.batchId)||reply.batchId===plan.synthesisId?batchName(reply.batchId):'未知批次'
    throw Error('当前需要 '+batchName(batchId)+'，粘贴的是'+actual+'。请切换到对应批次再导入，或重新复制当前批次的回复。')
  }
  const rows=candidatesFrom(reply,plan,{batchId})
  if(draft.received.includes(batchId))throw Error(batchName(batchId)+' 已带回，不会重复导入。请审阅已有规则或切换批次。')
  return rows
}
