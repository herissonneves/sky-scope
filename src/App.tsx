import { ErrorBoundary } from './components/ErrorBoundary/ErrorBoundary.js';
import { PageContainer } from './components/PageContainer/PageContainer.js';

export function App() {
  return (
    <ErrorBoundary>
      <PageContainer />
    </ErrorBoundary>
  );
}
