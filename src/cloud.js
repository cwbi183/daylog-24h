// Supabase 云端客户端（零第三方 SDK 依赖，基于标准 Auth + PostgREST 接口）
// 仅包含可公开的 Project URL 与 Publishable Key，所有数据均受数据库行级权限（RLS）保护

const SESSION_KEY = 'daylog_sb_session_v1'

export const supabaseConfig = {
  url: 'https://wjynvxbftnpywkpuwfrb.supabase.co',
  publishableKey: 'sb_publishable_6Kc-90hj6jYkAyKNJDoe4w_fEvwvxoX',
}

function readStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeStoredSession(session) {
  try {
    if (!session) localStorage.removeItem(SESSION_KEY)
    else localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch { /* ignore */ }
}

function normalizeSession(payload) {
  if (!payload?.access_token) return null
  const expiresIn = Number(payload.expires_in || 3600)
  const expiresAt = payload.expires_at
    ? Number(payload.expires_at)
    : Math.floor(Date.now() / 1000) + expiresIn
  return {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token || null,
    expires_at: expiresAt,
    user: payload.user || null,
  }
}

async function authFetch(path, { method = 'POST', body, token } = {}) {
  const headers = {
    apikey: supabaseConfig.publishableKey,
    'Content-Type': 'application/json',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${supabaseConfig.url}/auth/v1${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
  if (!res.ok) {
    const msg = json?.msg || json?.error_description || json?.message || `认证请求失败 (${res.status})`
    return { data: null, error: { message: msg, status: res.status } }
  }
  return { data: json, error: null }
}

// 处理邮箱验证链接跳回时的 #access_token=... 参数
async function consumeHashSession() {
  if (typeof location === 'undefined' || !location.hash || !location.hash.includes('access_token=')) return null
  const params = new URLSearchParams(location.hash.slice(1))
  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  const expiresIn = Number(params.get('expires_in') || 3600)
  if (!accessToken) return null
  const { data: user } = await authFetch('/user', { method: 'GET', token: accessToken })
  const session = normalizeSession({
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
    user: user || null,
  })
  if (session) {
    writeStoredSession(session)
    try { history.replaceState(null, '', `${location.pathname}${location.search}`) } catch { /* ignore */ }
  }
  return session
}

async function refreshSession(refreshToken) {
  if (!refreshToken) return null
  const { data, error } = await authFetch('/token?grant_type=refresh_token', {
    body: { refresh_token: refreshToken },
  })
  if (error || !data?.access_token) {
    writeStoredSession(null)
    return null
  }
  const next = normalizeSession(data)
  writeStoredSession(next)
  return next
}

async function getValidSession() {
  const fromHash = await consumeHashSession()
  if (fromHash) return fromHash
  let session = readStoredSession()
  if (!session?.access_token) return null
  const nowSec = Math.floor(Date.now() / 1000)
  if (session.expires_at && session.expires_at - nowSec < 60) {
    session = await refreshSession(session.refresh_token)
  }
  if (session && !session.user) {
    const { data: user } = await authFetch('/user', { method: 'GET', token: session.access_token })
    if (user) {
      session = { ...session, user }
      writeStoredSession(session)
    }
  }
  return session
}

export const cloud = {
  auth: {
    async getSession() {
      const session = await getValidSession()
      return { data: session, error: null }
    },

    async signUp({ email, password }) {
      const redirectTo = typeof location !== 'undefined' && location.protocol.startsWith('http')
        ? `${location.origin}${location.pathname}`
        : undefined
      const { data, error } = await authFetch('/signup', {
        body: { email, password, ...(redirectTo ? { options: { emailRedirectTo: redirectTo } } : {}) },
      })
      if (error) return { data: null, error }
      const session = normalizeSession(data)
      if (session) {
        writeStoredSession(session)
        return { data: { session, user: session.user, needsConfirmation: false }, error: null }
      }
      // Supabase 开启邮箱验证时，signup 返回 user 但尚无 session
      return { data: { session: null, user: data?.user || data, needsConfirmation: true }, error: null }
    },

    async signInWithPassword({ email, password }) {
      const { data, error } = await authFetch('/token?grant_type=password', {
        body: { email, password },
      })
      if (error) return { data: null, error }
      const session = normalizeSession(data)
      writeStoredSession(session)
      return { data: { session, user: session?.user || null }, error: null }
    },

    async signOut() {
      const session = readStoredSession()
      if (session?.access_token) {
        await authFetch('/logout', { token: session.access_token }).catch(() => {})
      }
      writeStoredSession(null)
      return { error: null }
    },
  },

  // 通用 PostgREST 请求封装（自动附带 JWT、处理 401 刷新重试）
  async rest(path, { method = 'GET', body, prefer } = {}) {
    let session = await getValidSession()
    if (!session?.access_token) {
      const err = new Error('请先登录云端账号')
      err.kind = 'unauthenticated'
      throw err
    }

    const doRequest = async (accessToken) => {
      const headers = {
        apikey: supabaseConfig.publishableKey,
        Authorization: `Bearer ${accessToken}`,
      }
      if (body !== undefined) headers['Content-Type'] = 'application/json'
      if (prefer) headers.Prefer = prefer
      return fetch(`${supabaseConfig.url}/rest/v1/${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
    }

    let res = await doRequest(session.access_token)
    if (res.status === 401 && session.refresh_token) {
      const refreshed = await refreshSession(session.refresh_token)
      if (refreshed?.access_token) {
        res = await doRequest(refreshed.access_token)
      }
    }

    if (res.status === 401) {
      writeStoredSession(null)
      const err = new Error('登录状态已过期，请重新登录')
      err.kind = 'unauthenticated'
      throw err
    }

    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* ignore */ }
    if (!res.ok) {
      const err = new Error(json?.message || json?.details || json?.hint || `云端操作失败 (${res.status})`)
      err.code = json?.code
      err.status = res.status
      throw err
    }
    return json
  },
}
