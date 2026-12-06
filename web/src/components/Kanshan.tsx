import { useState, type ReactNode } from 'react'
import type { Mood } from '../types'

const LABEL: Record<Mood, string> = {
  curious: '好奇',
  thinking: '思考中',
  surprised: '惊讶',
  happy: '开心',
}

const SRC = '/kanshan.png'

export function Kanshan({
  mood = 'curious',
  size = 72,
  decorative = false,
}: {
  mood?: Mood
  size?: number
  decorative?: boolean
}) {
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  return (
    <div
      className={`kanshan mood-${mood}`}
      data-mood={mood}
      style={{ width: size, height: size }}
      title={decorative ? undefined : `看山 · ${LABEL[mood]}`}
      aria-hidden={decorative ? true : undefined}
    >
      {failed ? (
        <span className="kanshan-fallback" aria-label={decorative ? undefined : '看山'} role={decorative ? undefined : 'img'} />
      ) : (
        <img
          key={attempt}
          src={attempt ? `${SRC}?r=${attempt}` : SRC}
          alt={decorative ? '' : '看山'}
          width={size}
          height={size}
          draggable={false}
          onError={() => (attempt < 1 ? setAttempt(attempt + 1) : setFailed(true))}
        />
      )}
    </div>
  )
}

export function KanshanSays({ mood, children, size = 32 }: { mood?: Mood; children: ReactNode; size?: number }) {
  return (
    <div className="says msg">
      <Kanshan mood={mood} size={size} />
      <div className="msg__body bubble">{children}</div>
    </div>
  )
}
