import type { Topic } from '../types'

export function KanshanWordmark() {
  return (
    <span className="wordmark">
      <img src="/kanshan.png" alt="" width={32} height={32} draggable={false} />
      <span>看山有见</span>
    </span>
  )
}

export function TopicOrigin({ provenance }: { provenance: Topic['provenance'] }) {
  const isZhihu = provenance === 'zhihu'
  return <span className={`tag${isZhihu ? ' tag--zhihu' : ''}`}>{isZhihu ? '知乎讨论' : '演示样例'}</span>
}
