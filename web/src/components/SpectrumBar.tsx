import type { Stance } from '../types'
import { stanceAxisClass, stanceNeedlePercent } from '../utils'

interface SpectrumBarProps {
  stances: Stance[]
  selectedStanceId?: string
  variant?: 'lg' | 'row'
  showNeedle?: boolean
  showLegend?: boolean
  showPercent?: boolean
  ariaLabel?: string
}

export function SpectrumBar({
  stances,
  selectedStanceId,
  variant = 'lg',
  showNeedle = false,
  showLegend = false,
  showPercent = true,
  ariaLabel,
}: SpectrumBarProps) {
  const total = stances.reduce((sum, s) => sum + Math.max(0, s.share), 0)
  if (stances.length === 0 || total <= 0) return null

  const needle = stanceNeedlePercent(stances, selectedStanceId)
  const selectedLabel = stances.find((s) => s.id === selectedStanceId)?.label
  const defaultLabel = `观点分布：${stances.map((s) => `${s.label}${showPercent ? ` ${s.share}%` : ''}`).join('，')}${selectedLabel ? `。你的选择是${selectedLabel}` : ''}`

  const bar = (
    <div
      className={`spectrum ${variant === 'lg' ? 'spectrum--lg' : 'spectrum--row'}`}
      role={variant === 'lg' ? 'img' : undefined}
      aria-label={variant === 'lg' ? (ariaLabel ?? defaultLabel) : undefined}
      aria-hidden={variant === 'row' ? true : undefined}
    >
      {stances.map((s, i) => s.share > 0 && (
        <i key={s.id} className={stanceAxisClass(stances, i)} style={{ width: `${(s.share / total) * 100}%` }} />
      ))}
      {!showNeedle && needle !== null && (
        <span className="spectrum__you" style={{ left: `${needle}%` }} />
      )}
    </div>
  )

  return (
    <>
      {showNeedle && needle !== null ? (
        <div className="needle">
          <span className="needle__mark" style={{ left: `${needle}%` }} aria-hidden="true"><b>你</b></span>
          {bar}
        </div>
      ) : bar}
      {showLegend && (
        <div className="legend">
          {stances.map((s, i) => (
            <span key={s.id}>
              <i className={stanceAxisClass(stances, i)} aria-hidden="true" />
              {s.label}
              {showPercent && <b>{s.share}%</b>}
            </span>
          ))}
        </div>
      )}
    </>
  )
}
