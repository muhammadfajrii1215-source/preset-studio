import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Terjadi kesalahan yang tidak terduga.',
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Preset Studio ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px',
          background: '#f8fafc',
          color: '#0f172a',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: '460px',
            width: '100%',
            padding: '28px',
            borderRadius: '16px',
            border: '2px solid #0f172a',
            background: '#ffffff',
            boxShadow: '6px 6px 0 #0f172a',
          }}
        >
          <h1 style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 800 }}>
            Preset Studio mengalami kendala
          </h1>
          <p style={{ margin: '0 0 16px', fontSize: '14px', lineHeight: 1.5, color: '#475569' }}>
            {this.state.message}
          </p>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                padding: '9px 16px',
                borderRadius: '10px',
                border: '2px solid #0f172a',
                background: '#22c55e',
                color: '#0f172a',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Coba Lagi
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                padding: '9px 16px',
                borderRadius: '10px',
                border: '2px solid #0f172a',
                background: '#ffffff',
                color: '#0f172a',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      </div>
    );
  }
}
