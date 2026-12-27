// Transient panel state. Only the explicitly selected fields in previewDraft
// cross into the shared generator. Neither model responses nor the undo stack do.
import {listPresets,skillPreview} from './skill-kit.js'
import {validateReply,targetId} from './analysis-inbox.js'
import {planAnalysis,pickExcerpts,expireAnalysis,requireAnalysisSession} from './skill-analysis.js'
import {summarize} from './digest.js'
import {suggestCommand} from './command-name.js'
import {isEffective} from './skill-model.js'

export const isSampleMode=mode=>mode==='mine'||mode==='reference'
export const active=isEffective
export const presetRows=preset=>preset.traits.map(t=>({...t,kind:'preset'}))
const preferences=(profile,genre)=>profile.rules.filter(r=>r.enabled&&[genre,'通用'].includes(r.genre))
const archived=r=>({kind:'archive',archiveId:r.id,genre:r.genre,action:r.text,status:'confirmed'})
const freshAnalysis=()=>({analysisSession:{},batch:0,sent:[],received:[],placed:[],inbox:'',direct:null,auto:null,autoSelection:null})

export function newDraft(mode,genre,profile,{authorId='A1',presetId=''}={}){
  const preset=mode==='preset'&&listPresets(genre).find(p=>p.id===presetId)
  if(mode==='preset'&&presetId&&!preset)throw Error('此文体暂无所选预设。')
  const rows=mode==='mine'?preferences(profile,genre).map(archived):preset?presetRows(preset):[]
  return {
    mode,genre,authorId:mode==='reference'?authorId:'',presetId:preset?.id||'',
    step:isSampleMode(mode)?'sources':mode==='preset'&&!preset?'presets':'rules',
    label:'',manualName:null,citation:'',profileVersion:1,
    temp:[],selected:[],metadata:{},allowAnalysis:false,...freshAnalysis(),
    keepExcerpts:false,positions:[],rows,undo:null,preview:null,trial:'',feedback:''
  }
}

// An unrelated archive import must not discard work in this or another session.
// Changes to the selected documents (including their order) invalidate positions.
export function syncArchive(draft,before,after){
  if(draft?.personal){
    const personal=syncArchive(draft.personal,before,after)
    if(personal!==draft.personal)draft={...draft,personal}
  }
  if(draft?.mode!=='mine')return draft
  const relevant=profile=>profile.samples.filter(s=>s.genre===draft.genre&&
    (draft.selected.includes(s.id)||Object.hasOwn(draft.metadata,s.id)))
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  const oldRules=preferences(before,draft.genre),newRules=preferences(after,draft.genre)
  const changedSources=!same(relevant(before),relevant(after))
  // Freeze preferences while comparing against a delivered file. If the
  // source itself goes away, that comparison is discarded as well.
  const changedPrefs=changedSources||(!draft.noPrefs&&!draft.baseline&&!draft.saved&&!same(oldRules,newRules))
  if(!changedSources&&!changedPrefs)return draft
  let next={...draft,revision:(draft.revision||0)+1,editing:null,undo:null,preview:null}
  if(changedSources){
    const tempIds=new Set(draft.temp.map(s=>s.id))
    const held=new Set(Object.values(draft.metadata).filter(m=>m.holdout&&m.groupId).map(m=>m.groupId))
    const metadata=Object.fromEntries(Object.entries(draft.metadata).filter(([id])=>tempIds.has(id))
      .map(([id,m])=>[id,held.has(m.groupId)?{...m,holdout:true}:m]))
    next=withSources(next,{step:'sources',selected:draft.selected.filter(id=>tempIds.has(id)),metadata})
  }
  if(changedPrefs&&!draft.noPrefs){
    const existing=new Map(next.rows.filter(r=>r.kind==='archive').map(r=>[r.archiveId,r]))
    const old=new Map(oldRules.map(r=>[r.id,r]))
    next.rows=[...next.rows.filter(r=>r.kind!=='archive'),...newRules.map(r=>
      existing.has(r.id)&&same(r,old.get(r.id))?existing.get(r.id):archived(r))]
    if(['trial','preview','compare'].includes(next.step))next.step='rules'
  }
  return next
}

export function withSources(draft,delta){
  // A fresh selection must never inherit permission granted to different text.
  expireAnalysis(draft.analysisSession)
  const needsReview=draft.needsReview||draft.rows.some(r=>r.disabled||r.status==='rejected'||(r.kind==='model'&&r.status==='confirmed'))
  return {...draft,needsReview,allowAnalysis:false,removed:null,...delta,...freshAnalysis(),baseline:null,saved:null,comparison:null,editing:null,
    profileVersion:draft.baseline||draft.saved?1:draft.profileVersion,
    keepExcerpts:false,positions:[],preview:null,undo:null,trial:'',feedback:'',
    rows:draft.rows.filter(r=>r.kind!=='model'&&r.source!=='reference').map(({versionKey,...row})=>row)}
}

