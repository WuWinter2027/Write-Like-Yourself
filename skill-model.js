// Browser and local creator share this schema. Never import the sample corpus here.
export const dimensions = Object.freeze(['论证','篇章','段落','句法','词汇','语气','引注'])
export const genres = Object.freeze(['课程论文','案例分析','读书笔记'])
export const maxSkillPayload = 131072
export const workflowVersion = 1
export const autoPolicyVersion = 1
// A status check for already admitted rows, not proof of authorization.
// Only the host's screening step may issue 'auto'. Model replies always enter
// through candidatesFrom, and a client-supplied spec cannot authorize a write.
export const isEffective = row => !row?.disabled && row?.enabled !== false &&
  (row?.status === 'confirmed' || (row?.status === 'auto' && row.source === 'sample'))
export const check = (ok, message) => { if (!ok) throw Error(message) }
export const dataText = (value, max, field, required = false) => {
  check(typeof value === 'string' && value.length <= max && !/[\u0000\ud800-\udfff]/u.test(value) &&
    (!required || value.trim()), field + '须为有效文本，最多 ' + max + ' 字符。')
  return value.trim()
}
const list = (value, max, field) => {
  check(Array.isArray(value) && value.length <= max, field + '须为数组，最多 ' + max + ' 项。')
  return value
}
const ids = {
  'thesis-first': {
    label:'先立论再回应',
    moves:[
      ['论证','材料支持初步判断，且另有合理解释',
        '开头直接给出限于现有材料的判断。交代自己的关键理由，再回应有材料支持的最强异说，承认它能解释的部分，指出仍缺的前提。结尾只回到原判断，不追加选边或处分意见。',
        '没有可据的异说时不设虚构对手。仅润色时不得移动结论。'],
      ['篇章','允许自行组织全文','让读者先知道本文在什么范围内主张什么，后文围绕这一判断最易受质疑之处展开。','任务要求先客观综述时从其要求。'],
      ['段落','需要回应相反解释','把异说的理由和针对该理由的回应紧接在一起，末句指出判断保留到何种程度。','对方的理由未明时只说明资料缺口。'],
      ['句法','主张和限定条件都已明确','用短判断句定下范围，再以让步复句保留对方理由的合理部分。','拆句会割裂条件时保留整句。'],
      ['词汇','区分自己的意见和转述','用明确的判断主体引出自己的意见，转述对方时标明归属。','已有清楚主语时不反复自称。'],
      ['语气','批评推论跨度过大','正面指出缺少哪项前提，保留对论据本身的承认。','有争议的事实不写成定论。'],
      ['引注','有已核的异说原文','在转述异说处就近注明出处，回应另起一句。','遵守指定体例，无原文不补引语。']
    ]
  },
  'compare-first': {
    label:'先辨析再收束',
    moves:[
      ['论证','两个解释出自同一材料，结论却有分歧',
        '暂缓表态。从材料明确给出的共同事实出发，再找出推论分叉的一步。不要将共同事实说成双方均有的表态。逐一检验各说还需要什么条件，最后才给出有限判断。',
        '没有并存解释时不强造两说。仅润色时不得把原有结论移至末尾。'],
      ['篇章','允许自行组织全文','从两说可以共同说明的现象切入，按尚需解释的差异安排后文，末段集中回答开篇的问题。','用户指定先列结论时不延后表态。'],
      ['段落','论据能支持不同推论','将共同基础与分歧写成相邻两步，沿用前一段未解决的问题引出下一步。','同一理由无需在两说中重复。'],
      ['句法','存在两种条件组合','以并列条件分句比较各自后果，最后用独立判断句收束。','两种情形不具可比性时不排比。'],
      ['词汇','需要界定相近概念','用相同的术语称呼共同前提，只在区分处更换概念并解释差别。','保留引文原有用语。'],
      ['语气','两说均有依据','辨析时先中性陈列各自解释力，在材料不足的一步停下，结尾才评价。','当次只要求转述时不作取舍。'],
      ['引注','并列两说且各有已核出处','分别在各说之后给出出处，比较和推论另行表述。','按指定体例执行，不将一说的引文归给另一说。']
    ]
  }
}
export function listPresets(genre = '课程论文') {
  if (genre !== '课程论文') return []
  return Object.entries(ids).map(([id,{label,moves}]) => ({
    id, label, genre,
    traits:moves.map(([dimension,trigger,action,exception]) => ({
      dimension,genre,trigger,action,exception,source:'preset',presetId:id,
      evidence:[],counterEvidence:[],status:'confirmed',confidence:'证据不足',resolution:''
    }))
  }))
}

