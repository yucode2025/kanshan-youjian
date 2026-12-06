import { Link } from 'react-router-dom'
import { Kanshan } from '../components/Kanshan'
import { usePageTitle } from '../hooks/usePageTitle'

export function NotFound() {
  usePageTitle('页面走丢了')
  return (
    <div className="page center-col">
      <Kanshan mood="surprised" size={110} />
      <h1 className="title">页面走丢了</h1>
      <p className="muted">这个地址不存在，可能是链接过期或输错了。</p>
      <Link to="/" className="btn btn--primary">
        回到今日话题
      </Link>
    </div>
  )
}
