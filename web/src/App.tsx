import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation, useNavigationType } from 'react-router-dom'
import { authProviders, fetchPreviewHot, getToken, SIGNED_OUT_KEY, track, USE_API, type AuthProviders } from './api/client'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Kanshan } from './components/Kanshan'
import { TabBar } from './components/TabBar'
import { NotFound } from './pages/NotFound'
import { Today } from './pages/Today'
import { StoreProvider } from './state/store'
import { useStore } from './state/context'
import { lazyPage } from './lazy'

const Explore = lazyPage(() => import('./pages/Explore').then(m => ({ default: m.Explore })))
const Interests = lazyPage(() => import('./pages/Interests').then(m => ({ default: m.Interests })))
const Login = lazyPage(() => import('./pages/Login').then(m => ({ default: m.Login })))
const Me = lazyPage(() => import('./pages/Me').then(m => ({ default: m.Me })))
const Notes = lazyPage(() => import('./pages/Notes').then(m => ({ default: m.Notes })))
const Questions = lazyPage(() => import('./pages/Questions').then(m => ({ default: m.Questions })))
const Review = lazyPage(() => import('./pages/Review').then(m => ({ default: m.Review })))
const SearchPage = lazyPage(() => import('./pages/SearchPage').then(m => ({ default: m.SearchPage })))
const SharePage = lazyPage(() => import('./pages/SharePage').then(m => ({ default: m.SharePage })))
const StatsPage = lazyPage(() => import('./pages/StatsPage').then(m => ({ default: m.StatsPage })))
const Thinking = lazyPage(() => import('./pages/Thinking').then(m => ({ default: m.Thinking })))
const TopicDetail = lazyPage(() => import('./pages/TopicDetail').then(m => ({ default: m.TopicDetail })))
const TopicSharePage = lazyPage(() => import('./pages/TopicSharePage').then(m => ({ default: m.TopicSharePage })))
const ZhihuCallback = lazyPage(() => import('./pages/ZhihuCallback').then(m => ({ default: m.ZhihuCallback })))

function Splash({ message = '正在恢复会话…' }: { message?: string }) {
  return (
    <div className="page center-col">
      <Kanshan mood="curious" size={88} />
      <p className="muted" role="status">{message}</p>
    </div>
  )
}

function RequireAuth({ children, zhihuRequired = false }: { children: ReactNode; zhihuRequired?: boolean }) {
  const { user, hydrated, enterAsGuest } = useStore()
  const location = useLocation()
  const [guestFailed, setGuestFailed] = useState(false)
  const starting = useRef(false)
  const manualEntry = USE_API && sessionStorage.getItem(SIGNED_OUT_KEY) === '1'

  useEffect(() => {
    if (!USE_API || !hydrated || user || manualEntry || zhihuRequired || starting.current) return
    starting.current = true
    enterAsGuest().catch(() => setGuestFailed(true))
  }, [hydrated, user, manualEntry, zhihuRequired, enterAsGuest])

  if (!hydrated) return <Splash />
  if (zhihuRequired && !user?.zhihuLinked) {
    const question = typeof location.state?.question === 'string' ? location.state.question : undefined
    return <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search + location.hash, question }} />
  }
  if (!user) {
    if (USE_API && !manualEntry && !guestFailed) return <Splash message="正在建立游客会话…" />
    return <Navigate to="/login" replace />
  }
  return <>{children}</>
}

function Workspace({ children }: { children?: ReactNode }) {
  const { pathname } = useLocation()
  const { loadMessageHistory } = useStore()
  const navigation = useNavigationType()
  const content = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)
  const detail = pathname.startsWith('/topic/')

  useEffect(() => {
    if (/^\/(thinking|notes|questions|stats)\/?$/i.test(pathname)) void loadMessageHistory().catch(() => {})
  }, [pathname, loadMessageHistory])

  useEffect(() => {
    if (previousPath.current === pathname) return
    previousPath.current = pathname
    if (navigation !== 'POP') {
      window.scrollTo({ top: 0, behavior: 'instant' })
      content.current?.focus({ preventScroll: true })
    } else if (document.activeElement !== content.current && !content.current?.contains(document.activeElement)) {
      content.current?.focus({ preventScroll: true })
    }
  }, [pathname, navigation])

  return (
    <div className={`app${detail ? ' app--reading' : ''}`}>
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <aside className="rail">
        <Link to="/" className="wordmark" aria-label="看山有见，回到今日话题">
          <img src="/kanshan.png" alt="" width={32} height={32} draggable={false} />
          <span>看山有见</span>
        </Link>
        <TabBar />
        <div className="rail-foot">
          <img src="/kanshan.png" alt="" width={44} height={62} draggable={false} />
          <p>先看清楚各种说法，再决定自己信哪一种。</p>
        </div>
      </aside>
      <main id="main-content" tabIndex={-1} ref={content}>
        <ErrorBoundary key={pathname}>
          <Suspense fallback={<Splash message="正在加载页面…" />}>{children ?? <Outlet />}</Suspense>
        </ErrorBoundary>
      </main>
    </div>
  )
}

