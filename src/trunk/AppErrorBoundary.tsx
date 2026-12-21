import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Erreur inattendue.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[omni] UI boundary caught error', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="omni-error-fallback" role="alert">
          <div className="omni-error-card">
            <span className="section-kicker">Omni</span>
            <h1>Impossible d’afficher l’interface</h1>
            <p className="muted">{this.state.message}</p>
            <button
              type="button"
              className="btn primary-button"
              onClick={() => window.location.reload()}
            >
              Recharger
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
