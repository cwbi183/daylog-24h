import { cloud } from './cloud'
import { shiftDateKey, localDateKey, uid } from './utils'

const MODE_KEY = 'daylog_storage_mode'
const LOCAL_DB_KEY = 'daylog_local_db_v1'
const LEGACY_CACHE_KEY = 'daylog_cache_v1'

export function getStorageMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'cloud' ? 'cloud' : 'local'
  } catch {
    return 'local'
  }
}

export function setStorageMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, mode === 'cloud' ? 'cloud' : 'local')
  } catch { /* ignore */ }
}

export function isLocalMode() {
  return getStorageMode() === 'local'
}

function nextLocalId() {
  return `loc-${uid()}`
}

function isNumericId(id) {
  return /^\d+$/.test(String(id ?? ''))
}

// 云端 BIGINT 主键返回的是数字，本地缓存/未保存行用的是字符串。
// 统一成字符串，否则同步时按 id 判断"是否同一行"会失败，导致正在编辑的行显示成两份
function normRow(row) {
  if (!row || typeof row !== 'object') return row
  const out = { ...row }
  if (out.id !== undefined && out.id !== null) out.id = String(out.id)
  if (out.entry_id !== undefined && out.entry_id !== null) out.entry_id = String(out.entry_id)
  return out
}

function normList(rows) {
  return Array.isArray(rows) ? rows.map(normRow) : []
}

function readLocalDb() {
  try {
    const raw = localStorage.getItem(LOCAL_DB_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return {
        entries: normList(parsed?.entries),
        sessions: normList(parsed?.sessions),
        templates: normList(parsed?.templates),
      }
    }
    const legacy = localStorage.getItem(LEGACY_CACHE_KEY)
    if (legacy) {
      const parsed = JSON.parse(legacy)
      const migrated = {
        entries: normList(parsed?.entries),
        sessions: normList(parsed?.sessions),
        templates: normList(parsed?.templates),
      }
      writeLocalDb(migrated)
      return migrated
    }
  } catch { /* ignore */ }
  return { entries: [], sessions: [], templates: [] }
}

function writeLocalDb(db) {
  try {
    localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db))
  } catch { /* ignore quota */ }
}

export function exportLocalData() {
  return readLocalDb()
}

export function hasLocalData() {
  const db = readLocalDb()
  const nonEmptyEntries = db.entries.filter((e) => String(e.content || '').trim() || e.kind === 'todo')
  return nonEmptyEntries.length > 0 || db.sessions.length > 0
}

export function importLocalData(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('无效的备份文件')
  const next = {
    entries: normList(payload.entries),
    sessions: normList(payload.sessions),
    templates: normList(payload.templates),
  }
  writeLocalDb(next)
  return next
}

export async function requireSession() {
  const { data: session, error } = await cloud.auth.getSession()
  if (error) throw new Error(error.message || '登录状态检查失败')
  if (!session) {
    const e = new Error('请先登录')
    e.kind = 'unauthenticated'
    throw e
  }
  return session
}

// 拉取最近 180 天数据，覆盖手机与电脑的所有记录
export async function loadAll() {
  if (isLocalMode()) {
    return readLocalDb()
  }
  await requireSession()
  const fromDate = shiftDateKey(localDateKey(), -180)
  const [entries, sessions, templates] = await Promise.all([
    cloud.rest(`entries?select=*&entry_date=gte.${fromDate}&order=entry_date.asc,sort_order.asc,created_at.asc`).then(normList),
    cloud.rest(`time_sessions?select=*&entry_date=gte.${fromDate}&order=started_at.asc`).then(normList),
    cloud.rest('fixed_templates?select=*&order=sort_order.asc,created_at.asc').then(normList),
  ])
  return { entries, sessions, templates }
}

