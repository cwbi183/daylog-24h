// 本地日期键 YYYY-MM-DD（避免 UTC 跨日错位）
export function localDateKey(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(y, m - 1, d + deltaDays)
  return localDateKey(dt)
}

export function dayBoundsMs(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number)
  const start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime()
  const end = new Date(y, m - 1, d + 1, 0, 0, 0, 0).getTime()
  return { start, end, totalMs: end - start }
}

export function prettyDate(dateKey) {
  const today = localDateKey()
  if (dateKey === today) return '今天'
  if (dateKey === shiftDateKey(today, -1)) return '昨天'
  if (dateKey === shiftDateKey(today, 1)) return '明天'
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getDay()]
  return `${m}月${d}日 ${week}`
}

export function formatDuration(seconds, compact = false) {
  const s = Math.max(0, Math.floor(seconds || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return compact ? `${h}h${String(m).padStart(2, '0')}` : `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  if (compact) return m > 0 ? `${m}m` : `${sec}s`
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

export function formatClock(isoOrMs) {
  if (!isoOrMs) return ''
  const d = new Date(isoOrMs)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
}

// 将任意计时会话裁剪到指定自然日 [00:00, 24:00]，自动兼容跨午夜会话
export function clipSessionToDate(session, dateKey, nowMs = Date.now()) {
  const start = new Date(session.started_at).getTime()
  const rawEnd = session.ended_at
    ? new Date(session.ended_at).getTime()
    : Math.max(start + Math.max(0, session.duration_seconds || 0) * 1000, nowMs)
  if (!Number.isFinite(start) || !Number.isFinite(rawEnd) || rawEnd <= start) return null
  const { start: dayStart, end: dayEnd, totalMs } = dayBoundsMs(dateKey)
  const s = Math.max(start, dayStart)
  const e = Math.min(rawEnd, dayEnd)
  if (e <= s) return null
  return {
    startMs: s,
    endMs: e,
    startRatio: (s - dayStart) / totalMs,
    endRatio: (e - dayStart) / totalMs,
    seconds: (e - s) / 1000,
    startLabel: formatClock(s),
    endLabel: e === dayEnd ? '24:00' : formatClock(e),
  }
}

// 计算指定日期已流逝比例（0 ~ 1）与已过/剩余秒数
export function dayProgress(dateKey, nowMs = Date.now()) {
  const { start, end, totalMs } = dayBoundsMs(dateKey)
  const elapsedMs = Math.min(totalMs, Math.max(0, nowMs - start))
  return {
    ratio: elapsedMs / totalMs,
    elapsedSeconds: elapsedMs / 1000,
    remainingSeconds: (totalMs - elapsedMs) / 1000,
    status: nowMs < start ? 'future' : nowMs >= end ? 'past' : 'today',
  }
}

// 24 小时表盘坐标：00:00 在正上方（12 点钟方向），顺时针一周为 24 小时
export function polarPoint(cx, cy, radius, ratio) {
  const angle = ratio * Math.PI * 2 - Math.PI / 2
  return {
    x: cx + radius * Math.cos(angle),
    y: cy + radius * Math.sin(angle),
  }
}

export function describeArc(cx, cy, radius, startRatio, endRatio) {
  const clampedStart = Math.max(0, Math.min(1, startRatio))
  const clampedEnd = Math.max(clampedStart, Math.min(1, endRatio))
  const span = clampedEnd - clampedStart
  if (span <= 0) return ''
  // 接近整圆时稍微留极小缝隙，避免 SVG 起点终点重合导致路径消失
  const effectiveEnd = span >= 0.9999 ? clampedStart + 0.9999 : clampedEnd
  const start = polarPoint(cx, cy, radius, clampedStart)
  const end = polarPoint(cx, cy, radius, effectiveEnd)
  const largeArc = effectiveEnd - clampedStart > 0.5 ? 1 : 0
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
}

// 倒计时结束时的轻提示音（纯 Web Audio，无需外部音频文件）
export function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const notes = [587.33, 880] // D5 -> A5 柔和双音
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const t = ctx.currentTime + i * 0.18
      gain.gain.setValueAtTime(0.001, t)
      gain.gain.exponentialRampToValueAtTime(0.14, t + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t)
      osc.stop(t + 0.48)
    })
  } catch { /* 浏览器静音策略下忽略 */ }
}

// 将日期键 YYYY-MM-DD 与时间字符串 HH:MM 合并为本地时间戳（支持 24:00）
export function combineDateAndTime(dateKey, hhmm) {
  if (!dateKey || !/^\d{2}:\d{2}$/.test(hhmm || '')) return null
  const [y, m, d] = dateKey.split('-').map(Number)
  const [hh, mm] = hhmm.split(':').map(Number)
  if (hh === 24 && mm === 0) return new Date(y, m - 1, d + 1, 0, 0, 0, 0).getTime()
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime()
}

// 返回包含 dateKey 的自然周（周一 ~ 周日）的 7 个日期键
export function weekRangeKeys(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const mondayOffset = (dt.getDay() + 6) % 7 // 周一=0 .. 周日=6
  const monday = shiftDateKey(dateKey, -mondayOffset)
  return Array.from({ length: 7 }, (_, i) => shiftDateKey(monday, i))
}

// 返回 dateKey 所在月份的全部日期键，以及月初前的星期偏移（周一=0）
export function monthRangeInfo(dateKey) {
  const [y, m] = dateKey.split('-').map(Number)
  const firstDay = new Date(y, m - 1, 1)
  const daysInMonth = new Date(y, m, 0).getDate()
  const leadingBlanks = (firstDay.getDay() + 6) % 7
  const keys = Array.from({ length: daysInMonth }, (_, i) =>
    `${y}-${String(m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`
  )
  return { year: y, month: m, leadingBlanks, keys }
}

// 统计截至参考日期（默认今天）的连续记录天数（有非空日记/待办或计时即算活跃）
export function computeStreak(entries, sessions, refDateKey = localDateKey()) {
  const activeDates = new Set()
  for (const e of entries || []) {
    if (e.entry_date && (String(e.content || '').trim() || e.kind === 'todo')) activeDates.add(e.entry_date)
  }
  for (const s of sessions || []) {
    if (s.entry_date) activeDates.add(s.entry_date)
  }
  let cursor = refDateKey
  if (!activeDates.has(cursor)) {
    const yesterday = shiftDateKey(cursor, -1)
    if (!activeDates.has(yesterday)) return 0
    cursor = yesterday
  }
  let streak = 0
  while (activeDates.has(cursor) && streak < 3650) {
    streak++
    cursor = shiftDateKey(cursor, -1)
  }
  return streak
}

// 浏览器系统桌面通知（温和请求权限 + 倒计时结束提醒）
export function requestNotifyPermission() {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {})
    }
  } catch { /* ignore */ }
}

export function sendDesktopNotification(title, body) {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, icon: './icon.svg', silent: false })
    }
  } catch { /* ignore */ }
}

// 柔和低饱和度的莫兰迪/大地色盘（贴合手帐与纸张美学）
export const PALETTE = ['#c47054', '#698a78', '#6f84a0', '#b89254', '#94748f', '#6b9191', '#a96e6e', '#7f8d65']

// 杂志/邮戳风格的日期印章（如 2026.12.24 · THU）
export function stampDate(dateKey) {
  if (!dateKey) return ''
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const wk = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][dt.getDay()]
  return `${y}.${String(m).padStart(2, '0')}.${String(d).padStart(2, '0')} · ${wk}`
}

export function colorFor(title) {
  let hash = 0
  for (let i = 0; i < (title || '').length; i++) hash = (hash * 31 + title.charCodeAt(i)) >>> 0
  return PALETTE[hash % PALETTE.length]
}

export const PRESET_MINUTES = [5, 15, 25, 45, 60]
