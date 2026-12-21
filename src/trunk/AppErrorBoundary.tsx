import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  crashed: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { crashed: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { crashed: true, message: error?.message || 'Erreur inattendue.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[omni] UI boundary caught error', error, info.componentStack);
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <main className="omni-error-fallback" role="alert">
        <div className="omni-error-card">
          <div className="eyebrow">Un imprévu</div>
          <h1>L’application s’est arrêtée</h1>
          <p className="sub">
            Rien n’est perdu : votre session, votre panier et vos transactions en cours sont conservés en sécurité.
          </p>
          <div className="btnrow mt-10">
            <button
              type="button"
              className="btn"
              onClick={() => window.location.reload()}
            >
              Recharger
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => this.setState({ crashed: false, message: '' })}
            >
              Réessayer
            </button>
          </div>
        </div>
      </main>
    );
  }
}
