import { useCallback, useEffect, useRef, useState } from 'react'
import { cloud } from '../cloud'
import * as api from '../api'
import {
  combineDateAndTime,
  formatDuration,
  localDateKey,
  playChime,
  requestNotifyPermission,
  sendDesktopNotification,
  shiftDateKey,
  uid,
} from '../utils'

const CACHE_KEY = 'daylog_cache_v1'
const CARRY_DISMISSED_KEY = 'daylog_carry_dismissed_v1'
const EMPTY = { entries: [], sessions: [], templates: [] }
const DEFAULT_TEMPLATES = [
  { title: '晨间阅读', mode: 'countdown', planned_seconds: 30 * 60, sort_order: 1 },
  { title: '深度工作', mode: 'countdown', planned_seconds: 25 * 60, sort_order: 2 },
  { title: '午休', mode: 'countdown', planned_seconds: 20 * 60, sort_order: 3 },
  { title: '运动', mode: 'countdown', planned_seconds: 45 * 60, sort_order: 4 },
  { title: '随手专注', mode: 'stopwatch', planned_seconds: null, sort_order: 5 },
]

function str(v) { return v === null || v === undefined ? null : String(v) }

// 未落库的行：乐观新建的 tmp- 行，以及旧版整篇日记展开出的虚拟行
function isUnsavedId(id) {
  const s = String(id ?? '')
  return s.startsWith('tmp-') || s.startsWith('note:')
}

function normalize(d) {
  const entries = []
  for (const e of d.entries || []) {
    if (e.kind === 'note') {
      const parts = String(e.content || '').split(/\r?\n/)
      parts.forEach((text, i) => {
        entries.push({
          ...e,
          id: `note:${str(e.id)}:${i}`,
          localKey: `lk-note:${str(e.id)}:${i}`,
          fromNote: str(e.id),
          kind: 'text',
          content: text,
          done: false,
          timed: false,
          timer_mode: 'stopwatch',
          target_seconds: null,
          sort_order: (e.sort_order ?? 0) * 100 + i,
        })
      })
    } else {
      entries.push({ ...e, id: str(e.id), localKey: e.localKey || `lk-${str(e.id)}` })
    }
  }
  return {
    entries,
    sessions: (d.sessions || []).map((s) => ({ ...s, id: str(s.id), entry_id: str(s.entry_id) })),
    templates: (d.templates || []).map((t) => ({ ...t, id: str(t.id) })),
  }
}

function readCache() {
  try { return normalize(JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') || EMPTY) }
  catch { return EMPTY }
}

function writeCache(d) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)) } catch { /* ignore quota */ }
}

export function sortedDayRows(entries, dateKey) {
  return entries
    .filter((e) => e.entry_date === dateKey && (e.kind === 'text' || e.kind === 'todo'))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.localKey).localeCompare(String(b.localKey)))
}

// 用服务端记录覆盖本地行时，只替换 id/时间戳，保留本地正在编辑的字段
function mergeSavedRow(saved, localKey) {
  return (prev) => {
    if (!saved) return prev
    return {
      ...prev,
      entries: prev.entries.map((e) => e.localKey === localKey
        ? {
          ...saved,
          id: str(saved.id),
          localKey,
          fromNote: e.fromNote,
          content: e.content,
          kind: e.kind,
          done: e.done,
          timed: e.timed,
          timer_mode: e.timer_mode,
          target_seconds: e.target_seconds,
          sort_order: e.sort_order,
        }
        : e),
    }
  }
}

