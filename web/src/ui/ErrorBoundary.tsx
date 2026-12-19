import { Component, type ErrorInfo, type ReactNode } from 'react'

import { Icon } from './controls.tsx'

interface Props {
  children: ReactNode
  /** Shown instead of the full-page message, for example to close the editor. */
  onError?: (error: unknown) => void
}

interface State {
  error: unknown
}

/** Keeps an unexpected bug from blanking the whole window. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { error }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack)
    this.props.onError?.(error)
  }

  render() {
    if (this.state.error === null) return this.props.children
    if (this.props.onError) return null
    const message = this.state.error instanceof Error ? this.state.error.message : String(this.state.error)
    return (
      <div className="empty" role="alert" style={{ minHeight: '100vh' }}>
        <Icon name="triangle-exclamation" />
        <h1>Qualcosa è andato storto</h1>
        <p>Gli sticker salvati non sono stati toccati. Ricarica la pagina per continuare.</p>
        <p className="faint" style={{ fontSize: 12.5 }}>
          <span className="code">{message}</span>
        </p>
        <div className="empty-actions">
          <button type="button" className="btn btn-primary btn-large" onClick={() => location.reload()}>
            <Icon name="rotate-right" />
            Ricarica
          </button>
        </div>
      </div>
    )
  }
}
