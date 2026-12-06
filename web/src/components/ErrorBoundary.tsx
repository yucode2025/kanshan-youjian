import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Kanshan } from './Kanshan'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/** 错误边界：子树渲染抛错时展示兜底页，保留导航壳层。 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  reset = () => this.setState({ error: null })

  render() {
    if (this.state.error) {
      return (
        <div className="page center-col">
          <Kanshan mood="surprised" size={110} />
          <h1 className="title">页面出错了</h1>
          <p className="muted">看山被绊了一下。请刷新重试，若反复出现请反馈。</p>
          <button className="btn btn--primary" onClick={this.reset}>
            重试
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