function WithTabs({ zhihuRequired }: { zhihuRequired?: boolean }) {
  const { pathname, state } = useLocation()
  const { hydrated, user } = useStore()
  const home = pathname === '/'
  const explorePreview = /^\/explore\/?$/i.test(pathname) && !state?.question
  if (zhihuRequired && !user?.zhihuLinked && (home || explorePreview)) {
    if (!hydrated) return <Splash />
    return <Workspace>{home ? <Today preview /> : <Explore preview />}</Workspace>
  }
  return (
    <RequireAuth zhihuRequired={zhihuRequired}>
      <AppOpenOnce />
      <Workspace />
    </RequireAuth>
  )
}

function AppRoutes() {
  const { pathname, search, state } = useLocation()
  const legacyQuestion = /^\/explore\/?$/i.test(pathname) ? new URLSearchParams(search).get('q') : null
  const [providers, setProviders] = useState<AuthProviders | null>(USE_API ? null : { password: false, zhihu: true })
  const [providerError, setProviderError] = useState(false)
  useEffect(() => {
    const explorePreview = /^\/explore\/?$/i.test(pathname) && legacyQuestion === null && !state?.question
    if (USE_API && !getToken() && (pathname === '/' || explorePreview)) void fetchPreviewHot().catch(() => {})
  }, [pathname, legacyQuestion, state])
  useEffect(() => {
    if (!USE_API) return
    let active = true
    void authProviders().then(value => { if (active) setProviders(value) })
      .catch(() => { if (active) setProviderError(true) })
    return () => { active = false }
  }, [])
  if (pathname === '/login/zhihu') return <ZhihuCallback />
  if (legacyQuestion !== null) return <Navigate to="/explore" replace state={{ question: legacyQuestion.trim().slice(0, 200) }} />
  if (providerError) {
    return (
      <main className="page center-col">
        <p className="notice notice--error" role="alert">暂时无法加载登录方式。</p>
        <button className="btn btn--primary" onClick={() => window.location.reload()}>重试</button>
      </main>
    )
  }
  if (!providers) return <Splash message="正在加载登录方式…" />
  const { zhihuRequired } = providers

  return (
    <Routes>
      <Route path="/login" element={<Login providers={providers} />} />
      <Route path="/s/:id" element={zhihuRequired ? <RequireAuth zhihuRequired><SharePage /></RequireAuth> : <SharePage />} />
      <Route path="/t/:id" element={zhihuRequired ? <RequireAuth zhihuRequired><TopicSharePage /></RequireAuth> : <TopicSharePage />} />
      <Route element={<WithTabs zhihuRequired={zhihuRequired} />}>
        <Route index element={<Today />} />
        <Route path="interests" element={<Interests />} />
        <Route path="topic/:id" element={<TopicDetail />} />
        <Route path="explore" element={<Explore />} />
        <Route path="explore/hot/:hotId" element={<Explore />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="notes" element={<Notes />} />
        <Route path="questions" element={<Questions />} />
        <Route path="thinking" element={<Thinking />} />
        <Route path="review" element={<Review />} />
        <Route path="stats" element={<StatsPage />} />
        <Route path="me" element={<Me />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

/** 每个浏览器会话上报一次 app_open。 */
function AppOpenOnce() {
  const { user } = useStore()
  useEffect(() => {
    if (!user) return
    if (sessionStorage.getItem('kanshan-opened')) return
    sessionStorage.setItem('kanshan-opened', '1')
    void track('app_open')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])
  return null
}

export default function App() {
  return (
    <ErrorBoundary>
      <StoreProvider>
        <BrowserRouter>
          <div className="shell">
            <Suspense fallback={<Splash message="正在加载页面…" />}>
              <AppRoutes />
            </Suspense>
          </div>
        </BrowserRouter>
      </StoreProvider>
    </ErrorBoundary>
  )
}
