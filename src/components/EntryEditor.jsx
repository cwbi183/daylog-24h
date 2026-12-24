import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { formatDuration, PRESET_MINUTES, stampDate } from '../utils'

function elapsedOf(session, now) {
  const start = new Date(session.started_at).getTime()
  const end = session.ended_at ? new Date(session.ended_at).getTime() : now
  return Math.max(0, (end - start) / 1000)
}

function TimerControls({ row, sessions, now, onUpdateLine, onStart, onStop, onDeleteSession, onCollapse }) {
  const [showPresets, setShowPresets] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [customMin, setCustomMin] = useState('')

  const mine = sessions.filter((s) => s.entry_id === row.id)
  const running = mine.find((s) => !s.ended_at)
  const ended = mine.filter((s) => s.ended_at)
  const total = mine.reduce((acc, s) => acc + elapsedOf(s, now), 0)
  const elapsed = running ? elapsedOf(running, now) : 0

  const isCountdown = running
    ? (running.mode === 'countdown' && !!running.planned_seconds)
    : row.timer_mode === 'countdown'
  const planned = running ? (running.planned_seconds || 0) : (row.target_seconds || 25 * 60)
  const remaining = isCountdown && planned ? Math.max(0, planned - elapsed) : null
  const progressPct = running && isCountdown && planned
    ? Math.max(0, Math.min(100, (remaining / planned) * 100))
    : 0
  const priorTotal = Math.max(0, total - elapsed)

  function switchToStopwatch() {
    onUpdateLine(row.localKey, { timer_mode: 'stopwatch', target_seconds: null })
    setShowPresets(false)
  }

  function switchToCountdown() {
    if (row.timer_mode !== 'countdown') {
      onUpdateLine(row.localKey, {
        timer_mode: 'countdown',
        target_seconds: row.target_seconds || 25 * 60,
      })
      setShowPresets(true)
    } else {
      setShowPresets((v) => !v)
    }
  }

  return (
    <div className={`timer-card ${running ? 'is-running' : ''}`}>
      <div className="timer-main">
        {/* 分段模式切换：正计时 | 倒计时 */}
        <div className="timer-seg" role="tablist" aria-label="计时模式">
          <button
            type="button"
            className={`seg-btn ${!isCountdown ? 'active' : ''}`}
            disabled={!!running}
            onClick={switchToStopwatch}
          >正计时</button>
          <button
            type="button"
            className={`seg-btn ${isCountdown ? 'active' : ''}`}
            disabled={!!running}
            onClick={switchToCountdown}
          >倒计时</button>
        </div>

        {/* 核心时钟读数区 */}
        <div className="timer-readout">
          {running ? (
            <>
              <span className={`live-badge ${isCountdown ? 'countdown' : 'stopwatch'}`}>
                {isCountdown ? '倒计时' : '正计时'}
              </span>
              <span className={`live-time ${remaining !== null && remaining === 0 ? 'timeup' : ''}`}>
                {remaining !== null ? formatDuration(remaining) : formatDuration(elapsed)}
              </span>
              {priorTotal > 0 && (
                <span className="timer-meta">此前 {formatDuration(priorTotal, true)}</span>
              )}
            </>
          ) : isCountdown ? (
            <>
              <button
                type="button"
                className="countdown-trigger"
                title="点击修改倒计时时长"
                onClick={() => setShowPresets((v) => !v)}
              >
                <span className="mode-tag">倒计时</span>
                <strong className="clock-face">{formatDuration(planned)}</strong>
                <span className="caret">{showPresets ? '▴' : '▾'}</span>
              </button>
              {total > 0 && (
                <button
                  type="button"
                  className="accum-pill"
                  title="点击查看/管理历史计时"
                  onClick={() => setShowHistory((v) => !v)}
                >
                  累计 {formatDuration(total, true)}
                  {ended.length > 0 && <span className="caret">{showHistory ? '▴' : '▾'}</span>}
                </button>
              )}
            </>
          ) : (
            <>
              <span className="mode-tag">正计时</span>
              <strong className="clock-face muted">{formatDuration(total)}</strong>
              {ended.length > 0 && (
                <button
                  type="button"
                  className="accum-pill"
                  title="点击查看/管理历史计时"
                  onClick={() => setShowHistory((v) => !v)}
                >
                  {ended.length}次 {showHistory ? '▴' : '▾'}
                </button>
              )}
            </>
          )}
        </div>

        {/* 右侧主操作按钮 + 单行收起 */}
        <div className="timer-right-actions">
          {running ? (
            <button type="button" className="btn-timer-action stop" onClick={() => onStop(running)}>
              ■ 结束
            </button>
          ) : (
            <button type="button" className="btn-timer-action start" onClick={() => onStart(row)}>
              ▶ 开始
            </button>
          )}
          <button
            type="button"
            className="timer-collapse-btn"
            title="收起计时面板"
            aria-label="收起计时面板"
            onClick={onCollapse}
          >▴</button>
        </div>
      </div>

      {/* 倒计时预设抽屉 */}
      {!running && showPresets && isCountdown && (
        <div className="timer-drawer">
          <span className="drawer-label">设定时长</span>
          <div className="preset-row">
            {PRESET_MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                className={`chip ${planned === m * 60 ? 'active' : ''}`}
                onClick={() => {
                  onUpdateLine(row.localKey, { timer_mode: 'countdown', target_seconds: m * 60 })
                  setShowPresets(false)
                }}
              >{m}分</button>
            ))}
            <div className="custom-min-wrap">
              <input
                className="mini-num compact"
                type="number"
                min="1"
                max="600"
                placeholder="自定义"
                value={customMin}
                onChange={(e) => setCustomMin(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && Number(customMin) > 0) {
                    onUpdateLine(row.localKey, { timer_mode: 'countdown', target_seconds: Math.round(Number(customMin) * 60) })
                    setCustomMin('')
                    setShowPresets(false)
                  }
                }}
              />
              <span>分</span>
            </div>
          </div>
        </div>
      )}

      {/* 历史计时记录抽屉（按需展开，不占默认高度） */}
      {showHistory && ended.length > 0 && (
        <div className="timer-drawer">
          <span className="drawer-label">历史记录</span>
          <div className="session-chips">
            {ended.slice(-6).map((s) => (
              <span key={s.id} className="session-chip">
                {formatDuration(elapsedOf(s, now), true)}
                <button type="button" title="删除这条计时" onClick={() => onDeleteSession(s.id)}>×</button>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 运行中倒计时底部细进度条 */}
      {running && isCountdown && planned > 0 && (
        <div className="timer-progress">
          <div className="timer-progress-bar" style={{ width: `${progressPct}%` }} />
        </div>
      )}
    </div>
  )
}

function LineRow({
  row, showHint, canDeleteEmpty, sessions, now, timerCollapsed, onToggleCollapse,
  isDragging, isDragOver, onDragStart, onDragOver, onDrop, onDragEnd,
  registerInput, onFocus, onLineChange, onFlushLine, onKeyDown,
  onUpdateLine, onDeleteLine, onStart, onStop, onDeleteSession, onToast,
}) {
  const isTodo = row.kind === 'todo'
  const inputRef = useRef(null)

  const mine = isTodo && row.timed ? sessions.filter((s) => s.entry_id === row.id) : []
  const running = mine.find((s) => !s.ended_at)
  const total = mine.reduce((acc, s) => acc + elapsedOf(s, now), 0)
  const elapsed = running ? elapsedOf(running, now) : 0
  const isCountdown = running
    ? (running.mode === 'countdown' && !!running.planned_seconds)
    : row.timer_mode === 'countdown'
  const planned = running ? (running.planned_seconds || 0) : (row.target_seconds || 25 * 60)
  const collapsedLabel = running
    ? (isCountdown ? `剩 ${formatDuration(Math.max(0, planned - elapsed))}` : formatDuration(elapsed))
    : total > 0
      ? formatDuration(total, true)
      : (isCountdown ? `${Math.round(planned / 60)}分` : '计时')

  const syncTextareaHeight = useCallback(() => {
    const el = inputRef.current
    if (!el) return
    // 元素处于 display:none 隐藏态（例如移动端切到"24小时"页）时 scrollHeight 为 0，
    // 绝不能把高度写死为 0px，否则切回"记录"页时文字会全部被裁掉看不见
    if (el.offsetParent === null) return
    el.style.height = 'auto'
    if (el.scrollHeight > 0) {
      el.style.height = `${el.scrollHeight}px`
    } else {
      el.style.height = ''
    }
  }, [])

  useEffect(() => {
    registerInput(row.localKey, inputRef.current)
    return () => registerInput(row.localKey, null)
  }, [row.localKey, registerInput])

  useLayoutEffect(() => {
    syncTextareaHeight()
  }, [row.content, isTodo, row.timed, syncTextareaHeight])

  // 监听宽度/显隐变化（切回记录页、窗口缩放），自动重新撑开文本高度
  useEffect(() => {
    const el = inputRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let rafId = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => syncTextareaHeight())
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }, [syncTextareaHeight])

  function toggleKind() {
    if (isTodo) {
      onUpdateLine(row.localKey, { kind: 'text', timed: false })
      onToast('已转回普通日记行')
    } else {
      onUpdateLine(row.localKey, { kind: 'todo', done: false })
      onToast('已把这一行变成待办')
    }
  }

  return (
    <div
      className={`line-row ${isTodo ? 'is-todo' : 'is-text'} ${isTodo && row.done ? 'is-done' : ''} ${row.timed ? 'is-timed' : ''} ${isDragging ? 'dragging' : ''} ${isDragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => onDragOver(e, row.localKey)}
      onDrop={(e) => onDrop(e, row.localKey)}
    >
      <span
        className="drag-handle"
        draggable
        title="拖拽调整顺序（也可按 Option/Alt + ↑/↓）"
        onDragStart={(e) => onDragStart(e, row.localKey)}
        onDragEnd={onDragEnd}
      >⋮⋮</span>
      {isTodo && (
        <div className="line-gutter">
          <button
            className="check-btn"
            aria-label={row.done ? '取消完成' : '标记完成'}
            title={row.done ? '取消完成' : '打勾完成'}
            onClick={() => onUpdateLine(row.localKey, { done: !row.done })}
          >
            {row.done ? '✓' : ''}
          </button>
        </div>
      )}

      <div className="line-body">
        <textarea
          ref={inputRef}
          className="line-input"
          rows={1}
          value={row.content}
          placeholder={isTodo ? '待办内容…' : (showHint ? '写点什么…回车换一行；输入 "- " 或点右侧「转待办」变成待办' : '')}
          onFocus={onFocus}
          onChange={(e) => onLineChange(row.localKey, e.target.value)}
          onBlur={() => onFlushLine(row.localKey)}
          onKeyDown={(e) => onKeyDown(e, row)}
          spellCheck={false}
        />
        {isTodo && row.timed && !timerCollapsed && (
          <TimerControls
            row={row}
            sessions={sessions}
            now={now}
            onUpdateLine={onUpdateLine}
            onStart={onStart}
            onStop={onStop}
            onDeleteSession={onDeleteSession}
            onCollapse={() => onToggleCollapse(row.localKey, true)}
          />
        )}
      </div>

      <div className="line-side">
        {!isTodo && (
          <button
            className="line-convert"
            title="把这一行变成待办"
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleKind}
          >转待办</button>
        )}
        {isTodo && (
          <>
            {row.timed && timerCollapsed && (
              <button
                type="button"
                className={`collapsed-timer-pill ${running ? 'running' : ''}`}
                title="点击展开计时面板"
                onClick={() => onToggleCollapse(row.localKey, false)}
              >
                {running && <span className="mini-pulse" />}
                <span>{collapsedLabel}</span>
                <span className="caret">▾</span>
              </button>
            )}
            <button
              className={`icon-btn ${row.timed ? 'active' : ''}`}
              title={row.timed ? '关闭时间管理（仅记录）' : '开启时间管理'}
              onClick={() => {
                const nextTimed = !row.timed
                if (nextTimed) onToggleCollapse(row.localKey, false)
                onUpdateLine(row.localKey, { timed: nextTimed, timer_mode: row.timer_mode || 'stopwatch' })
              }}
            >⏱</button>
            <button className="icon-btn convert-back" title="转回普通日记行" onClick={toggleKind}>↩</button>
          </>
        )}
        {(isTodo || row.content || canDeleteEmpty) && (
          <button className="icon-btn subtle" title="删除这一行" onClick={() => onDeleteLine(row.localKey)}>×</button>
        )}
      </div>

    </div>
  )
}

export default function EntryEditor({
  date, rows, sessions, now, autoFocusTarget, onAutoFocusDone,
  yesterdayPendingTodos = [], onCarryOverYesterday, onDismissCarryOver,
  onLineChange, onFlushLine, onInsertLine, onMergeLine, onMoveLine, onReorderLine,
  onUpdateLine, onDeleteLine, onStartTimer, onStopTimer, onDeleteSession,
}) {
  const [focusTarget, setFocusTarget] = useState(null) // { key: string, cursorPos?: number, selectAll?: boolean, scrollIntoView?: boolean }
  const [collapsedTimers, setCollapsedTimers] = useState(() => new Set())
  const [dragKey, setDragKey] = useState(null)
  const [dragOverKey, setDragOverKey] = useState(null)
  const [notice, setNotice] = useState('')
  const activeKeyRef = useRef(null)
  const inputRefs = useRef(new Map())
  const noticeTimerRef = useRef(null)

  const registerInput = useCallback((key, el) => {
    if (el) inputRefs.current.set(key, el)
    else inputRefs.current.delete(key)
  }, [])

  const timedRows = rows.filter((r) => r.kind === 'todo' && r.timed)
  const hasExpandedTimer = timedRows.some((r) => !collapsedTimers.has(r.localKey))

  const toggleRowCollapse = useCallback((localKey, shouldCollapse) => {
    setCollapsedTimers((prev) => {
      const next = new Set(prev)
      if (shouldCollapse) next.add(localKey)
      else next.delete(localKey)
      return next
    })
  }, [])

  function toggleAllTimers() {
    if (hasExpandedTimer) {
      setCollapsedTimers(new Set(timedRows.map((r) => r.localKey)))
    } else {
      setCollapsedTimers(new Set())
    }
  }

  useEffect(() => {
    if (!autoFocusTarget?.key) return
    setFocusTarget(autoFocusTarget)
    onAutoFocusDone?.()
  }, [autoFocusTarget, onAutoFocusDone])
  useEffect(() => {
    if (!focusTarget) return
    const el = inputRefs.current.get(focusTarget.key)
    if (el) {
      if (focusTarget.scrollIntoView) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      el.focus()
      if (focusTarget.selectAll) {
        el.select()
      } else if (typeof focusTarget.cursorPos === 'number') {
        const pos = Math.min(focusTarget.cursorPos, el.value.length)
        el.setSelectionRange(pos, pos)
      }
      setFocusTarget(null)
    }
  }, [focusTarget, rows])

  function showNotice(msg) {
    setNotice(msg)
    clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => setNotice(''), 2200)
  }

  function handleKeyDown(e, row) {
    // 输入法组字过程中的按键（含部分浏览器上 keyCode=229 的那个"回车"）不当作换行处理
    const composing = e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229
    const el = e.currentTarget
    const idx = rows.findIndex((r) => r.localKey === row.localKey)

    if (e.key === 'Enter' && !e.shiftKey && !composing) {
      e.preventDefault()
      const pos = el.selectionStart ?? row.content.length
      const before = row.content.slice(0, pos)
      const after = row.content.slice(pos)
      onInsertLine(row.localKey, after, before).then((newKey) => setFocusTarget({ key: newKey, cursorPos: 0 }))
    } else if (e.key === 'Backspace' && !composing && el.selectionStart === 0 && el.selectionEnd === 0) {
      if (!row.content && rows.length > 1) {
        e.preventDefault()
        const neighbor = rows[idx - 1] || rows[idx + 1]
        onDeleteLine(row.localKey)
        if (neighbor) {
          setFocusTarget({
            key: neighbor.localKey,
            cursorPos: idx > 0 ? neighbor.content.length : 0,
          })
        }
      } else if (idx > 0 && onMergeLine) {
        e.preventDefault()
        onMergeLine(row.localKey).then((res) => {
          if (res) setFocusTarget(res)
        })
      }
    } else if (e.key === 'ArrowUp' && e.altKey && !composing) {
      e.preventDefault()
      if (onMoveLine?.(row.localKey, -1)) {
        setFocusTarget({ key: row.localKey, cursorPos: el.selectionStart ?? 0 })
      }
    } else if (e.key === 'ArrowDown' && e.altKey && !composing) {
      e.preventDefault()
      if (onMoveLine?.(row.localKey, 1)) {
        setFocusTarget({ key: row.localKey, cursorPos: el.selectionStart ?? 0 })
      }
    } else if (e.key === 'ArrowUp' && !composing && idx > 0) {
      const beforeCaret = row.content.slice(0, el.selectionStart ?? 0)
      if (!beforeCaret.includes('\n')) {
        e.preventDefault()
        const prev = rows[idx - 1]
        setFocusTarget({ key: prev.localKey, cursorPos: prev.content.length })
      }
    } else if (e.key === 'ArrowDown' && !composing && idx < rows.length - 1) {
      const afterCaret = row.content.slice(el.selectionEnd ?? row.content.length)
      if (!afterCaret.includes('\n')) {
        e.preventDefault()
        const next = rows[idx + 1]
        setFocusTarget({ key: next.localKey, cursorPos: 0 })
      }
    }
  }

  function handleDragStart(e, localKey) {
    setDragKey(localKey)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', localKey)
  }

  function handleDragOver(e, localKey) {
    if (!dragKey || dragKey === localKey) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverKey !== localKey) setDragOverKey(localKey)
  }

  function handleDrop(e, targetKey) {
    e.preventDefault()
    const from = dragKey || e.dataTransfer.getData('text/plain')
    if (from && targetKey && from !== targetKey) {
      onReorderLine?.(from, targetKey)
    }
    setDragKey(null)
    setDragOverKey(null)
  }

  function handleDragEnd() {
    setDragKey(null)
    setDragOverKey(null)
  }

  function addLineAtEnd() {
    onInsertLine(rows.length ? rows[rows.length - 1].localKey : null, '').then((newKey) => setFocusTarget({ key: newKey, cursorPos: 0 }))
  }

  return (
    <section className="editor-panel">
      <div className="panel-header editor-header">
        <div className="editor-title">
          <div className="editor-heading-row">
            <h2>日程本</h2>
            {date && <span className="date-stamp">{stampDate(date)}</span>}
          </div>
          <span>随手记录 · 输入「- 」或点「转待办」变成清单</span>
        </div>
        {timedRows.length > 0 && (
          <div className="header-actions">
            <button
              className="text-btn subtle-action"
              onClick={toggleAllTimers}
              title={hasExpandedTimer ? '一键收起所有计时面板' : '一键展开所有计时面板'}
            >
              {hasExpandedTimer ? '▴ 收起计时' : '▾ 展开计时'}
            </button>
          </div>
        )}
      </div>

      {yesterdayPendingTodos.length > 0 && (
        <div className="carry-banner">
          <span>昨日还有 <strong>{yesterdayPendingTodos.length}</strong> 项未完成待办</span>
          <div className="carry-actions">
            <button type="button" className="carry-btn primary" onClick={onCarryOverYesterday}>一键移到今天</button>
            <button type="button" className="carry-btn" onClick={onDismissCarryOver}>忽略</button>
          </div>
        </div>
      )}

      <div
        className="line-list"
        onClick={(e) => {
          if (e.target !== e.currentTarget) return
          const last = rows[rows.length - 1]
          if (last && !String(last.content || '').trim()) inputRefs.current.get(last.localKey)?.focus()
          else addLineAtEnd()
        }}
      >
        {rows.map((row) => (
          <LineRow
            key={row.localKey}
            row={row}
            showHint={rows.length === 1}
            canDeleteEmpty={rows.length > 1}
            sessions={sessions}
            now={now}
            timerCollapsed={collapsedTimers.has(row.localKey)}
            onToggleCollapse={toggleRowCollapse}
            isDragging={dragKey === row.localKey}
            isDragOver={dragOverKey === row.localKey}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onDragEnd={handleDragEnd}
            registerInput={registerInput}
            onFocus={() => { activeKeyRef.current = row.localKey }}
            onLineChange={onLineChange}
            onFlushLine={onFlushLine}
            onKeyDown={handleKeyDown}
            onUpdateLine={onUpdateLine}
            onDeleteLine={onDeleteLine}
            onStart={onStartTimer}
            onStop={onStopTimer}
            onDeleteSession={onDeleteSession}
            onToast={showNotice}
          />
        ))}
        {rows.length === 0 && (
          <div className="empty-hint">从第一行开始写吧。<br />悬停某行点右侧「转待办」，就能把它变成可打勾的待办。</div>
        )}
      </div>

      <button className="add-line-btn" onClick={addLineAtEnd}>+ 新的一行</button>
      <div className="todo-tip">待办右侧点 ⏱ 开启时间管理；拖拽左侧 ⋮⋮ 或按 Option/Alt + ↑/↓ 可调整顺序。</div>
      {notice && <div className="inline-notice">{notice}</div>}
    </section>
  )
}
