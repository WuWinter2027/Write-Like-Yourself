import { prepareBatch } from './batch.js'
import { origins, validate } from './profile.js'

const { useEffect, useMemo, useState } = React

function selectedSamples(rows, profile, genre) {
  const added = []
  let chars = 0
  for (const row of rows) {
    if (!row.checked || row.status !== 'ready') continue
    added.push({ id: row.id, title: row.title.trim(), text: row.text, origin: row.origin, genre })
    chars += row.text.length
  }
  const remaining = Math.max(0, 100 - profile.samples.length)
  let warning = ''
  if (added.length > remaining) {
    warning = remaining
      ? '档案还能保存 ' + remaining + ' 份样本，请减少勾选数量。'
      : '档案已有 100 份样本。请先整理样本库，再导入新文件。'
  } else if (added.some(sample => !sample.title)) {
    warning = '请为勾选的样本补上标题。'
  } else if (added.length) {
    // Validate the actual serialized archive including other genres and rules.
    // Commit remains the parent's responsibility after the user confirms.
    try {
      validate({ ...profile, samples: [...profile.samples, ...added] })
    } catch {
      warning = '所选样本无法放入当前档案。请减少所选文件，或先整理已有样本。'
    }
  }
  return { added, chars, warning }
}

export function BatchImport({ files, profile, genre, initialOrigin, onCancel, onSave }) {
  const [rows, setRows] = useState(null)
  const [done, setDone] = useState(0)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    const existing = profile.samples.filter(s => s.genre === genre)
    const origin = origins.includes(initialOrigin) ? initialOrigin : origins[0]
    setDone(0)
    setRows(null)
    setError('')
    setExpanded('')
    prepareBatch(files, existing, {
      signal, onProgress: count => { if (!signal.aborted) setDone(count) }
    }).then(list => {
      if (!signal.aborted) setRows(list.map(row => ({
        ...row, origin, checked: row.status === 'ready'
      })))
    }).catch(err => {
      if (!signal.aborted) setError(err.message || '无法读取这批文件，请返回重试。')
    })
    return () => controller.abort()
  }, [files, profile.samples, genre, initialOrigin])

  const { added, chars, warning } = useMemo(
    () => selectedSamples(rows || [], profile, genre), [rows, profile, genre]
  )
  const ready = rows?.filter(row => row.status === 'ready') || []
  const duplicates = rows?.filter(row => row.status === 'duplicate').length || 0
  const common = ready.length && ready.every(row => row.origin === ready[0].origin) ? ready[0].origin : ''
  const update = (changes, id) => setRows(list => list.map(row =>
    row.status === 'ready' && (!id || row.id === id) ? { ...row, ...changes } : row
  ))
  const save = () => {
    if (added.length && !warning) onSave(added)
  }
  return <section className="wl-batch" aria-label="批量导入样本">
    <div className="wl-row wl-top">
      <h3>批量导入样本 · {genre}</h3>
      <button type="button" className="wl-link" onClick={onCancel}>取消导入</button>
    </div>
    {error ? <p role="alert" className="wl-warn">{error}</p> : !rows ?
      <div className="wl-batch-progress" role="status">
        正在本地读取 · {done} / {files.length}
        <progress value={done} max={files.length || 1} aria-label="读取进度"/>
      </div> : <>
      <div className="wl-batch-info">
        <strong>可导入 {ready.length} 份</strong>
        <span>重复 {duplicates} 份</span>
        <span className={rows.length > ready.length + duplicates ? 'wl-warn' : ''}>
          读取失败 {rows.length - ready.length - duplicates} 份
        </span>
      </div>
      {!!ready.length && <div className="wl-row wl-batch-controls">
        <label className="wl-check">
          <input type="checkbox" checked={added.length === ready.length}
            ref={el => { if (el) el.indeterminate = !!added.length && added.length < ready.length }}
            onChange={e => update({ checked: e.target.checked })}/>
          全选可导入文件
        </label>
        <label>统一设置来源
          <select aria-label="统一设置来源" value={common} onChange={e => update({ origin: e.target.value })}>
            <option value="" disabled>已分别设置</option>
            {origins.map(origin => <option key={origin}>{origin}</option>)}
          </select>
        </label>
      </div>}
      <div className="wl-batch-list" role="list" aria-label="待导入文件">
        {rows.map((row, i) => {
          const label = '第 ' + (i + 1) + ' 份样本'
          const open = expanded === row.id
          return <div className="wl-batch-item" key={row.id} role="listitem">
            {row.status !== 'ready' ? <div className="wl-batch-rejected">
              <strong className={row.status === 'error' ? 'wl-warn' : ''}>
                {row.status === 'error' ? '未导入' : '已跳过'}
              </strong>
              <div>{row.filename}<small>{row.detail}</small></div>
            </div> : <>
              <div className="wl-batch-line">
                <input type="checkbox" checked={row.checked} aria-label={'选择' + label}
                  onChange={e => update({ checked: e.target.checked }, row.id)}/>
                <input type="text" value={row.title} aria-label={label + '标题'}
                  aria-invalid={row.checked && !row.title.trim()} title={row.filename}
                  placeholder="样本标题" maxLength={100}
                  onChange={e => update({ title: e.target.value }, row.id)}/>
                <select value={row.origin} aria-label={label + '来源'}
                  onChange={e => update({ origin: e.target.value }, row.id)}>
                  {origins.map(origin => <option key={origin}>{origin}</option>)}
                </select>
                <small>{row.text.length.toLocaleString()} 字符</small>
                <button type="button" className="wl-link" aria-expanded={open}
                  aria-label={(open ? '收起' : '预览') + label} onClick={() => setExpanded(open ? '' : row.id)}>
                  {open ? '收起' : '预览'}
                </button>
              </div>
              {open && <div className="wl-batch-text">
                <small>原文件 · {row.filename}</small>
                <pre tabIndex={0}>{row.text}</pre>
              </div>}
            </>}
          </div>
        })}
      </div>
      {!ready.length && <p>没有可导入的文件。请检查上面的提示，返回后重新选择。</p>}
      {!!ready.length && <>
        <div className="wl-row wl-batch-save">
          <div aria-live="polite">
            <strong>已选 {added.length} 份 · {chars.toLocaleString()} 字符</strong>
            <small>标题默认取自文件名，可直接修改。保存后仅存入本地档案。</small>
          </div>
          <button type="button" className="wl-primary" disabled={!added.length || !!warning} onClick={save}>
            保存所选样本
          </button>
        </div>
        {warning && <div className="wl-warn" role="alert">{warning}</div>}
      </>}
    </>}
  </section>
}
