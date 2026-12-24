import { useState } from 'react'
import { cloud } from '../cloud'

const EMAIL_KEY = 'daylog_last_email'

export default function Login({ onSignedIn, onUseLocal }) {
  const [mode, setMode] = useState('signin') // 'signin' | 'signup'
  const [email, setEmail] = useState(() => {
    try { return localStorage.getItem(EMAIL_KEY) || '' } catch { return '' }
  })
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setError('')
    setInfo('')
    const trimmedEmail = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('请输入正确的邮箱地址')
      return
    }
    if (password.length < 6) {
      setError('密码至少 6 位')
      return
    }
    setBusy(true)
    try {
      try { localStorage.setItem(EMAIL_KEY, trimmedEmail) } catch { /* ignore */ }
      if (mode === 'signup') {
        const { data, error: err } = await cloud.auth.signUp({ email: trimmedEmail, password })
        if (err) {
          setError(err.message || '注册失败，请重试')
        } else if (data?.session) {
          onSignedIn(data.user)
        } else {
          setInfo('注册成功！请打开你的邮箱点击确认链接，确认后切回「登录」即可开始同步。')
          setMode('signin')
        }
      } else {
        const { data, error: err } = await cloud.auth.signInWithPassword({ email: trimmedEmail, password })
        if (err) {
          const raw = err.message || ''
          if (/invalid login credentials/i.test(raw)) setError('邮箱或密码不正确（新用户请先切到「注册」）')
          else if (/email not confirmed/i.test(raw)) setError('该邮箱尚未确认，请先去收件箱点击确认链接')
          else setError(raw || '登录失败，请稍后重试')
        } else {
          onSignedIn(data?.user)
        }
      }
    } catch (err) {
      setError(err.message || '网络异常，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="brand-mark">◷</div>
        <h1>24小时日程本</h1>
        <p className="login-sub">随手记日记，一键转清单，24 小时圆形时钟复盘。<br />登录云端账号后，手机与电脑自动实时同步。</p>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            className={mode === 'signin' ? 'active' : ''}
            onClick={() => { setMode('signin'); setError(''); setInfo('') }}
          >登录</button>
          <button
            type="button"
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => { setMode('signup'); setError(''); setInfo('') }}
          >注册新账号</button>
        </div>

        <form onSubmit={submit}>
          <label className="field-label">邮箱</label>
          <input
            className="auth-input"
            type="email"
            autoComplete="email"
            placeholder="name@example.com"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setError('') }}
          />

          <label className="field-label">密码（至少 6 位）</label>
          <input
            className="auth-input"
            type="password"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            placeholder="输入密码"
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError('') }}
          />

          {info && <div className="form-info">{info}</div>}
          {error && <div className="form-error">{error}</div>}

          <button type="submit" className="btn-primary full" disabled={busy}>
            {busy ? '处理中…' : (mode === 'signup' ? '注册并开启云同步' : '登录并同步')}
          </button>
        </form>

        {onUseLocal && (
          <>
            <div className="divider"><span>或</span></div>
            <button type="button" className="btn-outline full" onClick={onUseLocal}>
              继续使用本地离线模式
            </button>
          </>
        )}
        <p className="login-foot">数据加密存储在你自己的 Supabase 云数据库中，开启 RLS 仅本人可见。</p>
      </div>
    </div>
  )
}
