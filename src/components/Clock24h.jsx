import { useMemo, useState } from 'react'
import {
  clipSessionToDate,
  colorFor,
  computeStreak,
  dayProgress,
  describeArc,
  formatClock,
  formatDuration,
  localDateKey,
  monthRangeInfo,
  polarPoint,
  weekRangeKeys,
} from '../utils'

const SIZE = 320
const CX = SIZE / 2
const CY = SIZE / 2
const RING_R = 104
const RING_WIDTH = 34
const INNER_R = 80
const MAJOR_HOURS = [0, 3, 6, 9, 12, 15, 18, 21]
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']

function defaultManualRange(nowMs) {
  const end = new Date(nowMs)
  const start = new Date(nowMs - 30 * 60000)
  const fmt = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const s = fmt(start)
  const e = fmt(end)
  return s < e ? { start: s, end: e } : { start: '09:00', end: '09:30' }
}

export default function Clock24h({
  date, entries, sessions, now,
  onSelectDate, onDeleteSession, onAddManualSession, onUpdateSessionRange,
}) {
  const [view, setView] = useState('day') // 'day' | 'week' | 'month'
  const [activeSegment, setActiveSegment] = useState(null)
  const [highlightTitle, setHighlightTitle] = useState(null)
  const [expandedTitle, setExpandedTitle] = useState(null)

  // 手动补录计时表单状态
  const [manualOpen, setManualOpen] = useState(false)
  const [manualTitle, setManualTitle] = useState('')
  const [manualStart, setManualStart] = useState(() => defaultManualRange(Date.now()).start)
  const [manualEnd, setManualEnd] = useState(() => defaultManualRange(Date.now()).end)

  // 修改已有计时起止时间状态
  const [editingSeg, setEditingSeg] = useState(null) // { id, start, end, title }

  const entryTitleById = useMemo(
    () => new Map(
      entries
        .filter((e) => e.id && String(e.content || '').trim())
        .map((e) => [String(e.id), String(e.content).trim()])
    ),
    [entries]
  )

  const resolveTitle = (s) => (s.entry_id && entryTitleById.get(String(s.entry_id))) || s.title || '未命名事项'

  const progress = useMemo(() => dayProgress(date, now), [date, now])
  const streak = useMemo(() => computeStreak(entries, sessions), [entries, sessions])

  // ---------- 今日数据 ----------
  const { segments, totalSeconds, byTitle } = useMemo(() => {
    const segs = []
    const titleMap = new Map()
    let total = 0
    for (const s of sessions) {
      const clipped = clipSessionToDate(s, date, now)
      if (!clipped) continue
      const title = resolveTitle(s)
      titleMap.set(title, (titleMap.get(title) || 0) + clipped.seconds)
      total += clipped.seconds
      const minSpan = 0.003
      const endRatio = Math.min(1, Math.max(clipped.endRatio, clipped.startRatio + minSpan))
      segs.push({
        id: s.id,
        title,
        color: colorFor(title),
        running: !s.ended_at,
        ...clipped,
        visualEndRatio: endRatio,
      })
    }
    const ranking = [...titleMap.entries()].sort((a, b) => b[1] - a[1])
    return { segments: segs, totalSeconds: total, byTitle: ranking }
  }, [sessions, entryTitleById, date, now])

  // ---------- 本周数据 ----------
  const weekStats = useMemo(() => {
    if (view !== 'week') return null
    const keys = weekRangeKeys(date)
    const keySet = new Set(keys)
    const perDay = keys.map((k, idx) => ({ key: k, label: `周${WEEK_LABELS[idx]}`, dayNum: Number(k.slice(8)), seconds: 0 }))
    const titleMap = new Map()
    let total = 0
    for (const s of sessions) {
      for (const day of perDay) {
        const c = clipSessionToDate(s, day.key, now)
        if (!c) continue
        day.seconds += c.seconds
        total += c.seconds
        const title = resolveTitle(s)
        titleMap.set(title, (titleMap.get(title) || 0) + c.seconds)
      }
    }
    const weekEntries = entries.filter((e) => keySet.has(e.entry_date))
    const todoCount = weekEntries.filter((e) => e.kind === 'todo').length
    const doneCount = weekEntries.filter((e) => e.kind === 'todo' && e.done).length
    const maxSec = Math.max(1800, ...perDay.map((d) => d.seconds))
    const ranking = [...titleMap.entries()].sort((a, b) => b[1] - a[1])
    return { keys, perDay, maxSec, total, todoCount, doneCount, ranking }
  }, [view, date, entries, sessions, entryTitleById, now])

  // ---------- 本月数据 ----------
  const monthStats = useMemo(() => {
    if (view !== 'month') return null
    const info = monthRangeInfo(date)
    const keySet = new Set(info.keys)
    const perDay = info.keys.map((k) => ({ key: k, dayNum: Number(k.slice(8)), seconds: 0 }))
    const titleMap = new Map()
    let total = 0
    for (const s of sessions) {
      for (const day of perDay) {
        const c = clipSessionToDate(s, day.key, now)
        if (!c) continue
        day.seconds += c.seconds
        total += c.seconds
        const title = resolveTitle(s)
        titleMap.set(title, (titleMap.get(title) || 0) + c.seconds)
      }
    }
    const activeSet = new Set(perDay.filter((d) => d.seconds > 0).map((d) => d.key))
    const monthEntries = entries.filter((e) => keySet.has(e.entry_date))
    for (const e of monthEntries) {
      if (String(e.content || '').trim() || e.kind === 'todo') activeSet.add(e.entry_date)
    }
    const todoCount = monthEntries.filter((e) => e.kind === 'todo').length
    const doneCount = monthEntries.filter((e) => e.kind === 'todo' && e.done).length
    const maxSec = Math.max(1800, ...perDay.map((d) => d.seconds))
    const ranking = [...titleMap.entries()].sort((a, b) => b[1] - a[1])
    return { ...info, perDay, maxSec, total, activeDays: activeSet.size, todoCount, doneCount, ranking }
  }, [view, date, entries, sessions, entryTitleById, now])

  const dayEntries = entries.filter((e) => e.entry_date === date)
  const todoCount = dayEntries.filter((e) => e.kind === 'todo').length
  const doneCount = dayEntries.filter((e) => e.kind === 'todo' && e.done).length
  const pureRecord = todoCount - dayEntries.filter((e) => e.kind === 'todo' && e.timed).length
  const noteChars = dayEntries
    .filter((e) => e.kind === 'text' || e.kind === 'note')
    .reduce((acc, e) => acc + (e.content?.length || 0), 0)

  const elapsedPct = Math.round(progress.ratio * 1000) / 10
  const handInner = polarPoint(CX, CY, INNER_R, progress.ratio)
  const handOuter = polarPoint(CX, CY, RING_R + RING_WIDTH / 2 + 5, progress.ratio)

  const elapsedWedgePath = useMemo(() => {
    if (progress.ratio <= 0.001 || progress.ratio >= 0.9999) return ''
    const start = polarPoint(CX, CY, INNER_R - 2, 0)
    const end = polarPoint(CX, CY, INNER_R - 2, progress.ratio)
    const largeArc = progress.ratio > 0.5 ? 1 : 0
    return `M ${CX} ${CY} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${INNER_R - 2} ${INNER_R - 2} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`
  }, [progress.ratio])

  function openManualForm() {
    if (!manualOpen) {
      const def = defaultManualRange(now)
      setManualStart(def.start)
      setManualEnd(def.end)
    }
    setManualOpen((v) => !v)
  }

  async function submitManual(e) {
    e.preventDefault()
    if (!onAddManualSession) return
    const ok = await onAddManualSession({
      dateKey: date,
      title: manualTitle,
      startHHMM: manualStart,
      endHHMM: manualEnd,
    })
    if (ok) {
      setManualTitle('')
      setManualOpen(false)
    }
  }

  async function saveEditedSession(e) {
    e.preventDefault()
    if (!editingSeg || !onUpdateSessionRange) return
    const ok = await onUpdateSessionRange(editingSeg.id, {
      dateKey: date,
      startHHMM: editingSeg.start,
      endHHMM: editingSeg.end,
      title: editingSeg.title,
    })
    if (ok) setEditingSeg(null)
  }

  function heatLevel(sec, maxSec) {
    if (sec <= 0) return 0
    const r = sec / maxSec
    if (r < 0.25) return 1
    if (r < 0.5) return 2
    if (r < 0.78) return 3
    return 4
  }

  const todayKey = localDateKey()

  return (
    <section className="stats-panel">
      <div className="stats-head">
        <h2>{view === 'day' ? '24小时时钟' : view === 'week' ? '本周复盘' : '本月复盘'}</h2>
        <div className="view-seg" role="tablist" aria-label="统计周期">
          <button type="button" className={view === 'day' ? 'active' : ''} onClick={() => setView('day')}>今日</button>
          <button type="button" className={view === 'week' ? 'active' : ''} onClick={() => setView('week')}>本周</button>
          <button type="button" className={view === 'month' ? 'active' : ''} onClick={() => setView('month')}>本月</button>
        </div>
      </div>

      {view === 'day' && (
        <>
          <div className="stat-cards">
            <div className="stat-card accent">
              <div className="stat-label">已计时</div>
              <div className="stat-value">{formatDuration(totalSeconds, true)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">完成事项</div>
              <div className="stat-value">{doneCount}<small>/{todoCount}</small></div>
            </div>
            <div className="stat-card">
              <div className="stat-label">纯记录</div>
              <div className="stat-value">{pureRecord}<small>项</small></div>
            </div>
            {noteChars > 0 && (
              <div className="stat-card">
                <div className="stat-label">日记</div>
                <div className="stat-value">{noteChars}<small>字</small></div>
              </div>
            )}
          </div>

          <div className="clock-wrap" onMouseLeave={() => setActiveSegment(null)}>
            <svg
              className="clock-svg"
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              role="img"
              aria-label={`24小时进度时钟，已过 ${elapsedPct}%`}
            >
              <circle cx={CX} cy={CY} r={RING_R} fill="none" stroke="var(--dial-track)" strokeWidth={RING_WIDTH} />

              {progress.ratio >= 0.9999 ? (
                <circle cx={CX} cy={CY} r={RING_R} fill="none" stroke="var(--dial-elapsed)" strokeWidth={RING_WIDTH} />
              ) : progress.ratio > 0.001 && (
                <>
                  <path d={describeArc(CX, CY, RING_R, 0, progress.ratio)} fill="none" stroke="var(--dial-elapsed)" strokeWidth={RING_WIDTH} />
                  <path d={describeArc(CX, CY, RING_R + RING_WIDTH / 2 - 1.5, 0, progress.ratio)} fill="none" stroke="var(--dial-rim)" strokeWidth={2.4} />
                </>
              )}

              {Array.from({ length: 24 }, (_, h) => {
                const isMajor = h % 3 === 0
                const r1 = RING_R + RING_WIDTH / 2 + (isMajor ? 2 : 4)
                const r2 = RING_R + RING_WIDTH / 2 + (isMajor ? 10 : 7)
                const p1 = polarPoint(CX, CY, r1, h / 24)
                const p2 = polarPoint(CX, CY, r2, h / 24)
                return (
                  <line
                    key={h}
                    x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                    stroke={isMajor ? '#b8b0a2' : '#dad3c7'}
                    strokeWidth={isMajor ? 1.5 : 1}
                    strokeLinecap="round"
                  />
                )
              })}
              {MAJOR_HOURS.map((h) => {
                const pt = polarPoint(CX, CY, RING_R + RING_WIDTH / 2 + 21, h / 24)
                return (
                  <text key={h} x={pt.x} y={pt.y} textAnchor="middle" dominantBaseline="central" className="clock-hour-label">
                    {String(h).padStart(2, '0')}
                  </text>
                )
              })}

              {segments.map((seg) => {
                const isActive = activeSegment?.id === seg.id
                const isHighlighted = highlightTitle === seg.title
                const dimmed = (activeSegment && !isActive) || (highlightTitle && !isHighlighted)
                return (
                  <path
                    key={`${seg.id}-${seg.startMs}`}
                    d={describeArc(CX, CY, RING_R, seg.startRatio, seg.visualEndRatio)}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={isActive || isHighlighted ? RING_WIDTH : RING_WIDTH - 6}
                    opacity={dimmed ? 0.35 : 0.95}
                    className={`clock-seg ${seg.running ? 'running' : ''}`}
                    onMouseEnter={() => setActiveSegment(seg)}
                    onClick={() => setActiveSegment((prev) => (prev?.id === seg.id ? null : seg))}
                  >
                    <title>{`${seg.title} · ${seg.startLabel}–${seg.endLabel} · ${formatDuration(seg.seconds, true)}`}</title>
                  </path>
                )
              })}

              <circle cx={CX} cy={CY} r={INNER_R} fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
              {progress.ratio >= 0.9999 ? (
                <circle cx={CX} cy={CY} r={INNER_R - 2} fill="var(--dial-wedge)" />
              ) : elapsedWedgePath && (
                <path d={elapsedWedgePath} fill="var(--dial-wedge)" />
              )}

              {progress.status === 'today' && (
                <g className="clock-hand">
                  <line x1={handInner.x} y1={handInner.y} x2={handOuter.x} y2={handOuter.y} stroke="var(--ink)" strokeWidth="1.8" strokeLinecap="round" />
                  <circle cx={handOuter.x} cy={handOuter.y} r="3.8" fill="var(--accent)" stroke="var(--surface)" strokeWidth="1.5" />
                </g>
              )}
            </svg>

            <div className="clock-center">
              {activeSegment ? (
                <>
                  <span className="clock-tag">
                    <i style={{ background: activeSegment.color }} />
                    {activeSegment.running ? '计时中' : '已计时'}
                  </span>
                  <strong className="clock-seg-title">{activeSegment.title}</strong>
                  <span className="clock-sub">{activeSegment.startLabel}–{activeSegment.endLabel}</span>
                  <span className="clock-dur">{formatDuration(activeSegment.seconds, true)}</span>
                </>
              ) : progress.status === 'today' ? (
                <>
                  <span className="clock-tag">今日已过</span>
                  <strong className="clock-pct">{elapsedPct.toFixed(1)}<small>%</small></strong>
                  <span className="clock-sub">{formatClock(now)}</span>
                  <span className="clock-rem">剩 {formatDuration(progress.remainingSeconds, true)}</span>
                </>
              ) : progress.status === 'past' ? (
                <>
                  <span className="clock-tag">当日已结束</span>
                  <strong className="clock-pct">100<small>%</small></strong>
                  <span className="clock-rem">共计时 {formatDuration(totalSeconds, true)}</span>
                </>
              ) : (
                <>
                  <span className="clock-tag">尚未到来</span>
                  <strong className="clock-pct">0<small>%</small></strong>
                  <span className="clock-rem">完整 24 小时</span>
                </>
              )}
            </div>
          </div>

          <div className="clock-legend">
            <span><i style={{ background: 'var(--dial-elapsed)' }} />已过时间（{formatDuration(progress.elapsedSeconds, true)}）</span>
            <span><i style={{ background: 'var(--dial-track)' }} />剩余（{formatDuration(progress.remainingSeconds, true)}）</span>
            {segments.length > 0 && <span><i style={{ background: 'var(--accent)' }} />计时色块</span>}
          </div>

          <div className="ranking">
            <div className="ranking-head">
              <h3>事项时长</h3>
              {onAddManualSession && (
                <button type="button" className="text-btn small" onClick={openManualForm}>
                  {manualOpen ? '收起补录' : '+ 补录计时'}
                </button>
              )}
            </div>

            {manualOpen && (
              <form className="manual-session-form" onSubmit={submitManual}>
                <input
                  className="manual-title"
                  placeholder="补录什么事项？（如：阅读、复盘）"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                />
                <div className="manual-time-row">
                  <input type="time" value={manualStart} onChange={(e) => setManualStart(e.target.value)} required />
                  <span>至</span>
                  <input type="time" value={manualEnd} onChange={(e) => setManualEnd(e.target.value)} required />
                  <button type="submit" className="btn-primary small">添加</button>
                </div>
              </form>
            )}

            {byTitle.length === 0 ? (
              <div className="rank-empty">当天暂无计时，点击上方「随手专注」或「+ 补录计时」开始记录</div>
            ) : (
              byTitle.map(([title, sec]) => {
                const titleSegs = segments.filter((s) => s.title === title)
                const isExpanded = expandedTitle === title
                return (
                  <div key={title} className="rank-group">
                    <div
                      className={`rank-row ${highlightTitle === title || isExpanded ? 'active' : ''}`}
                      onMouseEnter={() => setHighlightTitle(title)}
                      onMouseLeave={() => setHighlightTitle(null)}
                      onClick={() => { setExpandedTitle((prev) => (prev === title ? null : title)); setEditingSeg(null) }}
                      title="点击展开，可修正起止时间或删除记录"
                    >
                      <span className="rank-dot" style={{ background: colorFor(title) }} />
                      <span className="rank-title">{title}</span>
                      <span className="rank-val">{formatDuration(sec, true)}</span>
                    </div>
                    {isExpanded && titleSegs.length > 0 && (
                      <div className="rank-sessions">
                        {titleSegs.map((seg) => (
                          editingSeg?.id === seg.id ? (
                            <form key={`${seg.id}-${seg.startMs}`} className="edit-session-form" onSubmit={saveEditedSession}>
                              <input
                                type="time"
                                value={editingSeg.start}
                                onChange={(e) => setEditingSeg((prev) => ({ ...prev, start: e.target.value }))}
                                required
                              />
                              <span>–</span>
                              <input
                                type="time"
                                value={editingSeg.end}
                                onChange={(e) => setEditingSeg((prev) => ({ ...prev, end: e.target.value }))}
                                required
                              />
                              <button type="submit" className="chip active">保存</button>
                              <button type="button" className="chip" onClick={() => setEditingSeg(null)}>取消</button>
                            </form>
                          ) : (
                            <span key={`${seg.id}-${seg.startMs}`} className="session-chip">
                              {seg.startLabel}–{seg.endLabel} ({formatDuration(seg.seconds, true)})
                              {!seg.running && onUpdateSessionRange && (
                                <button
                                  type="button"
                                  className="chip-edit-btn"
                                  title="修改起止时间"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setEditingSeg({
                                      id: seg.id,
                                      start: seg.startLabel === '24:00' ? '23:59' : seg.startLabel,
                                      end: seg.endLabel === '24:00' ? '23:59' : seg.endLabel,
                                      title: seg.title,
                                    })
                                  }}
                                >✎</button>
                              )}
                              {!seg.running && onDeleteSession && (
                                <button
                                  type="button"
                                  title="删除这条计时记录"
                                  onClick={(e) => { e.stopPropagation(); onDeleteSession(seg.id) }}
                                >×</button>
                              )}
                            </span>
                          )
                        ))}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </>
      )}

      {view === 'week' && weekStats && (
        <>
          <div className="stat-cards">
            <div className="stat-card accent">
              <div className="stat-label">本周计时</div>
              <div className="stat-value">{formatDuration(weekStats.total, true)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">完成待办</div>
              <div className="stat-value">{weekStats.doneCount}<small>/{weekStats.todoCount}</small></div>
            </div>
            <div className="stat-card">
              <div className="stat-label">连续记录</div>
              <div className="stat-value">{streak}<small>天</small></div>
            </div>
          </div>

          <div className="week-range-label">
            {weekStats.keys[0].slice(5)} 至 {weekStats.keys[6].slice(5)} · 点击柱子跳转当天
          </div>

          <div className="week-bars">
            {weekStats.perDay.map((d) => {
              const pct = d.seconds > 0 ? Math.max(8, Math.round((d.seconds / weekStats.maxSec) * 100)) : 0
              const isSelected = d.key === date
              const isToday = d.key === todayKey
              return (
                <button
                  key={d.key}
                  type="button"
                  className={`week-bar-col ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
                  onClick={() => { onSelectDate?.(d.key); setView('day') }}
                  title={`${d.key} · ${formatDuration(d.seconds, true)}`}
                >
                  <span className="week-bar-val">{d.seconds > 0 ? formatDuration(d.seconds, true) : ''}</span>
                  <div className="week-bar-track">
                    <div className="week-bar-fill" style={{ height: `${pct}%` }} />
                  </div>
                  <span className="week-bar-label">{d.label}</span>
                  <span className="week-bar-day">{d.dayNum}</span>
                </button>
              )
            })}
          </div>

          <div className="ranking">
            <h3>本周事项时长</h3>
            {weekStats.ranking.length === 0 ? (
              <div className="rank-empty">本周还没有计时记录</div>
            ) : (
              weekStats.ranking.map(([title, sec]) => (
                <div className="rank-row static" key={title}>
                  <span className="rank-dot" style={{ background: colorFor(title) }} />
                  <span className="rank-title">{title}</span>
                  <span className="rank-val">{formatDuration(sec, true)}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {view === 'month' && monthStats && (
        <>
          <div className="stat-cards">
            <div className="stat-card accent">
              <div className="stat-label">{monthStats.month}月计时</div>
              <div className="stat-value">{formatDuration(monthStats.total, true)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">活跃天数</div>
              <div className="stat-value">{monthStats.activeDays}<small>天</small></div>
            </div>
            <div className="stat-card">
              <div className="stat-label">完成待办</div>
              <div className="stat-value">{monthStats.doneCount}<small>/{monthStats.todoCount}</small></div>
            </div>
          </div>

          <div className="week-range-label">
            {monthStats.year}年{monthStats.month}月 · 颜色越深专注越久，点击日期跳转
          </div>

          <div className="month-grid">
            {WEEK_LABELS.map((w) => (
              <div key={w} className="month-weekday">{w}</div>
            ))}
            {Array.from({ length: monthStats.leadingBlanks }, (_, i) => (
              <div key={`blank-${i}`} className="month-cell blank" />
            ))}
            {monthStats.perDay.map((d) => {
              const lv = heatLevel(d.seconds, monthStats.maxSec)
              const isSelected = d.key === date
              const isToday = d.key === todayKey
              return (
                <button
                  key={d.key}
                  type="button"
                  className={`month-cell lv-${lv} ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
                  onClick={() => { onSelectDate?.(d.key); setView('day') }}
                  title={`${d.key} · ${d.seconds > 0 ? formatDuration(d.seconds, true) : '无计时'}`}
                >
                  {d.dayNum}
                </button>
              )
            })}
          </div>

          <div className="ranking">
            <h3>{monthStats.month}月事项时长</h3>
            {monthStats.ranking.length === 0 ? (
              <div className="rank-empty">本月还没有计时记录</div>
            ) : (
              monthStats.ranking.map(([title, sec]) => (
                <div className="rank-row static" key={title}>
                  <span className="rank-dot" style={{ background: colorFor(title) }} />
                  <span className="rank-title">{title}</span>
                  <span className="rank-val">{formatDuration(sec, true)}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </section>
  )
}
