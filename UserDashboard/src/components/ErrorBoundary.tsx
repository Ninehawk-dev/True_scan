import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Keeps a bug in one screen from leaving the whole page blank. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : 'Something went wrong.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Dashboard error:', error, info.componentStack);
  }

  render() {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="center-page">
        <div className="signin panel" style={{ padding: 24 }}>
          <h2>This screen hit a problem</h2>
          <p className="small muted">
            Nothing you saved is lost. Reload to carry on; if it keeps happening, send this message: {this.state.message}
          </p>
          <div className="actions">
            <button type="button" className="btn primary" onClick={() => window.location.reload()}>
              Reload
            </button>
            <a className="btn" href="/">
              Back to the dashboard
            </a>
          </div>
        </div>
      </div>
    );
  }
}
