import {reviewProfileUpdate,skillSpec} from './skill-kit.js'
import {isEffective as active} from './skill-model.js'

// The previous preview stays in this draft only. No history file, sample copy
// or automatic update to the installed command is made by these helpers.
function suggestedName({name,profileVersion}){
  const base=name.replace(new RegExp('-v'+profileVersion+'$'),'')
  const suffix='-v'+(profileVersion+1)
  const withSuffix=end=>base.slice(0,64-end.length).replace(/-+$/,'')+end
  const proposed=withSuffix(suffix)
  return proposed===name?withSuffix('-new'+suffix):proposed
}

export function startVersion(draft){
  if(!draft?.preview?.spec?.mode)throw Error('请先在本窗口生成完整预览，再以此为基础调整。')
  const spec=skillSpec(draft.preview.spec)
  if(spec.profileVersion>=Number.MAX_SAFE_INTEGER)throw Error('画像版本已达上限，请另建一份 Skill。')
  const rows=draft.rows.map((row,i)=>({...row,versionKey:'r'+i}))
  return {...draft,baseline:{spec,rows,received:[...draft.received]},rows:structuredClone(rows),
    step:'rules',manualName:suggestedName(spec),profileVersion:spec.profileVersion+1,
    preview:null,saved:null,comparison:null,undo:null,trial:'',feedback:''}
}

// Receipt markers block duplicate imports, so restore them with their rows.
// Sending history, analysis consent and excerpt selection stay current.
export function restoreVersionRules({baseline,rows,received}){
  return {rows:structuredClone(baseline.rows),received:[...baseline.received],editing:null,
    undo:{rows,received}}
}

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)

// A blank framework has no author profile to update. Keep the edited rules
// and start a separate profile only when the user chooses that action.
export const startsPersonal=draft=>draft.baseline?.spec.mode==='blank'&&draft.rows.some(active)
export function separateProfile(draft){
  if(!startsPersonal(draft))throw Error('请先添加并采纳个人规则。')
  return {...draft,baseline:null,profileVersion:1,undo:null,comparison:null,
    rows:draft.rows.map(({versionKey,...row})=>row)}
}

// Use the generator's normalized, deduplicated values. Local keys identify
// edits even when other rows have since been inserted, removed or disabled.
function savedRules(spec,rows){
  const archived=new Map(),traits=[]
  for(const row of rows){
    if(!active(row))continue
    if(row.kind!=='archive')traits.push(row)
    else if(!archived.has(row.action.trim()))archived.set(row.action.trim(),row)
  }
  return [
    ...spec.rules.map(action=>({row:archived.get(action),rule:{action,source:'archive'}})),
    ...spec.traits.map((rule,i)=>({row:traits[i],rule}))
  ]
}

function ruleChanges(baseline,rows,proposed,diff){
  // A general and a genre-specific preference may generate the same line.
  // Removing one copy must not show a deletion while the other is still used.
  const retained=new Set(baseline.spec.rules.filter(action=>proposed.rules.includes(action)))
  const affected=({rule})=>rule.source==='archive'?diff.rules&&!retained.has(rule.action):diff.traits
  const old=savedRules(baseline.spec,baseline.rows).filter(affected)
  const current=savedRules(proposed,rows).filter(affected)
  const changes=[]
  const left=new Set(current)
  const byKey=new Map(current.filter(item=>item.row?.versionKey).map(item=>[item.row.versionKey,item]))
  for(const {row,rule} of old){
    const key=row?.versionKey
    // A preset reset or archive refresh may replace the whole row.
    const next=byKey.get(key)||current.find(item=>left.has(item)&&!item.row?.versionKey&&(
      same(item.rule,rule)||
      (row?.archiveId&&row.archiveId===item.row?.archiveId)||
      (rule.source==='preset'&&item.rule.source==='preset'&&rule.dimension===item.rule.dimension)))
    if(next){
      left.delete(next)
      if(!same(rule,next.rule))changes.push({type:'修改',before:rule,after:next.rule})
    }else{
      const disabled=key&&rows.some(r=>r.versionKey===key&&r.disabled)
      changes.push({type:disabled?'停用':'删除',before:rule})
    }
  }
  for(const {rule} of left)changes.push({type:'新增',after:rule})
  return changes
}

function review(draft,proposed,confirm){
  const before=draft?.baseline?.spec
  if(!before)throw Error('旧版预览已失效。请从当前 Skill 重新开始。')
  if(before.mode!==proposed.mode&&[before.mode,proposed.mode].includes('blank')){
    throw Error('空白框架与个人画像不能直接比较。请先另存需要的写法，再点「更换创建方式」另建 Skill。')
  }
  return reviewProfileUpdate(before,proposed,{confirm})
}

export function compareVersion(draft,proposedSpec){
  const {diff}=review(draft,proposedSpec,false)
  return {diff,changed:Object.keys(diff).length>0,sameName:draft.baseline.spec.name===proposedSpec.name,
    changes:ruleChanges(draft.baseline,draft.rows,proposedSpec,diff)}
}

export function confirmVersion(draft,proposedSpec){
  const {next}=review(draft,proposedSpec,true)
  if(!next)throw Error('画像内容没有变化。请先调整规则、引注或选段。')
  return next
}
