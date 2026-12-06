import { Compass, House, NotebookPen, User } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'

const TABS = [
  { to: '/', label: '今日', icon: House, match: ['/', '/topic'] },
  { to: '/explore', label: '问看山', icon: Compass, match: ['/explore', '/search'] },
  { to: '/thinking', label: '我的思考', icon: NotebookPen, match: ['/thinking', '/notes', '/review', '/questions', '/stats'] },
  { to: '/me', label: '我的', icon: User, match: ['/me', '/interests'] },
]

export function TabBar() {
  const { pathname } = useLocation()
  return (
    <nav className="nav tabbar" aria-label="主导航">
      {TABS.map(({ to, label, icon: Icon, match }) => {
        const current = match.some(path => pathname === path || (path !== '/' && pathname.startsWith(`${path}/`)))
        return (
          <Link
            key={to}
            to={to}
            aria-current={current ? (to === pathname ? 'page' : 'location') : undefined}
            className={`tab${current ? ' active' : ''}`}
          >
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
            <span>{label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
