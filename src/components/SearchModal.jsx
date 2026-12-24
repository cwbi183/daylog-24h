import { useEffect, useMemo, useRef, useState } from 'react'
import { prettyDate } from '../utils'

function highlightParts(text, query) {
  const q = query.trim()
  if (!q) return [text]
  const lower = text.toLowerCase()
  const needle = q.toLowerCase()
  const parts = []
  let idx = 0
  while (idx < text.length) {
    const found = lower.indexOf(needle, idx)
    if (found < 0) {
      parts.push(text.slice(idx))
      break
    }
    if (found > idx) parts.push(text.slice(idx, found))
    parts.push({ match: text.slice(found, found + q.length) })
    idx = found + q.length
  }
  return parts
}

export default function SearchModal({ open, entries, onClose, onSelect }) {
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState('all') // 'all' | 'todo' | 'text'
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setKindFilter('all')
    const t = setTimeout(() => inputRef.current?.focus(), 20)
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  const results = useMemo(() => {
    if (!open) return []
    const q = query.trim().toLowerCase()
    return entries
      .filter((e) => {
        const content = String(e.content || '').trim()
        if (!content) return false
        if (kindFilter === 'todo' && e.kind !== 'todo') return false
        if (kindFilter === 'text' && e.kind !== 'text') return false
        if (!q) return true
        return content.toLowerCase().includes(q) || String(e.entry_date || '').includes(q)
      })
      .sort((a, b) => String(b.entry_date || '').localeCompare(String(a.entry_date || '')) || (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .slice(0, 60)
  }, [open, entries, query, kindFilter])

  if (!open) return null

  return (
    <div className="search-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="search-modal" role="dialog" aria-modal="true" aria-label="全局搜索">
        <div className="search-input-row">
          <span className="search-icon">⌕</span>
          <input
            ref={inputRef}
            className="search-input"
            placeholder="搜索历史日记、待办或日期（如 2026-12-23）…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="search-clear" onClick={() => setQuery('')}>×</button>
          )}
          <button type="button" className="search-esc" onClick={onClose}>ESC</button>
        </div>

        <div className="search-filters">
          <button type="button" className={kindFilter === 'all' ? 'active' : ''} onClick={() => setKindFilter('all')}>全部</button>
          <button type="button" className={kindFilter === 'todo' ? 'active' : ''} onClick={() => setKindFilter('todo')}>待办</button>
          <button type="button" className={kindFilter === 'text' ? 'active' : ''} onClick={() => setKindFilter('text')}>日记</button>
          <span className="search-count">{results.length} 条记录</span>
        </div>

        <div className="search-results">
          {results.length === 0 ? (
            <div className="search-empty">{query.trim() ? '没有找到匹配的记录' : '输入关键词搜索你的日记和待办'}</div>
          ) : (
            results.map((e) => (
              <button
                key={e.localKey}
                type="button"
                className="search-result-item"
                onClick={() => { onSelect(e); onClose() }}
              >
                <div className="sr-meta">
                  <span className={`sr-badge ${e.kind === 'todo' ? (e.done ? 'done' : 'todo') : 'text'}`}>
                    {e.kind === 'todo' ? (e.done ? '✓ 已完成' : '□ 待办') : '✎ 日记'}
                  </span>
                  <span className="sr-date">{prettyDate(e.entry_date)} · {e.entry_date}</span>
                </div>
                <div className="sr-content">
                  {highlightParts(String(e.content || ''), query).map((part, i) =>
                    typeof part === 'string' ? <span key={i}>{part}</span> : <mark key={i}>{part.match}</mark>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
