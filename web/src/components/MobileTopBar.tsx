import { ChevronLeft, Search, Share2 } from 'lucide-react'
import { Link } from 'react-router-dom'

export function MobileMasthead({ hideSearch = false }: { hideSearch?: boolean }) {
  return (
    <header className="topbar topbar--masthead">
      <Link className="wordmark" to="/">
        <img src="/kanshan.png" alt="" width={26} height={26} />
        看山有见
      </Link>
      {!hideSearch && (
        <Link className="icon-btn" to="/search" aria-label="站内搜索">
          <Search size={20} aria-hidden="true" />
        </Link>
      )}
    </header>
  )
}

export function MobileTopicBar({
  title,
  onBack,
  onShare,
  shareBusy = false,
}: {
  title: string
  onBack: () => void
  onShare?: () => void
  shareBusy?: boolean
}) {
  return (
    <header className="topbar">
      <button type="button" className="btn btn--quiet" onClick={onBack}>
        <ChevronLeft size={18} aria-hidden="true" />
        返回
      </button>
      <span className="topbar__title" aria-hidden="true" data-title={title} />
      {onShare && (
        <button type="button" className="icon-btn" onClick={onShare} disabled={shareBusy} aria-label="分享话题">
          <Share2 size={18} aria-hidden="true" />
        </button>
      )}
    </header>
  )
}
