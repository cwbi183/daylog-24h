import { formatDuration } from '../utils'

function isQuickFocusTemplate(t) {
  const title = String(t?.title || '').trim()
  return title === '随手专注' || title.includes('随手专注')
}

// 位于「记录」页顶端的固定事项手帐印章栏：与「固定」页共用同一份 templates 数据，增删实时同步
export default function QuickFocusBar({ templates, onApply }) {
  if (!templates || templates.length === 0) return null

  const hero = templates.find(isQuickFocusTemplate) || null
  const others = hero ? templates.filter((t) => t.id !== hero.id) : templates

  return (
    <section className="quick-focus-bar" aria-label="固定事项快捷开始">
      {hero && (
        <div className="qfb-hero-wrap">
          <button
            type="button"
            className="qfb-hero-btn"
            onClick={() => onApply(hero)}
            title="点击立即开始计时，结束后可直接编辑具体事项内容"
          >
            <span className="qfb-hero-seal" aria-hidden="true">▶</span>
            <span className="qfb-hero-main">
              <strong>{hero.title}</strong>
              <small>
                {hero.mode === 'countdown' && hero.planned_seconds
                  ? `倒计时 ${formatDuration(hero.planned_seconds, true)} · 结束后补写事项`
                  : '结束后补写事项'}
              </small>
            </span>
          </button>
        </div>
      )}

      {others.length > 0 && (
        <div className="qfb-list">
          {others.map((t) => {
            const hasCountdown = t.mode === 'countdown' && !!t.planned_seconds
            return (
              <button
                key={t.id}
                type="button"
                className="qfb-chip"
                onClick={() => onApply(t)}
                title={`点击添加「${t.title}」到日程本底部并开始计时`}
              >
                <span className="qfb-chip-name">{t.title}</span>
                {hasCountdown && (
                  <>
                    <span className="qfb-chip-divider" aria-hidden="true" />
                    <span className="qfb-chip-meta">{formatDuration(t.planned_seconds, true)}</span>
                  </>
                )}
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
