import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';

interface Props {
  children: ReactNode;
  onClose: () => void;
  title?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class QrErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Le module caméra a rencontré une erreur inattendue.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[omni] qr scanner error boundary', error, info.componentStack);
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <section className="sheet h-mid" role="dialog" aria-modal="false" aria-label={this.props.title ?? 'Scanner QR indisponible'}>
        <div className="handle" />
        <div className="sheet-head">
          <div>
            <div className="eyebrow">Scanner QR</div>
            <h1>{this.props.title ?? 'Caméra temporairement indisponible'}</h1>
          </div>
          <button type="button" className="sheet-close" onClick={this.props.onClose} aria-label="Fermer">
            <X size={15} />
          </button>
        </div>
        <div className="qrscan-stage">
          <div className="qrscan-empty">
            <AlertTriangle size={26} aria-hidden="true" />
            <p>Le lecteur QR ne peut pas démarrer ici.</p>
            <small>{this.state.message}</small>
            <div className="qr-boundary-actions">
              <button type="button" className="btn sm btn-auto" onClick={this.handleRetry}>
                <RefreshCw size={14} /> Réessayer
              </button>
              <button type="button" className="btn ghost sm btn-auto" onClick={this.props.onClose}>
                Fermer
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }
}
