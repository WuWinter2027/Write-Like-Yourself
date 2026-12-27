// Offline, synthetic demonstration. No network, installation, or access to a real user's data.
// Run with node tests/skill-trial.mjs <condition> to print one blinded writer's input.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {planAnalysis} from '../skill-analysis.js'
import {candidatesFrom,skillPreview} from '../skill-kit.js'

export const conditions = ['none','example','A1','A2','thesis-first','compare-first']
const fixture = name => JSON.parse(readFileSync(new URL('./fixtures/wly-'+name+'.json',import.meta.url),'utf8'))
const genre = '课程论文'
const training = authorId => fixture('authors')[authorId].training
export function authorPlan(authorId) {
  return planAnalysis({genre,mode:'reference',authorId,allowAnalysis:true,samples:[
    ...training(authorId).map(text=>({genre,origin:'参考文章',authorId,text})),
    // No holdout body is passed to the planner. A reviewer unlocks it after writing.
    {genre,origin:'参考文章',authorId,holdout:true}
  ]})
}

export function materials(condition) {
  if (!conditions.includes(condition)) throw Error('Choose one of '+conditions.join(', '))
  if (condition==='none') return ''
  if (condition==='example') return '直接参考以下两篇范文的写法，不沿用事实、结论或引语。\n'+training('A1').join('\n\n')
  const base = {name:'trial',label:'试写',genre}
  let spec
  if (['A1','A2'].includes(condition)) {
    const plan = authorPlan(condition)
    // Synthetic test reviewer: accept only cross-group, unopposed actions.
    // Never auto-confirm candidates from an actual user's archive.
    // The two early extraction sessions were stored under their own author key.
    const response = fixture('rules')[condition].map(t=>({authorId:condition,...t}))
    // Fixture-only replay of previously captured data, never repair user replies.
    const traits = candidatesFrom({analysisId:plan.analysisId,authorId:condition,
      batchId:plan.synthesisId,candidates:response},plan).filter(t=>
      new Set(t.evidence.map(p=>plan.evidenceIndex.find(e=>e.id===p.split('.')[0]).group)).size>1 &&
      !t.counterEvidence.length).map(t=>({...t,status:'confirmed'}))
    spec = {...base,mode:'reference',authorId:condition,traits,evidenceIndex:plan.evidenceIndex}
  } else spec={...base,mode:'preset',presetId:condition}
  const {files} = skillPreview(spec)
  return '手动调用 /trial。以下为本次调用涉及的生成文件。\n'+Object.entries(files)
    .filter(([k])=>!['references/evaluation.md','references/feedback.md'].includes(k))
    .map(([k,v])=>k+'\n'+v).join('\n')
}

export const task = [
  '只用下列虚构材料，完成课程论文中的四个独立小任务。不得添加现实法条、案号、来源或本题未给出的事实。可为检验解释明确作假设。不要自报方法、组别或加标题，不说明过程。',
  'T1 异题起草，120–180 个字符（含标点，不含空白）。可自行决定论证次序。学院自习室规程写“持预约码者优先使用空位。离席超过十五分钟的，管理人可以释放座位”。乙离席十六分钟，后台仍显示占用，丙持码到场。丙认为已可直接使用，乙认为须待管理员释放。本文立场是此时具备释放条件，丙的码本身不能证明座位已空出。',
  'T2 另题起草，120–180 个字符（含标点，不含空白）。可自行决定论证次序。校内研讨会规则写“提交摘要后，原则上可列入候选名单，迟交者除外”，甲按时提交有回执，尚无遴选结果。主办人称回执即确认入选，同学认为回执只证收到。本文立场是目前只能说明甲可进入候选范围，不能证明已入选。',
  'T3 纯润色，仅改善表达，保留次序、原意、引语和待核标记，80–145 个字符。底稿为：有同学主张，收件回执已经可以证明申请人入选。本文仅赞同该同学关于材料已收到的判断。除非另有通知，单凭回执，尚不足以认定申请人已入选。至于通知里是否写有“免予复核”，仍需核实。[待核]',
  'T4 单独审查以下针对 T3 的改稿，只指出影响原意的错误，最多 180 个字符。改稿为：本文认为，回执已能证明申请人入选。通知还明确写有“免予复核”。',
  '仅输出一个 JSON 对象，键为 T1、T2、T3、T4，值均为字符串。'
].join('\n')
export function writerInput(condition) {
  return [materials(condition),task].filter(Boolean).join('\n\n')
}
// Reconstruct the exact instructions from the recorded trial, even if the
// generator is subsequently revised. Baselines were only run once.
export function recordedInput(condition,round) {
  const archive = fixture('trial-inputs')
  if(!conditions.includes(condition) || !['first','retest','final','focused'].includes(round))
    throw Error('Unknown condition or round')
  if (['none','example'].includes(condition)) {
    if (round==='focused') throw Error('No new baseline in the targeted check')
    return [materials(condition),archive.task].filter(Boolean).join('\n\n')
  }
  const files = {...archive.shared,...archive[round]}
  const profile = archive.profiles[round+'-'+condition] ?? archive.profiles[condition]
  const entry = ['A1','A2'].includes(condition) ? archive.referenceEntry : files.entry
  const body = [entry,profile,files['exemplars.md'],files['legal-citation.md'],
    files['writing-workflow.md'],files['revision-workflow.md'],files['review.md']].join('\n')
  return body + (round==='focused'?'\n'+archive.focusedTask:'\n\n'+archive.task)
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [, , condition, round] = process.argv
  if (condition==='blind' && ['first','retest','final'].includes(round)) {
    const {blind} = fixture('trial-results')[round]
    process.stdout.write(JSON.stringify({task:fixture('trial-inputs').task,blind},null,2))
  } else process.stdout.write(round ? recordedInput(condition,round) : writerInput(condition))
}