const isRef = x => x.mode === 'reference'
function validateContext({mode, genre, authorId = '', presetId = '', evidenceIndex = []}) {
  check(genres.includes(genre) && ['blank','personal','reference','preset'].includes(mode),'请选择文体和画像类型。')
  check(mode === 'reference' ? typeof authorId === 'string' && /^A[1-9]\d{0,2}$/.test(authorId) :
    authorId === '', '参考组请使用一位匿名作者 A1 至 A999，本人和预设不得携带参考作者。')
  check(mode === 'preset' ? typeof presetId === 'string' && Object.hasOwn(ids,presetId) && genre === '课程论文'
    : presetId === '', '预设编号或文体不符，不能混用不同画像。')
  const byId = new Map()
  for (const e of list(evidenceIndex, ['personal','reference'].includes(mode) ? 100 : 0, '证据索引')) {
    check(e && typeof e.id === 'string' && /^S[1-9]\d{0,2}$/.test(e.id) && +e.id.slice(1) <= 100 &&
      !byId.has(e.id) && typeof e.group === 'string' && /^G[1-9]\d{0,2}$/.test(e.group) && +e.group.slice(1) <= 100 &&
      Number.isInteger(e.paragraphs) && e.paragraphs >= 1 && e.paragraphs <= 100000,'请核对样本编号、独立组和段落数。')
    check((e.authorId ?? '') === authorId && (mode === 'reference' ? e.origin === '参考文章' :
      ['本人亲笔','本人修改','认可的代拟稿','反面样本'].includes(e.origin)), '证据与当前作者或来源不匹配。')
    byId.set(e.id,{id:e.id,origin:e.origin,group:e.group,paragraphs:e.paragraphs,authorId})
  }
  function locate(at) {
    const m = typeof at === 'string' && /^(S[1-9]\d{0,2})\.P([1-9]\d{0,5})$/.exec(at)
    const doc = m && byId.get(m[1])
    check(doc && Number(m[2]) <= doc.paragraphs,'证据位置不属于本次材料，请核对样本与段号。')
    return doc
  }
  return {mode,genre,authorId,presetId,byId,locate}
}

function validateTrait(t, ctx, fromAgent = false) {
  const {mode,genre,presetId,authorId,locate} = ctx
  check(t && dimensions.includes(t.dimension) && (t.genre === genre || (!fromAgent && t.genre === '通用')),
    '请核对规则维度和适用文体。')
  const source = fromAgent ? (isRef(ctx) ? 'reference':'sample') : t.source
  check(mode === 'preset' ? source === 'preset' && t.presetId === presetId :
    mode === 'reference' ? ['reference','manual'].includes(source) :
    mode === 'personal' && ['manual','sample'].includes(source),'规则与当前画像的来源不匹配。')
  check((t.authorId ?? '') === authorId && (t.presetId ?? '') === presetId,
    '请核对候选的作者编号或预设，参考组每条候选均需标明当前 authorId。')
  check(!fromAgent || t.source === undefined || t.source === source,'请核对候选来源，不能跨组导入。')
  const status = fromAgent ? 'candidate' : (t.status ?? 'candidate')
  check(['candidate','auto','confirmed','rejected'].includes(status),'规则确认状态无效。')
  const learned = source === 'sample' || source === 'reference'
  const positions = values => [...new Set(list(values ?? [],learned ? 100 : 0,'证据位置'))]
  const evidence = positions(t.evidence), counterEvidence = positions(t.counterEvidence)
  const support = evidence.map(locate)
  counterEvidence.forEach(locate)
  check(!evidence.some(p => counterEvidence.includes(p)),'同一位置不能同时作为一条规则的正反依据，请核对。')
  check(!support.some(d => d.origin === '反面样本'),'反面样本只能作为反证。')
  const groups = new Set(support.filter(d => ['本人亲笔','参考文章'].includes(d.origin)).map(d => d.group))
  check(!learned || groups.size || support.some(d=>d.origin==='本人修改'),
    '样本规则须有可查的直接依据或本人修改，认可的代拟稿只作旁证。')
  let confidence = t.confidence ?? '证据不足'
  check(['高','中','低','证据不足'].includes(confidence),'请核对可信程度。')
  if (!learned) confidence = '证据不足'
  else if ((groups.size < 2 || counterEvidence.length) && ['高','中'].includes(confidence)) confidence = '低'
  const resolution = fromAgent ? '' : dataText(t.resolution ?? '',500,'冲突说明')
  check(status !== 'confirmed' || !counterEvidence.length || resolution,'相反证据尚未处理，请先说明适用边界和取舍。')
  if (status === 'auto') {
    check(mode === 'personal' && source === 'sample' && t.genre === genre &&
      groups.size >= 2 && support.every(d=>d.origin === '本人亲笔') &&
      Array.isArray(t.counterEvidence) && !counterEvidence.length && !resolution &&
      ['中','高'].includes(confidence),
      '自动采用仅限当前文体中至少两组本人亲笔支持、无反证且可信度为中或高的样本规则。')
  }
  return {
    dimension:t.dimension,genre:t.genre,
    trigger:dataText(t.trigger,500,'触发条件',true),
    action:dataText(t.action,1000,'写作动作',true),
    exception:dataText(t.exception,500,'例外',true),
    source,...(authorId ? {authorId} : {}),...(presetId ? {presetId} : {}),
    evidence,counterEvidence,confidence,status,resolution
  }
}