export async function saveEntry(row) {
  const idStr = String(row.id ?? '')
  const hasRealLocalId = row.id && !idStr.startsWith('tmp-') && !idStr.startsWith('note:')
  if (isLocalMode()) {
    const db = readLocalDb()
    const nowIso = new Date().toISOString()
    const clientKey = row.client_key || row.localKey || null
    let existingIdx = hasRealLocalId ? db.entries.findIndex((e) => String(e.id) === idStr) : -1
    if (existingIdx < 0 && clientKey) {
      existingIdx = db.entries.findIndex((e) => e.client_key && e.client_key === clientKey)
    }
    if (existingIdx >= 0) {
      const updated = normRow({
        ...db.entries[existingIdx],
        entry_date: row.entry_date ?? db.entries[existingIdx].entry_date,
        kind: row.kind,
        content: row.content,
        done: !!row.done,
        timed: !!row.timed,
        timer_mode: row.timer_mode || 'stopwatch',
        target_seconds: row.target_seconds ?? null,
        sort_order: row.sort_order ?? 0,
        client_key: clientKey || db.entries[existingIdx].client_key || null,
        updated_at: nowIso,
      })
      db.entries[existingIdx] = updated
      writeLocalDb(db)
      return updated
    }
    const created = normRow({
      id: hasRealLocalId ? idStr : nextLocalId(),
      entry_date: row.entry_date,
      kind: row.kind,
      content: row.content,
      done: !!row.done,
      timed: !!row.timed,
      timer_mode: row.timer_mode || 'stopwatch',
      target_seconds: row.target_seconds ?? null,
      sort_order: row.sort_order ?? 0,
      client_key: clientKey,
      created_at: nowIso,
      updated_at: nowIso,
    })
    db.entries.push(created)
    writeLocalDb(db)
    return created
  }

  // 云端模式：仅纯数字 BIGINT 主键走 PATCH，其余走幂等 UPSERT/INSERT
  await requireSession()
  if (isNumericId(row.id)) {
    const data = await cloud.rest(`entries?id=eq.${encodeURIComponent(idStr)}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: {
        kind: row.kind,
        content: row.content,
        done: !!row.done,
        timed: !!row.timed,
        timer_mode: row.timer_mode || 'stopwatch',
        target_seconds: row.target_seconds ?? null,
        sort_order: row.sort_order ?? 0,
        updated_at: new Date().toISOString(),
      },
    })
    const rows = normList(data)
    if (!rows.length) throw new Error('保存失败：记录不存在或无权访问')
    return rows[0]
  }

  const clientKey = row.client_key || row.localKey || null
  const payload = {
    entry_date: row.entry_date,
    kind: row.kind,
    content: row.content,
    done: !!row.done,
    timed: !!row.timed,
    timer_mode: row.timer_mode || 'stopwatch',
    target_seconds: row.target_seconds ?? null,
    sort_order: row.sort_order ?? 0,
    client_key: clientKey,
  }
  const path = clientKey ? 'entries?on_conflict=owner_id,client_key' : 'entries'
  const prefer = clientKey
    ? 'resolution=merge-duplicates,return=representation'
    : 'return=representation'
  const data = await cloud.rest(path, { method: 'POST', prefer, body: payload })
  return normList(data)[0]
}

export async function removeEntry(id) {
  if (isLocalMode()) {
    const db = readLocalDb()
    db.entries = db.entries.filter((e) => String(e.id) !== String(id))
    writeLocalDb(db)
    return []
  }
  await requireSession()
  if (!isNumericId(id)) return []
  return cloud.rest(`entries?id=eq.${encodeURIComponent(String(id))}`, {
    method: 'DELETE',
    prefer: 'return=representation',
  }).then(normList)
}

export async function insertSession(row) {
  if (isLocalMode()) {
    const db = readLocalDb()
    const created = normRow({
      id: nextLocalId(),
      entry_id: row.entry_id ?? null,
      entry_date: row.entry_date,
      title: row.title,
      mode: row.mode || 'stopwatch',
      started_at: row.started_at || new Date().toISOString(),
      ended_at: row.ended_at ?? null,
      duration_seconds: row.duration_seconds ?? 0,
      planned_seconds: row.planned_seconds ?? null,
    })
    db.sessions.push(created)
    writeLocalDb(db)
    return created
  }
  await requireSession()
  const entryId = isNumericId(row.entry_id) ? Number(row.entry_id) : null
  const data = await cloud.rest('time_sessions', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      entry_id: entryId,
      entry_date: row.entry_date,
      title: row.title,
      mode: row.mode || 'stopwatch',
      started_at: row.started_at || new Date().toISOString(),
      ended_at: row.ended_at ?? null,
      duration_seconds: row.duration_seconds ?? 0,
      planned_seconds: row.planned_seconds ?? null,
    },
  })
  return normList(data)[0]
}

export async function finishSession(id, patch) {
  return updateSession(id, {
    ended_at: patch.ended_at || new Date().toISOString(),
    duration_seconds: patch.duration_seconds ?? 0,
  })
}

export async function removeSession(id) {
  if (isLocalMode()) {
    const db = readLocalDb()
    db.sessions = db.sessions.filter((s) => String(s.id) !== String(id))
    writeLocalDb(db)
    return []
  }
  await requireSession()
  if (!isNumericId(id)) return []
  return cloud.rest(`time_sessions?id=eq.${encodeURIComponent(String(id))}`, {
    method: 'DELETE',
    prefer: 'return=representation',
  }).then(normList)
}

export async function updateSessionTitle(id, title) {
  return updateSession(id, { title })
}

export async function updateSession(id, patch) {
  if (isLocalMode()) {
    const db = readLocalDb()
    const idx = db.sessions.findIndex((s) => String(s.id) === String(id))
    if (idx >= 0) {
      db.sessions[idx] = normRow({ ...db.sessions[idx], ...patch })
      writeLocalDb(db)
      return db.sessions[idx]
    }
    return null
  }
  await requireSession()
  if (!isNumericId(id)) return null
  const allowed = {}
  for (const k of ['title', 'started_at', 'ended_at', 'duration_seconds', 'entry_date']) {
    if (patch[k] !== undefined) allowed[k] = patch[k]
  }
  const data = await cloud.rest(`time_sessions?id=eq.${encodeURIComponent(String(id))}`, {
    method: 'PATCH',
    prefer: 'return=representation',
    body: allowed,
  })
  return normList(data)[0] || null
}

export async function addTemplate(row) {
  if (isLocalMode()) {
    const db = readLocalDb()
    const created = normRow({
      id: nextLocalId(),
      title: row.title,
      mode: row.mode || 'stopwatch',
      planned_seconds: row.planned_seconds ?? null,
      sort_order: row.sort_order ?? 0,
      created_at: new Date().toISOString(),
    })
    db.templates.push(created)
    writeLocalDb(db)
    return created
  }
  await requireSession()
  const data = await cloud.rest('fixed_templates', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      title: row.title,
      mode: row.mode || 'stopwatch',
      planned_seconds: row.planned_seconds ?? null,
      sort_order: row.sort_order ?? 0,
    },
  })
  return normList(data)[0]
}

export async function removeTemplate(id) {
  if (isLocalMode()) {
    const db = readLocalDb()
    db.templates = db.templates.filter((t) => String(t.id) !== String(id))
    writeLocalDb(db)
    return []
  }
  await requireSession()
  if (!isNumericId(id)) return []
  return cloud.rest(`fixed_templates?id=eq.${encodeURIComponent(String(id))}`, {
    method: 'DELETE',
    prefer: 'return=representation',
  }).then(normList)
}