export function sampleScope(draft,profile){
  const empty={samples:[],stats:{brief:''},plan:null}
  if(!draft||!isSampleMode(draft.mode))return empty
  const {mode,temp,selected,metadata,genre,authorId,allowAnalysis}=draft
  const pool=mode==='mine'?[...profile.samples.filter(s=>s.genre===genre),...temp]:temp
  const reservedGroups=new Set(Object.values(metadata).filter(m=>m.holdout&&m.groupId).map(m=>m.groupId))
  const all=pool.filter(s=>selected.includes(s.id)).map(s=>{
    const meta=Object.hasOwn(metadata,s.id)?metadata[s.id]:{}
    return {...s,holdout:!!meta.holdout||reservedGroups.has(meta.groupId),groupId:meta.groupId||''}
  })
  const samples=draft.autoSelection?draft.autoSelection.map(id=>all.find(s=>s.id===id)).filter(Boolean):all
  try{
    const plan=planAnalysis({genre,authorId,mode:mode==='mine'?'personal':mode,samples,allowAnalysis,session:draft.analysisSession})
    // The brief is independent of model consent, but must respect holdouts.
    const seen=new Set()
    const primary=mode==='mine'?samples.filter(s=>{
      if(s.holdout||s.origin!=='本人亲笔')return false
      if(!s.groupId)return true
      if(seen.has(s.groupId))return false
      seen.add(s.groupId)
      return true
    }):[]
    return {samples,all,plan,stats:summarize(primary)}
  }catch(e){return {...empty,samples,error:e.message}}
}

export function receiveReply(draft,plan){
  if(draft.allowAnalysis && plan)requireAnalysisSession(draft.analysisSession,plan)
  const candidates=validateReply(draft,plan)
  const batchId=targetId(draft,plan)
  const key=r=>JSON.stringify([r.dimension,r.trigger,r.action,r.exception,r.evidence,r.counterEvidence])
  const seen=new Set(draft.rows.map(key))
  const additions=[]
  for(const candidate of candidates){
    const id=key(candidate)
    if(seen.has(id))continue
    additions.push({...candidate,kind:'model',status:'candidate',fromBatch:batchId})
    seen.add(id)
  }
  const undo={rows:draft.rows,inbox:draft.inbox,received:draft.received,batch:draft.batch}
  return {rows:[...additions,...draft.rows],received:[...draft.received,batchId],inbox:'',undo}
}

// Excerpts have their own channel. Detect verbatim sentence echoes in a
// returned rule even when the user never opted into retaining excerpts.
// This is an exact-text safeguard, not an inference about authorship.
function checkEchoes(rows,scope,citation){
  if(!scope.plan?.evidenceIndex.length)return
  const normalize=s=>s.normalize('NFKC').replace(/\s+/gu,'').replace(/[。!?]+$/u,'')
  const words=rows.flatMap(t=>[t.action,t.trigger,t.exception,t.resolution]).concat(citation)
    .filter(Boolean).map(normalize).filter(Boolean)
  if(!words.length)return
  const exact=new Set(words)
  const prefixes=new Set()
  for(const word of words){
    // A complete short quote can also sit inside a longer instruction.
    for(const piece of word.split(/[。!?“”‘’「」『』"':]+/u)){
      if(!piece)continue
      exact.add(piece)
      for(let n=4;n<8&&n<piece.length;n++)exact.add(piece.slice(-n))
    }
    for(let i=0;i+8<=word.length;i++)prefixes.add(word.slice(i,i+8))
  }
  for(const doc of scope.plan.evidenceIndex){
    const sample=scope.samples[Number(doc.id.slice(1))-1]
    for(const sentence of sample.text.split(/[\r\n\u2028\u2029。！？!?]+/u)){
      const line=normalize(sentence).replace(/^[“‘「『"']+|[”’」』"']+$/gu,'')
      if(exact.has(line)||line.length>=8&&prefixes.has(line.slice(0,8))&&words.some(w=>w.includes(line))){
        throw Error('规则或引注中含有 '+doc.id+' 的原句。请改写为可复用的写法，原文可在选段区单独授权。')
      }
    }
  }
}

export function previewDraft(draft,scope){
  if(scope.error)throw Error(scope.error)
  if(scope.plan)requireAnalysisSession(draft.analysisSession,scope.plan)
  const {label,manualName,genre,rows,citation,authorId,presetId,positions,profileVersion}=draft
  const name=(manualName??suggestCommand(label)).trim()
  if(!name)throw Error('请填写显示名称，或直接输入命令名。')
  const enabled=rows.filter(active)
  const archive=enabled.filter(r=>r.kind==='archive')
  const traits=enabled.filter(r=>r.kind!=='archive').map(({kind,disabled,versionKey,fromBatch,...trait})=>trait)
  checkEchoes(enabled,scope,citation)
  const mode=draft.mode==='mine'||(draft.mode==='blank'&&(traits.length||draft.baseline?.spec.mode==='personal'))?'personal':draft.mode
  const keepExcerpts=draft.keepExcerpts&&positions.length>0
  const excerpts=keepExcerpts?pickExcerpts(scope.plan,positions,true):[]
  const input={name,label:label.trim()||name,genre,mode,authorId,presetId,citation,profileVersion,
    traits,evidenceIndex:scope.plan?.evidenceIndex||[],keepExcerpts,excerpts}
  if(mode==='personal'){
    input.rules=archive.map(r=>r.action)
    input.observation=draft.auto?'':scope.stats.brief
  }
  return skillPreview(input)
}
