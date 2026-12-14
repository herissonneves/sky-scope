import { Component, type ErrorInfo, type ReactNode } from 'react';

import { reportError } from '../../lib/errorReporting.js';

import styles from './ErrorBoundary.module.css';

export interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  failed: boolean;
}

/** Catches render errors below it, reports them, and shows a way out instead of a blank page. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError(error, 'boundary', { componentStack: info.componentStack });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className={styles.errorBoundary}>
        <p className={styles.errorBoundary__message}>
          Algo deu errado ao mostrar a página. O erro foi registrado.
        </p>
        <button
          type="button"
          className={styles.errorBoundary__button}
          onClick={() => location.reload()}
        >
          Recarregar
        </button>
      </div>
    );
  }
}
