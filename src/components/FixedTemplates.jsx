import { useState } from 'react'
import { formatDuration } from '../utils'

export default function FixedTemplates({ templates, onApply, onAdd, onDelete }) {
  const [title, setTitle] = useState('')
  const [mode, setMode] = useState('stopwatch')
  const [minutes, setMinutes] = useState('')

  function submit(e) {
    e.preventDefault()
    if (!title.trim()) return
    onAdd({
      title: title.trim(),
      mode,
      planned_seconds: mode === 'countdown' && Number(minutes) > 0 ? Math.round(Number(minutes) * 60) : null,
    })
    setTitle('')
    setMinutes('')
  }

  return (
    <section className="fixed-panel">
      <div className="section-head">
        <h2>固定事项</h2>
        <p>预先设好常做的事，点击即加入清单并开始计时，不用临时设置。</p>
      </div>

      <div className="template-list">
        {templates.length === 0 && <div className="empty-hint">还没有固定事项，在下方添加一个吧。</div>}
        {templates.map((t) => (
          <div className="template-row" key={t.id}>
            <div className="template-info">
              <div className="template-title">{t.title}</div>
              <div className="template-meta">
                {t.mode === 'countdown' && t.planned_seconds
                  ? `倒计时 ${formatDuration(t.planned_seconds, true)}`
                  : '正计时'}
              </div>
            </div>
            <button className="btn-primary small" onClick={() => onApply(t)}>开始</button>
            <button className="icon-btn subtle" title="删除模板" onClick={() => onDelete(t.id)}>×</button>
          </div>
        ))}
      </div>

      <form className="template-form" onSubmit={submit}>
        <div className="field-label">添加固定事项</div>
        <div className="tpl-input-row">
          <input placeholder="例如：晨间阅读" value={title} onChange={(e) => setTitle(e.target.value)} />
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="stopwatch">正计时</option>
            <option value="countdown">倒计时</option>
          </select>
          {mode === 'countdown' && (
            <input className="mini-num" type="number" min="1" max="600" placeholder="分钟" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          )}
          <button type="submit" className="btn-outline" disabled={!title.trim()}>添加</button>
        </div>
      </form>
    </section>
  )
}
