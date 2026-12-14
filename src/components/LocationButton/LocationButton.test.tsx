import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocationButton } from './LocationButton.js';

afterEach(() => {
  cleanup();
});

describe('LocationButton', () => {
  it('asks for the location when pressed', () => {
    const onLocate = vi.fn();
    render(<LocationButton onLocate={onLocate} />);

    const button = screen.getByRole('button', { name: 'Usar minha localização' });
    fireEvent.click(button);

    expect(onLocate).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-disabled')).toBe('false');
  });

  it('stays focusable but ignores presses while busy', () => {
    const onLocate = vi.fn();
    render(<LocationButton onLocate={onLocate} busy />);

    const button = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Usar minha localização',
    });
    fireEvent.click(button);

    expect(onLocate).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });
});
