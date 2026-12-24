import { useEffect, useRef, useState } from 'react'
import { useDaylog } from './hooks/useDaylog'
import { clipSessionToDate, formatDuration, localDateKey, prettyDate, shiftDateKey } from './utils'
import Login from './components/Login'
import EntryEditor from './components/EntryEditor'
import Clock24h from './components/Clock24h'
import FixedTemplates from './components/FixedTemplates'
import QuickFocusBar from './components/QuickFocusBar'
import SearchModal from './components/SearchModal'

const PAPER_THEMES = [
  { id: 'warm', label: '京都暖纸', swatch: '#f6f1e6' },
  { id: 'nordic', label: '北欧极简', swatch: '#eef1f4' },
  { id: 'kraft', label: '复古手帐', swatch: '#eadcc6' },
]

export default function App() {
  const importInputRef = useRef(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [paperTheme, setPaperTheme] = useState(() => {
    try { return localStorage.getItem('daylog_paper_theme') || 'warm' } catch { return 'warm' }
  })
  const app = useDaylog()
  const { user, authReady, data, dayRows, runningSessions, syncState, syncError, date, tab, setTab, now, toast } = app

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault()
      setInstallPrompt(e)
    }
    const onInstalled = () => setInstallPrompt(null)
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  async function handleInstallApp() {
    if (!installPrompt) return
    installPrompt.prompt()
    try { await installPrompt.userChoice } catch { /* ignore */ }
    setInstallPrompt(null)
  }

  useEffect(() => {
    document.documentElement.dataset.theme = paperTheme
    try { localStorage.setItem('daylog_paper_theme', paperTheme) } catch { /* ignore */ }
  }, [paperTheme])

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!authReady) {
    return <div className="boot"><div className="brand-mark">◷</div><p>正在打开日程本…</p></div>
  }
  if (!user) {
    return <Login onSignedIn={app.signInCloud} onUseLocal={app.enterLocalMode} />
  }

  const daySessions = data.sessions.filter((s) => s.entry_date === date)
  const totalToday = data.sessions.reduce((acc, s) => {
    const clipped = clipSessionToDate(s, date, now)
    return acc + (clipped ? clipped.seconds : 0)
  }, 0)

  const syncLabel = user.local
    ? '本地已保存'
    : syncState === 'syncing' ? '同步中…'
    : syncState === 'offline' ? '离线·已缓存'
    : syncState === 'error' ? '同步异常' : '已同步'

  const entryTitleById = new Map(
    data.entries
      .filter((e) => e.id && String(e.content || '').trim())
      .map((e) => [String(e.id), String(e.content).trim()])
  )

  const isSecondSpread = tab === 'fixed' || tab === 'account'

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="date-nav">
          <button className="nav-arrow" title="前一天" onClick={() => app.changeDate(shiftDateKey(date, -1))}>‹</button>
          <div className="date-center">
            <span className="date-title">{prettyDate(date)}</span>
            <input
              className="date-picker"
              type="date"
              value={date}
              onChange={(e) => e.target.value && app.changeDate(e.target.value)}
              title="选择日期"
            />
          </div>
          <button className="nav-arrow" title="后一天" onClick={() => app.changeDate(shiftDateKey(date, 1))}>›</button>
          {date !== localDateKey() && <button className="today-btn" onClick={() => app.changeDate(localDateKey())}>今天</button>}
        </div>

        <nav className="desktop-spread-nav" aria-label="双页切换">
          <button
            type="button"
            className={!isSecondSpread ? 'active' : ''}
            onClick={() => { app.flushAllDirty(); setTab('record') }}
          >记录 · 时钟</button>
          <button
            type="button"
            className={isSecondSpread ? 'active' : ''}
            onClick={() => { app.flushAllDirty(); setTab('fixed') }}
          >固定 · 我的</button>
        </nav>

        <div className="top-right">
          <div className="theme-swatches" role="group" aria-label="纸张风格">
            {PAPER_THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`theme-dot ${paperTheme === t.id ? 'active' : ''}`}
                style={{ background: t.swatch }}
                title={`纸张风格：${t.label}`}
                aria-label={t.label}
                onClick={() => setPaperTheme(t.id)}
              />
            ))}
          </div>
          <button
            type="button"
            className="search-trigger"
            onClick={() => setSearchOpen(true)}
            title="搜索历史日记与待办 (⌘F / Ctrl+F)"
          >
            <span>⌕</span>
            <span className="search-trigger-label">搜索</span>
          </button>
          <button
            className={`sync-badge ${user.local ? 'synced' : syncState}`}
            onClick={() => { app.flushAllDirty(); app.sync() }}
            title={user.local ? '数据自动保存在本机浏览器，点击立即保存' : (syncError || '点击立即同步')}
          >
            <span className="dot" />{syncLabel}
          </button>
          <button
            className="avatar"
            title={isSecondSpread ? '返回记录与时钟' : '账号与固定事项'}
            onClick={() => {
              app.flushAllDirty()
              if (window.innerWidth >= 900 && isSecondSpread) setTab('record')
              else setTab('account')
            }}
          >
            {(user.name || user.phone || user.email || '我').slice(0, 1).toUpperCase()}
          </button>
        </div>
      </header>

      {runningSessions.length > 0 && (
        <div className="running-bars">
          {runningSessions.map((s) => {
            const elapsed = Math.max(0, (now - new Date(s.started_at).getTime()) / 1000)
            const isCountdown = s.mode === 'countdown' && !!s.planned_seconds
            const display = isCountdown
              ? formatDuration(Math.max(0, s.planned_seconds - elapsed))
              : formatDuration(elapsed)
            return (
              <div className="running-bar" key={s.id}>
                <span className="pulse" />
                <span className={`running-mode ${isCountdown ? 'countdown' : ''}`}>
                  {isCountdown ? '倒计时' : '正计时'}
                </span>
                <span className="running-title">
                  {(s.entry_id && entryTitleById.get(String(s.entry_id))) || s.title}
                </span>
                <span className="running-time">
                  {isCountdown ? `剩 ${display}` : display}
                </span>
                <button className="btn-timer stop small" onClick={() => app.stopTimer(s)}>结束</button>
              </div>
            )
          })}
        </div>
      )}

      <main className="workspace">
        {isSecondSpread ? (
          <>
            <div className={`col-left ${tab === 'fixed' ? 'mobile-visible' : ''}`}>
              <FixedTemplates
                templates={data.templates}
                onApply={app.applyTemplate}
                onAdd={app.addTemplate}
                onDelete={app.deleteTemplate}
              />
            </div>

            <div className={`col-right ${tab === 'account' ? 'mobile-visible' : ''}`}>
              <section className="account-panel">
                <h2>{user.local ? '本机数据与设置' : '账号与同步'}</h2>
                <div className="account-row"><span>当前模式</span><strong>{user.local ? '本地离线模式' : (user.name || user.phone || user.email || '已登录')}</strong></div>
                <div className="account-row"><span>保存状态</span><strong>{syncLabel}</strong></div>
                <div className="account-row"><span>今日计时</span><strong>{formatDuration(totalToday, true)}</strong></div>
                {user.local ? (
                  <>
                    <button className="btn-primary full" onClick={app.signOut}>登录云端账号（开启手机同步）</button>
                    <button className="btn-outline full" onClick={app.exportBackup}>导出数据备份 (JSON)</button>
                    <button className="btn-outline full" onClick={() => importInputRef.current?.click()}>导入数据备份</button>
                    <input
                      ref={importInputRef}
                      type="file"
                      accept="application/json,.json"
                      hidden
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; app.importBackupFile(f) }}
                    />
                  </>
                ) : (
                  <>
                    <button className="btn-outline full" onClick={() => app.sync()}>立即同步</button>
                    {app.hasLocalOfflineData && (
                      <button className="btn-primary full" onClick={app.uploadLocalToCloud}>将本机离线记录上传到云端</button>
                    )}
                    <button className="btn-outline full" onClick={app.exportBackup}>导出数据备份 (JSON)</button>
                    <button className="btn-outline full" onClick={app.enterLocalMode}>切换为本地离线模式</button>
                    <button className="btn-danger full" onClick={app.signOut}>退出登录</button>
                  </>
                )}
                {installPrompt && (
                  <button className="btn-primary full" onClick={handleInstallApp}>
                    📲 安装到手机/电脑桌面
                  </button>
                )}
                <div className="help-box">
                  <h3>添加到手机桌面（像 App 一样全屏打开）</h3>
                  <p>
                    请先用<strong>系统浏览器 / Chrome / Edge</strong>打开本页（不要停留在微信内置浏览器，微信右上角点「··· → 在默认浏览器中打开」）。
                    荣耀浏览器：底部菜单 <strong>≡ → 添加到桌面 / 书签→桌面快捷方式</strong>；Chrome / Edge：右上角菜单 <strong>⋮ → 安装应用</strong>（或直接点上方安装按钮）。
                  </p>
                </div>
              </section>
            </div>
          </>
        ) : (
          <>
            <div className={`col-left ${tab === 'record' ? 'mobile-visible' : ''}`}>
              <QuickFocusBar
                templates={data.templates}
                onApply={app.applyTemplate}
              />
              <EntryEditor
                date={date}
                rows={dayRows}
                sessions={daySessions}
                now={now}
                autoFocusTarget={app.autoFocusTarget}
                onAutoFocusDone={() => app.setAutoFocusTarget(null)}
                yesterdayPendingTodos={app.yesterdayPendingTodos}
                onCarryOverYesterday={app.carryOverYesterdayTodos}
                onDismissCarryOver={app.dismissCarryOver}
                onLineChange={app.onLineChange}
                onFlushLine={app.commitLine}
                onInsertLine={app.insertLineAfter}
                onMergeLine={app.mergeLineWithPrev}
                onMoveLine={app.moveLine}
                onReorderLine={app.reorderLine}
                onUpdateLine={app.updateLine}
                onDeleteLine={app.deleteLine}
                onStartTimer={app.startTimerForLine}
                onStopTimer={app.stopTimer}
                onDeleteSession={app.deleteSession}
              />
            </div>

            <div className={`col-right ${tab === 'stats' ? 'mobile-visible' : ''}`}>
              <Clock24h
                date={date}
                entries={data.entries}
                sessions={data.sessions}
                now={now}
                onSelectDate={app.changeDate}
                onDeleteSession={app.deleteSession}
                onAddManualSession={app.addManualSession}
                onUpdateSessionRange={app.updateSessionRange}
              />
            </div>
          </>
        )}
      </main>

      <SearchModal
        open={searchOpen}
        entries={data.entries}
        onClose={() => setSearchOpen(false)}
        onSelect={app.jumpToEntry}
      />

      <nav className="bottom-nav">
        <button className={tab === 'record' ? 'active' : ''} onClick={() => setTab('record')}><span>✎</span>记录</button>
        <button className={tab === 'stats' ? 'active' : ''} onClick={() => { app.flushAllDirty(); setTab('stats') }}><span>◷</span>24小时</button>
        <button className={tab === 'fixed' ? 'active' : ''} onClick={() => { app.flushAllDirty(); setTab('fixed') }}><span>▤</span>固定</button>
        <button className={tab === 'account' ? 'active' : ''} onClick={() => { app.flushAllDirty(); setTab('account') }}><span>◎</span>我的</button>
      </nav>

      {toast && (
        <div className="toast">
          <span>{toast.text}</span>
          {toast.undo && (
            <button className="toast-undo" onClick={toast.undo}>撤销</button>
          )}
        </div>
      )}
    </div>
  )
}
