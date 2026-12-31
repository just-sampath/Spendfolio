import { Component } from 'react'
import type { ReactNode } from 'react'
import { Button } from './button'

class ViewLoadError extends Error {}

/** A rejected lazy import stays rejected for this page. An ordinary render error
 * can be retried by remounting just the view. Never retain the original error. */
export function loadView<Module>(load: () => Promise<Module>): Promise<Module> {
  return load().catch(() => {
    throw new ViewLoadError()
  })
}

interface BoundaryProps {
  scope: 'screen' | 'editor' | 'app'
  children: ReactNode
  onToday?: () => void
  onClose?: () => void
  onFailure?: () => void
  onRetry?: () => void
}
interface BoundaryState {
  failure?: 'load' | 'render'
}

const titles = {
  screen: 'This screen couldn’t open',
  editor: 'This editor couldn’t open',
  app: 'Spendfolio couldn’t open',
}

export class RecoveryBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = {}

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { failure: error instanceof ViewLoadError ? 'load' : 'render' }
  }

  componentDidCatch() {
    this.props.onFailure?.()
  }

  retry = () => {
    if (this.props.scope === 'app' || this.state.failure === 'load') {
      window.location.reload()
      return
    }
    this.props.onRetry?.()
    this.setState({ failure: undefined })
  }

  render() {
    if (!this.state.failure) return this.props.children
    const { scope, onToday, onClose } = this.props
    const reload = scope === 'app' || this.state.failure === 'load'
    const title = titles[scope]
    const headingId = 'recovery-' + scope
    const description = reload
      ? 'Trying again reloads the app. Unsaved text will be lost.'
      : scope === 'editor'
        ? 'Unsaved edits may have been lost. If you were saving, check Activity before recording the entry again.'
        : 'You can retry this screen or use another part of your money book.'
    const panel = (
      <section className="panel" aria-labelledby={headingId}>
        <header className="panel-head">
          <div>{scope === 'app' ? <h1 id={headingId}>{title}</h1> : <h2 id={headingId}>{title}</h2>}</div>
        </header>
        <p className="notice error" role="alert">
          {description}
        </p>
        <div className="toolbar">
          <Button tone="primary" onClick={this.retry}>
            Try again
          </Button>
          {onToday && <Button onClick={onToday}>Go to Today</Button>}
          {onClose && <Button onClick={onClose}>Close editor</Button>}
        </div>
      </section>
    )
    return scope === 'app' ? <main className="content">{panel}</main> : panel
  }
}
