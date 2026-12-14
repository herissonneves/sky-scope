/**
 * Sends browser errors to `/api/client-error` (see `api/client-error.ts`), which writes them to
 * the Vercel function logs. Fire-and-forget: reporting never throws and never blocks the page.
 */

export type ErrorSource = 'boundary' | 'error' | 'unhandledrejection';

const ENDPOINT = '/api/client-error';

/** A crash loop must not flood the endpoint: at most this many reports per page load. */
export const MAX_REPORTS_PER_PAGE = 5;

let sent = 0;

/** For tests: forget how many reports this page has sent. */
export function resetErrorReporting(): void {
  sent = 0;
}

function describe(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: `${error.name}: ${error.message}`, stack: error.stack };
  }
  return { message: typeof error === 'string' ? error : (JSON.stringify(error) ?? String(error)) };
}

export function reportError(
  error: unknown,
  source: ErrorSource,
  { componentStack }: { componentStack?: string | null } = {},
): void {
  if (sent >= MAX_REPORTS_PER_PAGE) return;
  sent += 1;

  try {
    const body = JSON.stringify({
      source,
      ...describe(error),
      ...(componentStack ? { componentStack } : {}),
      // Path only: the query string can hold what the user typed.
      url: location.pathname,
      // Which deploy crashed; source maps for it are in the build (`build.sourcemap: 'hidden'`).
      release: import.meta.env.VITE_RELEASE,
    });
    const blob = new Blob([body], { type: 'application/json' });
    if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(ENDPOINT, blob)) return;
    void fetch(ENDPOINT, { method: 'POST', body, keepalive: true }).catch(() => undefined);
  } catch {
    // Reporting is best effort.
  }
}

/** Reports uncaught errors and unhandled promise rejections. Returns a function that removes the listeners. */
export function installGlobalErrorReporting(target: Window = window): () => void {
  const onError = (event: ErrorEvent) => reportError(event.error ?? event.message, 'error');
  const onRejection = (event: PromiseRejectionEvent) =>
    reportError(event.reason, 'unhandledrejection');

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