// 统一管理日程本的核心业务状态、持久化同步、计时器与撤销逻辑
export function useDaylog() {
  const [user, setUser] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [data, setData] = useState(readCache)
  const [syncState, setSyncState] = useState('synced')
  const [syncError, setSyncError] = useState('')
  const [date, setDate] = useState(localDateKey)
  const [tab, setTab] = useState('record')
  const [now, setNow] = useState(Date.now())
  const [toast, setToast] = useState(null) // { text: string, undo?: () => void }
  const [autoFocusTarget, setAutoFocusTarget] = useState(null) // { key: string, selectAll?: boolean, scrollIntoView?: boolean }
  const [carryDismissedDate, setCarryDismissedDate] = useState(() => {
    try { return localStorage.getItem(CARRY_DISMISSED_KEY) || '' } catch { return '' }
  })

  const dataRef = useRef(data)
  const lineTimersRef = useRef(new Map())
  const lineSaveChainRef = useRef(Promise.resolve())
  const dirtyKeysRef = useRef(new Set())
  const stoppingRef = useRef(new Set())
  const syncLockRef = useRef(false)
  const toastTimerRef = useRef(null)

  dataRef.current = data

  const showToast = useCallback((text, undo = null) => {
    setToast({ text, undo })
    clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(null), undo ? 5000 : 3200)
  }, [])

  const dismissToast = useCallback(() => {
    clearTimeout(toastTimerRef.current)
    setToast(null)
  }, [])

  const applyLocal = useCallback((updater) => {
    const next = updater(dataRef.current)
    dataRef.current = next
    setData(next)
    writeCache(next)
  }, [])

  // ---------- 同步 ----------
  const sync = useCallback(async ({ silent = false } = {}) => {
    if (syncLockRef.current) return null
    syncLockRef.current = true
    if (!silent) setSyncState('syncing')
    try {
      await lineSaveChainRef.current.catch(() => {})
      const chainBeforeFetch = lineSaveChainRef.current
      let fresh = normalize(await api.loadAll())
      if (lineSaveChainRef.current !== chainBeforeFetch) {
        await lineSaveChainRef.current.catch(() => {})
        fresh = normalize(await api.loadAll())
      }

      const localEntries = dataRef.current.entries
      const localEntryById = new Map(localEntries.map((e) => [String(e.id), e]))
      fresh.entries = fresh.entries.map((e) => {
        const le = localEntryById.get(String(e.id))
        return le ? { ...e, localKey: le.localKey, fromNote: le.fromNote } : e
      })

      const freshIds = new Set(fresh.entries.map((e) => String(e.id)))
      const cutoff = Date.now() - 120000
      const isRecent = (e) => {
        const t = new Date(e.updated_at || e.created_at || 0).getTime()
        return Number.isFinite(t) && t >= cutoff
      }
      const sig = (e) => `${e.entry_date}|${e.kind}|${e.content}`
      const savedSigs = new Set([
        ...fresh.entries.filter((e) => !isUnsavedId(e.id)).map(sig),
        ...localEntries.filter((e) => !isUnsavedId(e.id)).map(sig),
      ])
      const shadowKeys = new Set(localEntries
        .filter((e) => isUnsavedId(e.id) && !dirtyKeysRef.current.has(e.localKey) &&
          String(e.content || '').trim() && savedSigs.has(sig(e)))
        .map((e) => e.localKey))
      for (const k of shadowKeys) clearTimeout(lineTimersRef.current.get(k))

      const pendingLocals = localEntries.filter(
        (e) => !shadowKeys.has(e.localKey) && (
          dirtyKeysRef.current.has(e.localKey) || isUnsavedId(e.id) ||
          (!freshIds.has(String(e.id)) && isRecent(e))
        )
      )
      const pendingIds = new Set(pendingLocals.map((e) => String(e.id)))
      fresh.entries = [...fresh.entries.filter((e) => !pendingIds.has(String(e.id))), ...pendingLocals]

      const localSessions = dataRef.current.sessions
      const localById = new Map(localSessions.map((s) => [String(s.id), s]))
      fresh.sessions = fresh.sessions.map((cs) => {
        const ls = localById.get(String(cs.id))
        if (ls && ls.ended_at && !cs.ended_at) return { ...cs, ended_at: ls.ended_at, duration_seconds: ls.duration_seconds }
        return cs
      })
      const freshSessionIds = new Set(fresh.sessions.map((s) => String(s.id)))
      fresh.sessions = [...fresh.sessions, ...localSessions.filter((s) => !freshSessionIds.has(String(s.id)))]

      dataRef.current = fresh
      setData(fresh)
      writeCache(fresh)
      setSyncState('synced')
      setSyncError('')
      return fresh
    } catch (err) {
      if (err.kind === 'unauthenticated') {
        setUser(null)
        setSyncState('error')
      } else {
        setSyncState(navigator.onLine ? 'error' : 'offline')
        const msg = err.message || '同步失败'
        setSyncError(msg)
        if (!silent) showToast(`同步失败：${msg}`)
      }
      return null
    } finally {
      syncLockRef.current = false
    }
  }, [])

  // ---------- 逐行日记 / 待办 ----------
  const cleanupNoteIfDone = useCallback(async (noteId) => {
    if (!noteId) return
    const siblings = dataRef.current.entries.filter((e) => e.fromNote === noteId)
    if (siblings.length && siblings.some((e) => isUnsavedId(e.id))) return
    try {
      await api.removeEntry(noteId)
      applyLocal((prev) => ({
        ...prev,
        entries: prev.entries.map((e) => e.fromNote === noteId ? { ...e, fromNote: undefined } : e),
      }))
    } catch { /* 下次再清理 */ }
  }, [applyLocal])

  const materializeNote = useCallback(async (noteId, excludeLocalKey) => {
    const siblings = dataRef.current.entries.filter((e) => e.fromNote === noteId && e.localKey !== excludeLocalKey)
    for (const s of siblings) {
      if (!isUnsavedId(s.id)) continue
      try {
        const saved = await api.saveEntry({ ...s, id: undefined })
        applyLocal(mergeSavedRow(saved, s.localKey))
      } catch { return }
    }
    await cleanupNoteIfDone(noteId)
  }, [applyLocal, cleanupNoteIfDone])

  // 行内容修改后，同步更新关联计时会话的 title（支持「随手专注」结束后改写成具体事项）
  const syncLinkedSessionTitles = useCallback(async (entryId, content) => {
    const newTitle = String(content || '').trim()
    if (!entryId || !newTitle || isUnsavedId(entryId)) return
    const linked = dataRef.current.sessions.filter(
      (s) => s.entry_id && String(s.entry_id) === String(entryId) && s.title !== newTitle
    )
    if (linked.length === 0) return
    applyLocal((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) =>
        s.entry_id && String(s.entry_id) === String(entryId) ? { ...s, title: newTitle } : s
      ),
    }))
    for (const s of linked) {
      if (!isUnsavedId(s.id)) {
        await api.updateSessionTitle(s.id, newTitle).catch(() => {})
      }
    }
  }, [applyLocal])

  const commitLine = useCallback((localKey, force = false) => {
    const task = lineSaveChainRef.current.then(async () => {
      const row = dataRef.current.entries.find((e) => e.localKey === localKey)
      if (!row) return
      if (!force && isUnsavedId(row.id) && !String(row.content || '').trim()) return
      const content = row.content
      try {
        const saved = await api.saveEntry({ ...row, content })
        applyLocal(mergeSavedRow(saved, localKey))
        const latest = dataRef.current.entries.find((e) => e.localKey === localKey)
        if (latest && latest.content === content) dirtyKeysRef.current.delete(localKey)
        await syncLinkedSessionTitles(saved?.id ?? row.id, content)
        if (row.fromNote) await cleanupNoteIfDone(row.fromNote)
      } catch {
        showToast('自动保存失败，已保留本地内容')
      }
    })
    lineSaveChainRef.current = task.catch(() => {})
    return task
  }, [applyLocal, cleanupNoteIfDone, syncLinkedSessionTitles, showToast])

  // ---------- 启动与生命周期 ----------
  useEffect(() => {
    let alive = true
    ;(async () => {
      const hasHashAuth = typeof location !== 'undefined' && location.hash.includes('access_token=')
      if (hasHashAuth) api.setStorageMode('cloud')

      if (api.isLocalMode()) {
        setUser({ local: true, name: '本地' })
        setAuthReady(true)
      } else {
        try {
          const { data: session, error } = await cloud.auth.getSession()
          if (!alive) return
          if (error || !session) { setAuthReady(true); return }
          setUser(session.user)
          setAuthReady(true)
        } catch {
          if (!alive) return
          api.setStorageMode('local')
          setUser({ local: true, name: '本地' })
          setAuthReady(true)
          showToast('云端暂不可达，已切换为本地模式')
        }
      }

      const fresh = await sync({ silent: true })
      if (!alive || !fresh) return
      for (const e of dataRef.current.entries) {
        if (isUnsavedId(e.id) && String(e.content || '').trim()) commitLine(e.localKey, true)
      }
      if (fresh.templates.length === 0) {
        try {
          for (const t of DEFAULT_TEMPLATES) await api.addTemplate(t)
          await sync({ silent: true })
        } catch { /* 下次再试 */ }
      }
    })()
    return () => { alive = false }
  }, [sync, commitLine, showToast])

  const runningSessions = data.sessions.filter((s) => !s.ended_at)
  const hasRunning = runningSessions.length > 0

  // 智能刷新时钟：有运行中计时器时每 500ms 跳动；空闲时每 30 秒轻刷新表盘，避免全树高频重绘
  useEffect(() => {
    const intervalMs = hasRunning ? 500 : 30000
    const tick = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(tick)
  }, [hasRunning])

  // 定期同步 + 回到前台/联网同步
  useEffect(() => {
    const poll = setInterval(() => { if (user) sync({ silent: true }) }, 20000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now())
        if (user) sync({ silent: true })
      }
    }
    const onOnline = () => { if (user) sync({ silent: true }) }
    const onOffline = () => setSyncState('offline')
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [user, sync])

  const dayRows = sortedDayRows(data.entries, date)
  const dayRowCount = dayRows.length

  // 当天没有任何行时，自动准备一个空行并聚焦
  useEffect(() => {
    if (!user || tab !== 'record' || dayRowCount > 0) return
    const temp = {
      id: `tmp-${uid()}`,
      localKey: `lk-${uid()}`,
      entry_date: date,
      kind: 'text',
      content: '',
      done: false,
      timed: false,
      timer_mode: 'stopwatch',
      target_seconds: null,
      sort_order: 0,
    }
    applyLocal((prev) => ({ ...prev, entries: [...prev.entries, temp] }))
    setAutoFocusTarget({ key: temp.localKey })
  }, [user, tab, date, dayRowCount, applyLocal])

  // 倒计时到点自动结束并轻声 + 系统桌面通知提醒
  useEffect(() => {
    if (!user || !hasRunning) return
    for (const s of data.sessions) {
      if (s.ended_at || stoppingRef.current.has(s.id) || !s.planned_seconds) continue
      const elapsed = (now - new Date(s.started_at).getTime()) / 1000
      if (elapsed >= s.planned_seconds) {
        stoppingRef.current.add(s.id)
        api.finishSession(s.id, { duration_seconds: Math.round(s.planned_seconds) })
          .then((updated) => {
            applyLocal((prev) => ({ ...prev, sessions: prev.sessions.map((x) => x.id === s.id ? { ...x, ...updated } : x) }))
            playChime()
            sendDesktopNotification('⏰ 倒计时结束', `「${s.title}」时间到`)
            showToast(`⏰ 「${s.title}」时间到`)
          })
          .catch(() => showToast('计时结束保存失败，请重试'))
          .finally(() => stoppingRef.current.delete(s.id))
      }
    }
  }, [now, user, hasRunning, data.sessions, applyLocal, showToast])

  // ---------- 编辑器操作 ----------
  function onLineChange(localKey, content) {
    const row = dataRef.current.entries.find((e) => e.localKey === localKey)
    if (!row || row.content === content) return
    // Markdown 快捷语法：普通行行首输入 "- " 或 "[] " 自动转为待办
    if (row.kind === 'text' && /^(- |\[ ?\] )/.test(content)) {
      const stripped = content.replace(/^(- |\[ ?\] )/, '')
      updateLine(localKey, { kind: 'todo', done: false, content: stripped })
      showToast('已转为待办')
      return
    }
    dirtyKeysRef.current.add(localKey)
    applyLocal((prev) => ({
      ...prev,
      entries: prev.entries.map((e) => e.localKey === localKey ? { ...e, content } : e),
    }))
    clearTimeout(lineTimersRef.current.get(localKey))
    lineTimersRef.current.set(localKey, setTimeout(() => commitLine(localKey), 600))
  }

  function flushAllDirty() {
    for (const lk of [...dirtyKeysRef.current]) {
      clearTimeout(lineTimersRef.current.get(lk))
      commitLine(lk)
    }
  }

  async function updateLine(localKey, patch) {
    const row = dataRef.current.entries.find((e) => e.localKey === localKey)
    if (!row) return
    if (patch.timed === false || patch.kind === 'text') {
      const running = dataRef.current.sessions.filter((s) => !s.ended_at && s.entry_id === row.id)
      for (const s of running) await stopTimer(s)
    }
    const merged = { ...row, ...patch }
    applyLocal((prev) => ({
      ...prev,
      entries: prev.entries.map((e) => e.localKey === localKey ? merged : e),
    }))
    dirtyKeysRef.current.add(localKey)
    if (isUnsavedId(row.id)) {
      clearTimeout(lineTimersRef.current.get(localKey))
      await commitLine(localKey, true)
      return
    }
    const task = lineSaveChainRef.current.then(async () => {
      const cur = dataRef.current.entries.find((e) => e.localKey === localKey)
      if (!cur) return
      try {
        const saved = await api.saveEntry(cur)
        applyLocal(mergeSavedRow(saved, localKey))
        const latest = dataRef.current.entries.find((e) => e.localKey === localKey)
        if (latest && latest.content === cur.content && latest.done === cur.done &&
            latest.timed === cur.timed && latest.kind === cur.kind &&
            latest.timer_mode === cur.timer_mode && latest.target_seconds === cur.target_seconds) {
          dirtyKeysRef.current.delete(localKey)
        }
        await syncLinkedSessionTitles(saved?.id ?? cur.id, cur.content)
      } catch {
        showToast('保存失败，已保留本地内容，稍后自动重试')
      }
    })
    lineSaveChainRef.current = task.catch(() => {})
    return task
  }

  async function insertLineAfter(afterLocalKey, initialContent = '', beforeContent = null) {
    if (beforeContent !== null && afterLocalKey) {
      applyLocal((prev) => ({
        ...prev,
        entries: prev.entries.map((e) => e.localKey === afterLocalKey ? { ...e, content: beforeContent } : e),
      }))
      dirtyKeysRef.current.add(afterLocalKey)
    }
    const currentRows = sortedDayRows(dataRef.current.entries, date)
    const idx = afterLocalKey
      ? currentRows.findIndex((r) => r.localKey === afterLocalKey)
      : currentRows.length - 1
    const temp = {
      id: `tmp-${uid()}`,
      localKey: `lk-${uid()}`,
      entry_date: date,
      kind: 'text',
      content: initialContent,
      done: false,
      timed: false,
      timer_mode: 'stopwatch',
      target_seconds: null,
      sort_order: 0,
    }
    const next = [...currentRows]
    next.splice(idx + 1, 0, temp)
    const renumbered = next.map((r, i) => ({ ...r, sort_order: i * 10 }))
    const oldOrder = new Map(currentRows.map((r) => [r.localKey, r.sort_order]))
    const toSave = renumbered.filter((r) => !oldOrder.has(r.localKey) || oldOrder.get(r.localKey) !== r.sort_order)
    if (beforeContent !== null && afterLocalKey && !toSave.some((r) => r.localKey === afterLocalKey)) {
      const src = renumbered.find((r) => r.localKey === afterLocalKey)
      if (src) toSave.push(src)
    }
    applyLocal((prev) => ({
      ...prev,
      entries: [
        ...prev.entries.filter((e) => !(e.entry_date === date && (e.kind === 'text' || e.kind === 'todo'))),
        ...renumbered,
      ],
    }))
    dirtyKeysRef.current.add(temp.localKey)
    const task = lineSaveChainRef.current.then(async () => {
      for (const item of toSave) {
        const cur = dataRef.current.entries.find((e) => e.localKey === item.localKey)
        if (!cur) continue
        if (isUnsavedId(cur.id) && !String(cur.content || '').trim()) continue
        try {
          if (!isUnsavedId(cur.id) && !String(cur.content || '').trim()) {
            await api.removeEntry(cur.id)
            dirtyKeysRef.current.delete(cur.localKey)
            applyLocal((prev) => ({ ...prev, entries: prev.entries.filter((e) => e.localKey !== cur.localKey) }))
            continue
          }
          const saved = await api.saveEntry(cur)
          applyLocal(mergeSavedRow(saved, cur.localKey))
          const latest = dataRef.current.entries.find((e) => e.localKey === cur.localKey)
          if (latest && latest.content === cur.content) dirtyKeysRef.current.delete(cur.localKey)
        } catch {
          showToast('保存失败，请检查网络')
          break
        }
      }
    })
    lineSaveChainRef.current = task.catch(() => {})
    return temp.localKey
  }

  // 行首 Backspace 将当前行合并到上一行，与 Enter 拆行形成对称体验
  async function mergeLineWithPrev(localKey) {
    const currentRows = sortedDayRows(dataRef.current.entries, date)
    const idx = currentRows.findIndex((r) => r.localKey === localKey)
    if (idx <= 0) return null
    const prev = currentRows[idx - 1]
    const cur = currentRows[idx]
    const joinPos = (prev.content || '').length
    const combined = `${prev.content || ''}${cur.content || ''}`
    await updateLine(prev.localKey, { content: combined })
    await deleteLine(cur.localKey, { silentUndo: true })
    return { key: prev.localKey, cursorPos: joinPos }
  }

  async function restoreLine(snapshot) {
    const restored = { ...snapshot, id: `tmp-${uid()}`, localKey: `lk-${uid()}` }
    applyLocal((prev) => ({ ...prev, entries: [...prev.entries, restored] }))
    dirtyKeysRef.current.add(restored.localKey)
    await commitLine(restored.localKey, true)
    dismissToast()
  }

  async function deleteLine(localKey, { silentUndo = false } = {}) {
    const row = dataRef.current.entries.find((e) => e.localKey === localKey)
    if (!row) return
    const snapshot = { ...row }
    clearTimeout(lineTimersRef.current.get(localKey))
    dirtyKeysRef.current.delete(localKey)
    const relatedRunning = dataRef.current.sessions.filter((s) => !s.ended_at && s.entry_id === row.id)
    for (const s of relatedRunning) await stopTimer(s)
    applyLocal((prev) => ({ ...prev, entries: prev.entries.filter((e) => e.localKey !== localKey) }))

    if (!silentUndo && (String(snapshot.content || '').trim() || snapshot.kind === 'todo')) {
      showToast('已删除这一行', () => restoreLine(snapshot))
    }

    if (row.fromNote && isUnsavedId(row.id)) {
      try { await materializeNote(row.fromNote, localKey) } catch { showToast('删除未同步，请重试') }
    } else if (!isUnsavedId(row.id)) {
      try { await api.removeEntry(row.id) } catch { showToast('删除未同步，请重试'); await sync() }
    }
  }

  // ---------- 行排序（Alt + ↑/↓ 或拖拽） ----------
  function persistRowOrder(reordered) {
    const renumbered = reordered.map((r, i) => ({ ...r, sort_order: i * 10 }))
    const oldOrder = new Map(sortedDayRows(dataRef.current.entries, date).map((r) => [r.localKey, r.sort_order]))
    const changed = renumbered.filter((r) => oldOrder.get(r.localKey) !== r.sort_order)
    if (changed.length === 0) return
    applyLocal((prev) => ({
      ...prev,
      entries: [
        ...prev.entries.filter((e) => !(e.entry_date === date && (e.kind === 'text' || e.kind === 'todo'))),
        ...renumbered,
      ],
    }))
    const task = lineSaveChainRef.current.then(async () => {
      for (const item of changed) {
        const cur = dataRef.current.entries.find((e) => e.localKey === item.localKey)
        if (!cur || isUnsavedId(cur.id)) continue
        try {
          const saved = await api.saveEntry(cur)
          applyLocal(mergeSavedRow(saved, cur.localKey))
        } catch { /* 下次同步再保存 */ }
      }
    })
    lineSaveChainRef.current = task.catch(() => {})
  }

  function moveLine(localKey, delta) {
    const rows = sortedDayRows(dataRef.current.entries, date)
    const idx = rows.findIndex((r) => r.localKey === localKey)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= rows.length) return false
    const next = [...rows]
    const [moved] = next.splice(idx, 1)
    next.splice(target, 0, moved)
    persistRowOrder(next)
    return true
  }

  function reorderLine(fromLocalKey, toLocalKey) {
    if (!fromLocalKey || !toLocalKey || fromLocalKey === toLocalKey) return
    const rows = sortedDayRows(dataRef.current.entries, date)
    const fromIdx = rows.findIndex((r) => r.localKey === fromLocalKey)
    const toIdx = rows.findIndex((r) => r.localKey === toLocalKey)
    if (fromIdx < 0 || toIdx < 0) return
    const next = [...rows]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    persistRowOrder(next)
  }

  // ---------- 昨日未完成待办顺延 ----------
  const todayKey = localDateKey()
  const yesterdayKey = shiftDateKey(todayKey, -1)
  const todayTodoTexts = new Set(
    data.entries
      .filter((e) => e.entry_date === todayKey && e.kind === 'todo')
      .map((e) => String(e.content || '').trim())
  )
  const yesterdayPendingTodos = date === todayKey && carryDismissedDate !== todayKey
    ? sortedDayRows(data.entries, yesterdayKey).filter(
      (e) => e.kind === 'todo' && !e.done && String(e.content || '').trim() && !todayTodoTexts.has(String(e.content).trim())
    )
    : []

  function dismissCarryOver() {
    setCarryDismissedDate(todayKey)
    try { localStorage.setItem(CARRY_DISMISSED_KEY, todayKey) } catch { /* ignore */ }
  }

  async function carryOverYesterdayTodos() {
    if (yesterdayPendingTodos.length === 0) return
    const existing = sortedDayRows(dataRef.current.entries, todayKey)
    const emptyPlaceholders = new Set(
      existing
        .filter((r) => r.kind === 'text' && !String(r.content || '').trim() && isUnsavedId(r.id))
        .map((r) => r.localKey)
    )
    const kept = existing.filter((r) => !emptyPlaceholders.has(r.localKey))
    let maxOrder = kept.reduce((m, r) => Math.max(m, r.sort_order ?? 0), -10)
    const created = []
    for (const src of yesterdayPendingTodos) {
      maxOrder += 10
      const temp = {
        id: `tmp-${uid()}`,
        localKey: `lk-${uid()}`,
        entry_date: todayKey,
        kind: 'todo',
        content: src.content,
        done: false,
        timed: !!src.timed,
        timer_mode: src.timer_mode || 'stopwatch',
        target_seconds: src.target_seconds ?? null,
        sort_order: maxOrder,
      }
      created.push(temp)
    }
    applyLocal((prev) => ({
      ...prev,
      entries: [...prev.entries.filter((e) => !emptyPlaceholders.has(e.localKey)), ...created],
    }))
    dismissCarryOver()
    const savedList = []
    for (const item of created) {
      try {
        const saved = await api.saveEntry(item)
        applyLocal(mergeSavedRow(saved, item.localKey))
        savedList.push({ localKey: item.localKey, id: saved?.id })
      } catch { /* keep local */ }
    }
    showToast(`已将昨日 ${created.length} 项未完成待办移到今天`, async () => {
      const keys = new Set(created.map((c) => c.localKey))
      applyLocal((prev) => ({ ...prev, entries: prev.entries.filter((e) => !keys.has(e.localKey)) }))
      for (const s of savedList) {
        if (s.id && !isUnsavedId(s.id)) await api.removeEntry(s.id).catch(() => {})
      }
      setCarryDismissedDate('')
      try { localStorage.removeItem(CARRY_DISMISSED_KEY) } catch { /* ignore */ }
      dismissToast()
    })
  }

  function jumpToEntry(entry) {
    if (!entry) return
    flushAllDirty()
    if (entry.entry_date && entry.entry_date !== date) setDate(entry.entry_date)
    setTab('record')
    setAutoFocusTarget({ key: entry.localKey, scrollIntoView: true })
  }

  function changeDate(next) {
    if (next === date) return
    flushAllDirty()
    setDate(next)
  }

  // ---------- 计时 ----------
  async function startTimer(entry, targetDate = date) {
    const running = dataRef.current.sessions.find((s) => !s.ended_at && (entry.id ? s.entry_id === entry.id : s.title === entry.title))
    if (running) { showToast('这项已经在计时中'); return null }
    const mode = entry.timer_mode || 'stopwatch'
    if (mode === 'countdown') requestNotifyPermission()
    const title = entry.title || entry.content || '未命名事项'
    const temp = {
      id: `tmp-${uid()}`,
      entry_id: entry.id || null,
      entry_date: targetDate,
      title,
      mode,
      started_at: new Date().toISOString(),
      ended_at: null,
      duration_seconds: 0,
      planned_seconds: entry.target_seconds ?? null,
    }
    applyLocal((prev) => ({ ...prev, sessions: [...prev.sessions, temp] }))
    try {
      const saved = await api.insertSession(temp)
      const local = dataRef.current.sessions.find((s) => s.id === temp.id)
      const alreadyEnded = local?.ended_at
      const merged = {
        ...saved,
        entry_id: str(saved.entry_id),
        ended_at: alreadyEnded || saved.ended_at,
        duration_seconds: alreadyEnded ? local.duration_seconds : saved.duration_seconds,
      }
      applyLocal((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) => s.id === temp.id ? merged : s),
      }))
      if (alreadyEnded) await api.finishSession(saved.id, { ended_at: alreadyEnded, duration_seconds: local.duration_seconds }).catch(() => {})
      return merged
    } catch {
      showToast('计时开始未能保存，请检查网络')
      await sync()
      return null
    }
  }

  async function startTimerForLine(entry) {
    const row = dataRef.current.entries.find((e) => e.localKey === entry.localKey)
    if (!row) return
    let target = row
    if (isUnsavedId(row.id)) {
      await commitLine(row.localKey, true)
      target = dataRef.current.entries.find((e) => e.localKey === row.localKey) || row
      if (isUnsavedId(target.id)) {
        showToast('这一行还没保存成功，请稍后再开始计时')
        return
      }
    }
    await startTimer(target)
  }

  async function stopTimer(session) {
    const targets = [session, ...dataRef.current.sessions.filter((s) => !s.ended_at && s.id !== session.id && s.entry_id && s.entry_id === session.entry_id)]
    let stoppedSeconds = 0
    for (const t of targets) {
      if (stoppingRef.current.has(t.id)) continue
      stoppingRef.current.add(t.id)
      const seconds = Math.max(0, Math.round((Date.now() - new Date(t.started_at).getTime()) / 1000))
      stoppedSeconds = Math.max(stoppedSeconds, seconds)
      const endedAt = new Date().toISOString()
      applyLocal((prev) => ({ ...prev, sessions: prev.sessions.map((s) => s.id === t.id ? { ...s, ended_at: endedAt, duration_seconds: seconds } : s) }))
      if (!isUnsavedId(t.id)) {
        try {
          await api.finishSession(t.id, { ended_at: endedAt, duration_seconds: seconds })
        } catch { showToast('计时结束保存失败，请重试'); await sync() }
      }
      stoppingRef.current.delete(t.id)
    }
    // 「随手专注」支持后编辑：计时结束后自动定位并全选该行，方便直接改成具体事项
    const linkedRow = session.entry_id
      ? dataRef.current.entries.find((e) => String(e.id) === String(session.entry_id))
      : null
    const isQuickFocus = linkedRow && (
      String(linkedRow.content || '').trim() === '随手专注' ||
      String(session.title || '').includes('随手专注')
    )
    if (isQuickFocus) {
      if (linkedRow.entry_date && linkedRow.entry_date !== date) setDate(linkedRow.entry_date)
      setTab('record')
      setAutoFocusTarget({ key: linkedRow.localKey, selectAll: true, scrollIntoView: true })
      showToast(`随手专注已结束（${formatDuration(stoppedSeconds, true)}），可直接编辑做了什么`)
    }
  }

  async function restoreSession(snapshot) {
    try {
      const saved = await api.insertSession(snapshot)
      applyLocal((prev) => ({ ...prev, sessions: [...prev.sessions, saved] }))
      dismissToast()
    } catch { showToast('恢复失败') }
  }

  async function deleteSession(id, { silentUndo = false } = {}) {
    const snapshot = dataRef.current.sessions.find((s) => s.id === id)
    applyLocal((prev) => ({ ...prev, sessions: prev.sessions.filter((s) => s.id !== id) }))
    if (snapshot && !silentUndo) showToast('已删除一条计时记录', () => restoreSession(snapshot))
    if (!String(id).startsWith('tmp-')) {
      try { await api.removeSession(id) } catch { showToast('删除失败'); await sync() }
    }
  }

  // 手动补录一条历史计时记录
  async function addManualSession({ dateKey, title, startHHMM, endHHMM }) {
    const startMs = combineDateAndTime(dateKey, startHHMM)
    const endMs = combineDateAndTime(dateKey, endHHMM)
    if (!startMs || !endMs || endMs <= startMs) {
      showToast('结束时间需要晚于开始时间')
      return false
    }
    const cleanTitle = String(title || '').trim() || '补录事项'
    const durationSeconds = Math.round((endMs - startMs) / 1000)
    try {
      const saved = await api.insertSession({
        entry_id: null,
        entry_date: dateKey,
        title: cleanTitle,
        mode: 'stopwatch',
        started_at: new Date(startMs).toISOString(),
        ended_at: new Date(endMs).toISOString(),
        duration_seconds: durationSeconds,
        planned_seconds: null,
      })
      applyLocal((prev) => ({ ...prev, sessions: [...prev.sessions, saved] }))
      showToast(`已补录「${cleanTitle}」${formatDuration(durationSeconds, true)}`)
      return true
    } catch {
      showToast('补录失败，请重试')
      return false
    }
  }

  // 修正已有计时记录的起止时间（和/或名称）
  async function updateSessionRange(sessionId, { dateKey, startHHMM, endHHMM, title }) {
    const startMs = combineDateAndTime(dateKey, startHHMM)
    const endMs = combineDateAndTime(dateKey, endHHMM)
    if (!startMs || !endMs || endMs <= startMs) {
      showToast('结束时间需要晚于开始时间')
      return false
    }
    const durationSeconds = Math.round((endMs - startMs) / 1000)
    const patch = {
      started_at: new Date(startMs).toISOString(),
      ended_at: new Date(endMs).toISOString(),
      duration_seconds: durationSeconds,
    }
    if (title !== undefined && String(title).trim()) patch.title = String(title).trim()
    applyLocal((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) => String(s.id) === String(sessionId) ? { ...s, ...patch } : s),
    }))
    try {
      if (!isUnsavedId(sessionId)) await api.updateSession(sessionId, patch)
      showToast(`已更新计时为 ${startHHMM}–${endHHMM}（${formatDuration(durationSeconds, true)}）`)
      return true
    } catch {
      showToast('修改计时失败，请重试')
      await sync()
      return false
    }
  }

  // ---------- 固定事项 ----------
  async function addTemplate(row) {
    const temp = { ...row, id: `tmp-${uid()}`, sort_order: dataRef.current.templates.length }
    applyLocal((prev) => ({ ...prev, templates: [...prev.templates, temp] }))
    try {
      const saved = await api.addTemplate(row)
      applyLocal((prev) => ({ ...prev, templates: prev.templates.map((t) => t.id === temp.id ? saved : t) }))
    } catch { showToast('添加失败，请检查网络'); await sync() }
  }

  async function deleteTemplate(id) {
    applyLocal((prev) => ({ ...prev, templates: prev.templates.filter((t) => t.id !== id) }))
    if (!String(id).startsWith('tmp-')) {
      try { await api.removeTemplate(id) } catch { showToast('删除失败'); await sync() }
    }
  }

  async function applyTemplate(t) {
    const rows = sortedDayRows(dataRef.current.entries, date)
    // 如果当天只有系统自动准备的空占位行，点击固定项时直接替换掉它，避免顶部残留空白行
    const emptyPlaceholders = new Set(
      rows
        .filter((r) => r.kind === 'text' && !String(r.content || '').trim() && isUnsavedId(r.id))
        .map((r) => r.localKey)
    )
    const kept = rows.filter((r) => !emptyPlaceholders.has(r.localKey))
    const maxOrder = kept.reduce((m, r) => Math.max(m, r.sort_order ?? 0), -10)
    const temp = {
      id: `tmp-${uid()}`,
      localKey: `lk-${uid()}`,
      entry_date: date,
      kind: 'todo',
      content: t.title,
      done: false,
      timed: true,
      timer_mode: t.mode,
      target_seconds: t.planned_seconds ?? null,
      sort_order: maxOrder + 10,
    }
    applyLocal((prev) => ({
      ...prev,
      entries: [...prev.entries.filter((e) => !emptyPlaceholders.has(e.localKey)), temp],
    }))
    try {
      const savedEntry = await api.saveEntry(temp)
      applyLocal(mergeSavedRow(savedEntry, temp.localKey))
      const savedSession = await startTimer({ ...savedEntry, title: savedEntry.content }, date)
      setTab('record')
      const isQuickFocus = String(t.title || '').includes('随手专注')
      const msg = isQuickFocus
        ? '已开始「随手专注」，结束后可直接编辑事项'
        : `已开始「${t.title}」`
      // 误触固定项按钮时支持一键彻底撤销：同时删掉刚添加的日程行和刚创建的 24 小时计时会话
      showToast(msg, async () => {
        if (savedSession?.id) {
          await deleteSession(savedSession.id, { silentUndo: true })
        }
        // 也清理任何可能关联该行的运行中会话，确保 24 小时时钟完全还原
        const extraLinked = dataRef.current.sessions.filter(
          (s) => s.entry_id && savedEntry?.id && String(s.entry_id) === String(savedEntry.id)
        )
        for (const s of extraLinked) {
          await deleteSession(s.id, { silentUndo: true })
        }
        clearTimeout(lineTimersRef.current.get(temp.localKey))
        dirtyKeysRef.current.delete(temp.localKey)
        applyLocal((prev) => ({ ...prev, entries: prev.entries.filter((e) => e.localKey !== temp.localKey) }))
        if (savedEntry?.id && !isUnsavedId(savedEntry.id)) {
          await api.removeEntry(savedEntry.id).catch(() => {})
        }
        showToast(`已撤销「${t.title}」`)
      })
    } catch { showToast('启动失败，请重试'); await sync() }
  }

  // ---------- 账号与备份 ----------
  async function signOut() {
    flushAllDirty()
    if (!user?.local) await cloud.auth.signOut().catch(() => {})
    api.setStorageMode('cloud')
    setUser(null)
    setData(EMPTY)
    writeCache(EMPTY)
  }

  async function signInCloud(cloudUser) {
    api.setStorageMode('cloud')
    const fresh = await sync()
    setUser(cloudUser)
    setTab('record')
    if (fresh && fresh.templates.length === 0) {
      try {
        for (const t of DEFAULT_TEMPLATES) await api.addTemplate(t)
        await sync({ silent: true })
      } catch { /* ignore */ }
    }
  }

  // 一键将本机离线记录同步上传到 Supabase 云端（幂等去重，重复点击不会产生重复行）
  async function uploadLocalToCloud() {
    if (api.isLocalMode()) {
      showToast('请先登录云端账号')
      return
    }
    const localDb = api.exportLocalData()
    const validEntries = (localDb.entries || []).filter(
      (e) => e.entry_date && (String(e.content || '').trim() || e.kind === 'todo')
    )
    const localSessions = localDb.sessions || []
    const localTemplates = localDb.templates || []
    if (validEntries.length === 0 && localSessions.length === 0 && localTemplates.length === 0) {
      showToast('本机暂无可上传的离线记录')
      return
    }
    setSyncState('syncing')
    try {
      const existing = await api.loadAll()
      const idMap = new Map()
      let entryCount = 0
      for (const e of validEntries) {
        const clientKey = e.client_key || e.localKey || `local-${e.id}`
        const saved = await api.saveEntry({ ...e, id: undefined, client_key: clientKey })
        if (saved?.id) {
          idMap.set(String(e.id), saved.id)
          entryCount++
        }
      }
      const existingSessionSigs = new Set(
        (existing.sessions || []).map((s) => `${s.started_at}|${s.title}`)
      )
      let sessionCount = 0
      for (const s of localSessions) {
        const sig = `${s.started_at}|${s.title}`
        if (existingSessionSigs.has(sig)) continue
        const mappedEntryId = s.entry_id ? (idMap.get(String(s.entry_id)) || null) : null
        await api.insertSession({ ...s, entry_id: mappedEntryId })
        existingSessionSigs.add(sig)
        sessionCount++
      }
      const existingTplTitles = new Set((existing.templates || []).map((t) => t.title))
      for (const t of localTemplates) {
        if (!t.title || existingTplTitles.has(t.title)) continue
        await api.addTemplate(t)
        existingTplTitles.add(t.title)
      }
      await sync()
      showToast(`已上传 ${entryCount} 条记录、${sessionCount} 段计时到云端`)
    } catch (err) {
      setSyncState('error')
      showToast(err.message || '上传失败，请稍后重试')
    }
  }

  async function enterLocalMode() {
    api.setStorageMode('local')
    const fresh = await sync({ silent: true })
    setUser({ local: true, name: '本地' })
    setTab('record')
    if (fresh && fresh.templates.length === 0) {
      for (const t of DEFAULT_TEMPLATES) await api.addTemplate(t)
      await sync({ silent: true })
    }
  }

  function exportBackup() {
    flushAllDirty()
    const payload = api.isLocalMode() ? api.exportLocalData() : dataRef.current
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `daylog-backup-${localDateKey()}.json`
    a.click()
    URL.revokeObjectURL(url)
    showToast('已导出备份文件')
  }

  async function importBackupFile(file) {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      api.importLocalData(parsed)
      await sync({ silent: true })
      showToast('已导入备份数据')
    } catch {
      showToast('导入失败：备份文件格式不正确')
    }
  }

  return {
    user, authReady, data, dayRows, runningSessions, yesterdayPendingTodos,
    syncState, syncError, date, tab, setTab, now, toast, dismissToast,
    autoFocusTarget, setAutoFocusTarget,
    sync, flushAllDirty, changeDate, jumpToEntry,
    onLineChange, commitLine, insertLineAfter, mergeLineWithPrev, moveLine, reorderLine, updateLine, deleteLine,
    carryOverYesterdayTodos, dismissCarryOver,
    startTimer, startTimerForLine, stopTimer, deleteSession, addManualSession, updateSessionRange,
    addTemplate, deleteTemplate, applyTemplate,
    signOut, signInCloud, enterLocalMode, uploadLocalToCloud, exportBackup, importBackupFile,
    hasLocalOfflineData: api.hasLocalData(),
  }
}
