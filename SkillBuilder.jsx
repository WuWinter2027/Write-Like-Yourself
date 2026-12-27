import {listPresets,skillPreview,workflowVersion} from './skill-kit.js'
import {startVersion,restoreVersionRules,compareVersion,confirmVersion,startsPersonal,separateProfile} from './skill-versions.js'
import {VersionReview} from './SkillVersions.jsx'
import {active,newDraft,sampleScope,previewDraft,withSources} from './skill-draft.js'
import {SourceStep,AnalysisStep} from './SkillAnalysis.jsx'
import {RulesStep} from './SkillRules.jsx'
import {SkillDelivery} from './SkillDelivery.jsx'
import {AutoSkill,quickDraft} from './AutoSkill.jsx'

const {useMemo,useEffect,useRef,useState}=React
const choices={
  mine:['本人写作样本','沿用档案偏好，或从自己的文章中提炼写法。','M4 20v-2a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v2 M15 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0'],
  preset:['内置预设','比较两种论证顺序，选一份副本微调。','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  reference:['参考其他作者','临时导入一位作者的文章，只参考写作方法。','M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14'],
  blank:['空白通用框架','不带入样本和档案，按需添加自己的规则。','M14 2H5v20h14V7l-5-5v6h5 M9 13h6 M9 17h4']
}

function Start({genre,start,goQuick,changeGenre}){
  const hasPresets=listPresets(genre).length>0
  return <>
    <div className="wl-row wl-top">
      <div><h3>创建个人写作 Skill</h3>
        <small>将常用写法保存为一条命令，适合课程论文、毕业论文和长期写作。</small></div>
      <button className="wl-link" onClick={goQuick}>只改一段？快速生成提示词 →</button>
    </div>
    <div className="wl-choices">
      {Object.entries(choices).map(([mode,[title,description,icon]])=>{
        const switchGenre=mode==='preset'&&!hasPresets
        return <button key={mode} className="wl-choice" aria-label={switchGenre?'切换到课程论文':title}
          onClick={()=>switchGenre?changeGenre('课程论文'):start(mode)}>
          <svg width="25" height="25" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d={icon} stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"/>
          </svg>
          <span><strong>{title}</strong>
            <small>{switchGenre?'预设仅适用于课程论文。点击切换文体。':description}</small>
          </span><span aria-hidden="true">→</span>
        </button>
      })}
    </div>
    <div className="wl-summary wl-footnote">
      <strong>先看内容，再决定保存方式</strong>
      <small>无需先建档。创建前可逐条审阅写法，核对每个文件，再选择本机创建、导出 ZIP 或交给 Agent。</small>
      <small>草稿在本窗口临时保留。请从原对话的绿色 W 或原侧栏入口继续，刷新前请先导出。</small>
    </div>
  </>
}

const examples={
  'thesis-first':['适合已有初步判断，需要回应异说时。','仅凭签收记录，尚不足以断定收件人知悉附件内容。有人或许认为，既已签收，文件自当随信到达。这一理由在附件随信寄送时有其道理。但若附件另行发送，仍须查明它何时送达。'],
  'compare-first':['适合两种解释共有前提，分歧需要辨析时。','签收记录能证明信件送达，两种解释对此并无分歧。问题在于，附件是否随信寄送。若另行发送，信件送达之时，附件未必已经到达。因此，仅凭签收记录，尚不足以断定收件人知悉附件内容。']
}

function Presets({genre,choose}){
  return <>
    <h3>同一份材料，两种写法</h3>
    <p>虚构情境中，信件有签收记录，附件可能另行发送。比较两段开头与结尾，选择更合适的一种。两款均为人工示范。</p>
    <div className="wl-grid wl-half">{listPresets(genre).map((p,i)=>{
      const example=examples[p.id]
      return <section key={p.id} className="wl-preset">
        <h3>{i===0?'甲':'乙'} · {p.label}</h3>
        <small>{example?.[0]}</small>
        {example&&<p>{example[1]}</p>}
        <details><summary>查看 {p.traits.length} 条预设规则</summary>
          {p.traits.map(t=><article key={t.dimension}>
            <strong>{t.dimension} · {t.trigger}</strong><p>{t.action}</p><small>{t.exception}</small>
          </article>)}
        </details>
        <button className="wl-primary" onClick={()=>choose(p.id)}>微调「{p.label}」</button>
      </section>
    })}</div>
  </>
}

function Summary({draft,scope}){
  const {spec,warnings}=draft.preview
  const omitted=draft.rows.filter(row=>!active(row)).length
  const rules=spec.rules.length+spec.traits.length
  const preset=listPresets(draft.genre).find(p=>p.id===draft.presetId)
  const source=draft.mode==='blank'&&spec.mode==='personal'?'本人画像 · 手动填写':choices[draft.mode][0]
  return <div className="wl-recap">
    <small>{spec.genre} · {preset?'人工预设 · '+preset.label:spec.authorId?'参考作者 '+spec.authorId:source} · 写入 {rules} 条规则
      {omitted>0&&' · 未写入 '+omitted+' 条待确认、已拒绝或已停用的规则'} · 保留原文 {spec.excerpts.length} 段</small>
    <small>画像版本 {spec.profileVersion} · 工作流程版本 {workflowVersion}
      {scope.plan&&' · 依据涉及 '+spec.evidenceIndex.length+' 份 · '+(spec.observation?'含亲笔统计':'不含统计')+' · 不保存样本标题与路径'}</small>
    {warnings.filter(w=>!w.startsWith('本机请求超过')).map(w=><small className="wl-warn" key={w}>{w}</small>)}
  </div>
}

function Trial({draft,patch,copy,go,beginVersion}){
  const {name,genre}=draft.preview.spec
  const trial=draft.trial.trim()
  const text='/'+name+'\n'+trial+(draft.feedback.trim()?'\n仅本次调整，不更新长期规则。'+draft.feedback.trim():'')
  return <section className="wl-data">
    <div className="wl-row wl-top"><h3>试写与调整 · /{name}</h3>
      <button className="wl-link" onClick={()=>go('preview')}>← 返回预览</button></div>
    <p>先确认 DSH 已识别命令。建议在独立对话中用新题试写一次，再用同题、不调用 Skill 比较论证顺序和原意。导出 ZIP 或复制创建任务不会安装 Skill。</p>
    <label>试写任务<textarea value={draft.trial} placeholder={'写下新的'+genre+'题目、材料、立场和篇幅。纯润色时请保留原稿的论证顺序。'}
      onChange={e=>patch({trial:e.target.value})}/></label>
    <label>仅本次调整<textarea className="wl-short" value={draft.feedback} placeholder="例如，这次请把第二段缩短。不会保存为长期偏好。"
      onChange={e=>patch({feedback:e.target.value})}/></label>
    {trial&&<textarea className="wl-short" aria-label="试写任务预览" readOnly value={text}/>}
    <div className="wl-row"><button className="wl-outline" onClick={()=>draft.saved?beginVersion():go('rules')}>{draft.saved?'基于此版修改':'返回调整规则'}</button>
      <button className="wl-primary" disabled={!trial} onClick={()=>copy(text)}>复制试写任务</button></div>
    <small>请在新对话选择 /{name} 并附上任务。临时调整只随试写任务复制。长期修改需单独编辑并确认规则，再以新命令保存。</small>
  </section>
}

export function SkillBuilder({draft,setDraft,genre,profile,copy,sendToDraft,notify,hasCommand,onBusy,protect,goQuick,changeGenre,sessionId,analysis}){
  const top=useRef(null)
  const [problem,setProblem]=useState('')
  const empty=useMemo(()=>quickDraft(genre),[genre])
  const scope=useMemo(()=>sampleScope(draft,profile),
    [profile,genre,draft?.mode,draft?.authorId,draft?.temp,draft?.selected,draft?.metadata,draft?.allowAnalysis,draft?.analysisSession])
  useEffect(()=>{
    const dialog=top.current?.closest('dialog')
    if(dialog)dialog.scrollTop=0
    setProblem('')
  },[draft?.step,draft?.authorId,draft?.presetId,draft?.analysisSession,draft?.quick])
  const menu=()=>setDraft({mode:'start',genre,step:'start'})
  const toQuick=()=>{
    if(draft.mode==='mine')setDraft({...draft,quick:true})
    else if(draft.mode==='start')setDraft(null)
    else{
      const {personal,...shelved}=draft
      setDraft({...personal||empty,shelved})
    }
  }
  function advanced(destination){
    if(!draft){menu();return}
    if(!destination&&draft.shelved){
      const {shelved,...personal}=draft
      setDraft({...shelved,personal})
      return
    }
    if(!destination&&!draft.auto&&!draft.temp.length&&!draft.selected.length&&!draft.pasteText&&draft.noPrefs){menu();return}
    const next={...draft,quick:false}
    if(destination==='trial'){setDraft({...next,step:'trial'});return}
    if(next.saved&&next.preview){
      try{setDraft(startVersion(next))}catch(e){notify(e.message)}
      return
    }
    setDraft({...next,step:destination||(draft.auto?.added!=null?'rules':draft.step)})
  }
  function start(mode,options){
    setDraft(newDraft(mode,genre,profile,options))
    notify('')
  }
  function patch(delta){
    setProblem('')
    setDraft(prev=>prev&&({...prev,...delta}))
  }
  function go(step){
    patch({step,...(['preview','trial'].includes(step)?{}:{preview:null,comparison:null})})
    notify('')
  }
  function review(){
    try{
      const next=startsPersonal(draft)?separateProfile(draft):draft
      const preview=previewDraft(next,scope)
      if(next!==draft&&preview.spec.name===draft.baseline.spec.name)throw Error('请换一个命令名，保留原来的空白框架。')
      const comparison=next.baseline?compareVersion(next,preview.spec):null
      patch({...next,preview,comparison,step:comparison?'compare':'preview'})
      notify('')
    }
    catch(e){setProblem(e.message);notify(e.message)}
  }
  function beginVersion(){
    try{
      const next=startVersion(draft)
      setDraft({...next,feedback:draft.feedback})
      notify('')
    }catch(e){notify(e.message)}
  }
  function confirmUpdate(){
    try{
      const next=confirmVersion(draft,draft.preview.spec)
      patch({preview:skillPreview(next),step:'preview',comparison:null})
    }catch(e){notify(e.message)}
  }
  function restore(){
    protect('用旧版的规则替换本次修改？本次新增的分析结果可重新带回。当前的原文授权和选段保持不变。可撤销这一步。',()=>{
      patch(restoreVersionRules(draft))
      notify('已恢复旧版规则。原命令可继续使用。')
    })
  }
  function restart(){
    protect('重新分析会生成新的任务编号，清除已带回的结果、样本规则、选段和发送记录。'+(draft.baseline?'本次比较结束，画像版本重置为 1。':'')+'原有文件不变。继续吗？',
      ()=>setDraft(withSources(draft,{allowAnalysis:true,step:'analysis'})))
  }
  function changeSources(delta){
    const apply=()=>setDraft(withSources(draft,delta))
    if(draft.baseline||draft.inbox||draft.positions.length||draft.sent.length||draft.placed.length||draft.received.length||draft.rows.some(r=>r.kind==='model'||r.source==='reference')){
      protect('变更选材或分析授权会清除本轮编号、候选、样本规则和原文选段。'+(draft.baseline?'本次比较结束，画像版本重置为 1。':'')+'已创建的文件保留。继续吗？',apply)
    }else apply()
  }
  function reset(apply){
    const dirty=draft.label||draft.manualName||draft.temp.length||draft.inbox||draft.undo||draft.selected.length||draft.citation||draft.trial||draft.editing||draft.pasteText
    if(dirty)protect('切换后会清除本次 Skill 草稿、选材和授权。档案和已创建的文件保留。继续吗？',apply)
    else apply()
  }
  function newAuthor(){
    const id=Number(draft.authorId.slice(1))%999+1
    reset(()=>start('reference',{authorId:'A'+id}))
  }
  const step=draft?.step
  const setup=draft&&!draft.quick&&!['start','preview','trial','compare'].includes(step)
  return <section className="wl-kit" ref={top}>
    {setup&&<div className="wl-row wl-top wl-path">
      <button className="wl-link" onClick={()=>reset(()=>{menu();notify('')})}>← 更换创建方式</button>
      <small>{choices[draft.mode][0]}　/　{genre}　/　{{presets:'比较预设',sources:'选择材料',analysis:'分析文风',rules:'画像与规则'}[step]}</small>
      <button className="wl-link" disabled={draft.direct?.state==='running'} onClick={toQuick}>返回一键生成</button>
    </div>}
    {!draft||draft.quick?<AutoSkill draft={draft||empty} {...{scope,profile,setDraft,analysis,sessionId,advanced,protect,notify,hasCommand}}/>:
    step==='start'?<>
      <button className="wl-link" onClick={toQuick}>← 返回一键生成</button>
      <Start {...{genre,start,goQuick}} changeGenre={next=>{
      changeGenre(next)
      setDraft(newDraft('preset',next,profile))
    }}/></>:
      step==='presets'?<Presets genre={genre} choose={presetId=>start('preset',{presetId})}/>:
      step==='sources'?<SourceStep {...{draft,profile,genre,scope,changeSources,newAuthor,notify,go,patch}}/>:
      step==='analysis'?<AnalysisStep {...{draft,scope,patch,copy,sendToDraft,go,notify,restart,protect,analysis,sessionId,setDraft}}/>:
      step==='rules'?<RulesStep key={draft.revision} {...{draft,scope,go,patch,review,notify,problem,restore}} changePreset={()=>reset(()=>start('preset'))}/>:
      step==='trial'?<Trial {...{draft,patch,copy,go,beginVersion}}/>:
      step==='compare'?<VersionReview draft={draft} preview={draft.preview} comparison={draft.comparison}
        onBack={()=>go('rules')} onConfirm={confirmUpdate}/>:
        <SkillDelivery preview={{...draft.preview,summary:<Summary draft={draft} scope={scope}/>}}
          saved={draft.saved} previous={draft.baseline?.spec} onSaved={saved=>patch({saved})} onVersion={beginVersion}
          onReset={()=>reset(()=>{menu();notify('')})}
          {...{hasCommand,copy,notify,sendToDraft,onBusy}} onBack={()=>go('rules')} onTrial={()=>go('trial')}/>}
  </section>
}