// An Agent response is never confirmation, even when its JSON claims otherwise.
export function candidatesFrom(input, plan, {batchId} = {}) {
  check(plan?.current === true && plan.analysisId && plan.batches?.length,
    '本轮分析任务未授权或已经过期，请返回分析页核对当前任务。')
  let reply = input
  if (typeof input === 'string') {
    check(input.length <= 1000000,'候选过长，请分批导入。')
    try { reply = JSON.parse(input) } catch { throw Error('请粘贴完整的分析结果 JSON 对象，不含代码围栏或说明。') }
  }
  check(reply && typeof reply==='object' && !Array.isArray(reply),
    '旧版候选数组缺少任务身份。请用当前任务重新分析，粘贴完整的 JSON 对象。')
  for (const key of ['analysisId','authorId','batchId','candidates']) {
    check(Object.hasOwn(reply,key),'分析结果缺少 '+key+'。请返回本轮任务，要求按原格式重新输出完整回执。')
  }
  check(reply.authorId===plan.authorId,'作者编号不符。请使用当前'+(plan.authorId || '本人组')+'的分析结果。')
  check(reply.analysisId===plan.analysisId,'分析任务不符或已过期。请使用本轮 analysisId 对应的结果，不要改写旧编号。')
  const target = batchId === undefined ? (plan.batches.length===1 ? plan.batches[0].id : plan.synthesisId) : batchId
  const batch = plan.batches.find(b=>b.id===target)
  check(batch || target === plan.synthesisId,'没有这个分析批次，请重新选择当前任务的批次或汇总。')
  check(reply.batchId === target,'批次不符。当前需要 '+(batch ? '批次 '+target : '汇总 summary')+'，请核对选中的导入目标。')
  const ctx = validateContext(plan)
  const allowed = batch && new Set(batch.rows.map(r=>r.at))
  return list(reply.candidates,200,'候选规则 candidates').map(row=>{
    check(row && typeof row==='object' && !Array.isArray(row),'候选项须为 JSON 对象。')
    check(!Object.hasOwn(row,'authorId') || row.authorId===plan.authorId,'候选项的作者编号与当前任务不符。')
    check(!Object.hasOwn(row,'analysisId') || row.analysisId===plan.analysisId,'候选项来自其他分析任务。')
    check(!Object.hasOwn(row,'batchId') || row.batchId===target,'候选项的批次与当前回执不符。')
    const trait = validateTrait({...row,authorId:plan.authorId},ctx,true)
    if (allowed) for (const at of [...trait.evidence,...trait.counterEvidence]) {
      check(allowed.has(at),'证据位置 '+at+' 不属于 '+target+' 批次。跨批归纳请使用本轮汇总任务。')
    }
    return trait
  })
}

export function normalizeProfile(input) {
  const ctx = validateContext(input)
  const {mode,authorId,presetId,byId,locate} = ctx
  const profileVersion = input.profileVersion ?? 1
  check(Number.isSafeInteger(profileVersion) && profileVersion > 0,'画像版本须为正整数。')
  const defaults = mode === 'preset' ? listPresets().find(p=>p.id === presetId).traits : []
  const rows = list(input.traits === undefined ? defaults : input.traits, mode === 'blank' ? 0 : 200,'画像规则')
  // Check the original switch before dropping editor-only fields.
  const traits = rows.map(t=>validateTrait(t,ctx)).filter((_,i)=>isEffective(rows[i]))
  const keepExcerpts = input.keepExcerpts === true
  check(!keepExcerpts || ['personal','reference'].includes(mode),'预设和空白框架不能保留样本。')
  const used = new Set(traits.flatMap(t=>[...t.evidence,...t.counterEvidence]).map(p=>locate(p).id))
  const seen = new Set()
  const excerpts = keepExcerpts ? list(input.excerpts ?? [],32,'授权样例').map(e=>{
    const doc = locate(e?.at)
    const purpose = doc.origin === '反面样本' ? '反例' :
      ['本人亲笔','参考文章'].includes(doc.origin) ? '示范' : '旁证'
    check(!seen.has(e.at) && e.purpose === purpose,'样例位置重复或用途与来源不符。')
    used.add(doc.id)
    seen.add(e.at)
    dataText(e.text,100000,'授权段落',true)
    return {at:e.at,text:e.text,purpose}
  }) : []
  check(excerpts.reduce((n,e)=>n+e.text.length,0) <= 120000,'授权段落合计超过 120000 字符，请减少选段。')
  const evidenceIndex = [...byId.values()].filter(d=>used.has(d.id))
  return {mode,authorId,presetId,traits,evidenceIndex,keepExcerpts,excerpts,profileVersion}
}
