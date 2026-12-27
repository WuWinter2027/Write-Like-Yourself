import { prepareBatch } from './batch.js'
import { supportedFiles } from './import.js'
import { maxLength, origins } from './profile.js'

const {useState,useRef,useLayoutEffect}=React
const maxSelected=100
const normalized=text=>text.trim().replace(/\s+/gu,' ')

// Own the uncommitted paste and the file reader only for this author and genre.
// Switching either also discards pending imports, including a slow PDF worker.
export function SkillSources(props){
  const {draft,genre}=props
  return <SourceList key={[draft.mode,draft.authorId,genre].join('/')} {...props}/>
}

function SourceList({draft,profile,genre,onChange,onNewAuthor,notify,patch}){
  const {mode,authorId,temp,selected,metadata}=draft
  const reference=mode==='reference'
  const archive=reference?[]:profile.samples.filter(s=>s.genre===genre)
  const list=[...archive,...temp]
  const picked=list.filter(s=>selected.includes(s.id))
  const numbers=new Map((draft.autoSelection||picked.map(s=>s.id)).map((id,i)=>[id,'S'+(i+1)]))
  const reserved=new Set(Object.values(metadata).filter(m=>m.holdout&&m.groupId).map(m=>m.groupId))
  const {pasting=false,pasteText:text='',pasteOrigin:origin=origins[0],removed}=draft
  const [progress,setProgress]=useState('')
  const [issues,setIssues]=useState([])
  const [opened,setOpened]=useState('')
  const input=useRef(null)
  const controller=useRef(null)
  const change=useRef(onChange)
  useLayoutEffect(()=>{change.current=onChange},[onChange])
  useLayoutEffect(()=>()=>{controller.current?.abort();controller.current=null},[])

  function select(ids){
    if(ids.length>maxSelected)return notify('每次最多选择 100 份，请先取消部分勾选。')
    onChange({selected:list.filter(s=>ids.includes(s.id)).map(s=>s.id)})
  }
  function updateMeta(id,patch){
    const prev=Object.hasOwn(metadata,id)?metadata[id]:{groupId:'',holdout:false}
    onChange({metadata:{...metadata,[id]:{...prev,...patch}}})
  }
  function add(rows,extra={}){
    if(!rows.length)return false
    if(rows.length+picked.length>maxSelected){
      notify('本次勾选会超过 100 份，未添加。请减少文件或先取消部分勾选。')
      return false
    }
    const added=rows.map(({id,title,text})=>({
      id,title,text,genre,...(reference?{origin:'参考文章',authorId}:{origin})
    }))
    change.current({temp:[...temp,...added],selected:[...picked,...added].map(s=>s.id),...extra})
    return true
  }
  function paste(){
    if(!text.trim())return notify('请先粘贴样本正文。')
    if(text.length>maxLength)return notify('单份样本不能超过 10 万字符，请先分段。')
    const body=normalized(text)
    if(list.some(s=>normalized(s.text)===body))return notify('已在列表中找到相同文字，请直接勾选。')
    let number=temp.length+1
    while(list.some(s=>s.title==='粘贴样本 '+number))number++
    const id=Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('')
    if(add([{id,title:'粘贴样本 '+number,text}],{pasteText:'',pasting:false}))setIssues([])
  }
  async function read(files){
    if(!files.length||controller.current)return
    const job=new AbortController()
    controller.current=job
    setProgress('0 / '+files.length);setIssues([])
    try{
      const rows=await prepareBatch(files,list,{
        signal:job.signal,onProgress:(n,total)=>setProgress(n+' / '+total)
      })
      if(job.signal.aborted)return
      setIssues(rows.filter(r=>r.status!=='ready').map(r=>r.filename+' · '+
        (r.status==='duplicate'?'列表或本批中已有相同文字。':r.detail)))
      add(rows.filter(r=>r.status==='ready'))
    }catch(e){
      if(!job.signal.aborted)notify(e.message||'无法读取文件，请重新选择。')
    }finally{
      if(controller.current===job){controller.current=null;setProgress('')}
    }
  }
  function cancel(){
    controller.current?.abort();controller.current=null;setProgress('')
  }
  function remove(id){
    const next={...metadata}
    delete next[id]
    const after={temp:temp.filter(s=>s.id!==id),selected:selected.filter(i=>i!==id),metadata:next}
    setOpened('')
    onChange({...after,removed:{before:{temp,selected,metadata},title:temp.find(s=>s.id===id).title}})
  }

  return <section className="wl-sources" aria-label="选择样本">
    <div className="wl-row wl-top">
      <h3>{reference?'参考作者 '+authorId:'本人样本'}</h3>
      {reference?<button className="wl-link" onClick={onNewAuthor}>更换作者</button>:<small>档案 {archive.length} 份</small>}
    </div>
    <small>{genre} · {reference?'只添加同一位作者的文章，不读取本人档案。':'可勾选档案中的样本，也可临时添加。'}</small>
    <div className="wl-source-add" onDragOver={e=>e.preventDefault()}
      onDrop={e=>{e.preventDefault();read(e.dataTransfer.files)}}>
      {progress?<div className="wl-row"><span role="status">本地读取中 · {progress}</span>
        <button className="wl-link" onClick={cancel}>取消导入</button></div>:
        <div className="wl-row">
          <input type="file" aria-label="导入临时样本" ref={input} multiple hidden accept={supportedFiles}
            onChange={e=>{read(e.target.files);e.target.value=''}}/>
          <button className="wl-outline" onClick={()=>input.current.click()}>批量导入</button>
          <button className="wl-link" aria-expanded={pasting} onClick={()=>patch({pasting:!pasting})}>{pasting?'收起输入':'粘贴文字'}</button>
          {!reference&&<select aria-label="新样本来源" value={origin} onChange={e=>patch({pasteOrigin:e.target.value})}>
            {origins.map(o=><option key={o}>{o}</option>)}
          </select>}
        </div>}
      <small>可拖入 Word、PDF、TXT、MD、RTF。新材料仅用于本次，不写入档案。</small>
      {pasting&&<div className="wl-source-paste">
        <textarea aria-label="临时样本正文" value={text} onChange={e=>patch({pasteText:e.target.value})}
          placeholder="每次粘贴一篇，保留分段。请先去掉隐私信息。"/>
        <div className="wl-row"><small className={text.length>maxLength?'wl-warn':''}>{text.length.toLocaleString()} / 100,000 字符</small>
          <button className="wl-primary" disabled={!!progress} onClick={paste}>添加到本次</button></div>
      </div>}
    </div>
    {!!issues.length&&<details open className="wl-warn">
      <summary>未导入 {issues.length} 份</summary>
      <div className="wl-source-errors">{issues.map((reason,i)=><div key={i}>{reason}</div>)}</div>
    </details>}
    {removed&&
      <div className="wl-row" role="status"><small>已移除「{removed.title}」</small>
        <button className="wl-link" disabled={!!progress} onClick={()=>onChange(removed.before)}>撤销移除</button>
      </div>}
    {!!list.length&&<>
      <div className="wl-row"><strong>已选 {picked.length} / {list.length} 份</strong>
        {list.length<=maxSelected&&picked.length<list.length?
          <button className="wl-link" disabled={!!progress} onClick={()=>select(list.map(s=>s.id))}>全选</button>:
          <button className="wl-link" disabled={!!progress||!picked.length} onClick={()=>select([])}>取消全选</button>}
      </div>
      <div className="wl-source-list">
        {list.map((s,i)=>{
          const checked=selected.includes(s.id)
          const local=i>=archive.length
          const meta=Object.hasOwn(metadata,s.id)?metadata[s.id]:{}
          const groupedHoldout=!meta.holdout&&reserved.has(meta.groupId)
          const open=opened===s.id
          return <div key={s.id} className="wl-source-item">
            <div className="wl-source-title">
              <label className="wl-check">
                <input type="checkbox" aria-label={'选择样本 '+s.title} checked={checked} disabled={!!progress}
                  onChange={()=>select(checked?selected.filter(id=>id!==s.id):[...selected,s.id])}/>
                <span>{checked&&<b>{numbers.get(s.id)||'本轮未纳入'} · </b>}{s.title}
                  <small>{local?'临时':'档案'} · {s.origin} · {s.text.length.toLocaleString()} 字符
                    {meta.groupId&&' · 组 '+meta.groupId}{meta.holdout&&' · 预留验证'}{groupedHoldout&&' · 同组预留'}</small>
                </span>
              </label>
              <button className="wl-link" aria-expanded={open}
                onClick={()=>setOpened(open?'':s.id)}>{open?'收起':'查看与设置'}</button>
            </div>
            {open&&<div className="wl-source-settings">
              <pre tabIndex={0}>{s.text}</pre>
              {local&&!reference&&<label>来源<select aria-label="临时样本来源" value={s.origin} disabled={!!progress}
                onChange={e=>onChange({temp:temp.map(t=>t.id===s.id?{...t,origin:e.target.value}:t)})}>
                {origins.map(o=><option key={o}>{o}</option>)}</select></label>}
              <label>版本分组<input type="text" aria-label="版本分组" value={meta.groupId||''} maxLength={32}
                placeholder="同一底稿的各版填相同组名" disabled={!!progress}
                onChange={e=>updateMeta(s.id,{groupId:e.target.value.trim()})}/></label>
              <label className="wl-check"><input type="checkbox" disabled={!!progress} checked={!!meta.holdout}
                onChange={e=>updateMeta(s.id,{holdout:e.target.checked})}/>预留验证</label>
              <small>{groupedHoldout?'同组已有预留稿，本篇也不参与分析。':'预留稿及同组版本均不参与分析，即使未选中预留稿。'}组名仅在本地使用。</small>
              {local&&<button className="wl-delete" disabled={!!progress} onClick={()=>remove(s.id)}>移除</button>}
            </div>}
          </div>
        })}
      </div>
      <small>未勾选的材料不参与分析。同一篇的多个版本请在「查看与设置」中分到同组。</small>
    </>}
  </section>
}
