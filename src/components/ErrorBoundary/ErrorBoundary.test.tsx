import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reportError } from '../../lib/errorReporting.js';

import { ErrorBoundary } from './ErrorBoundary.js';

vi.mock('../../lib/errorReporting.js', () => ({ reportError: vi.fn() }));

afterEach(() => {
  cleanup();
});

function Broken(): never {
  throw new Error('render failed');
}

describe('ErrorBoundary', () => {
  it('renders its children when nothing fails', () => {
    render(
      <ErrorBoundary>
        <p>ok</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText('ok')).toBeTruthy();
  });

  it('reports a render error and offers to reload', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...location, reload });

    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert').textContent).toContain('Algo deu errado');
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'render failed' }),
      'boundary',
      { componentStack: expect.stringContaining('Broken') as string },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Recarregar' }));
    expect(reload).toHaveBeenCalled();
  });
});
