import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App.js';
import pageStyles from './components/PageContainer/PageContainer.module.css';

vi.mock('./lib/geolocation.js', () => ({ getCachedGeolocation: vi.fn(async () => null) }));

afterEach(() => {
  cleanup();
});

describe('App', () => {
  it('renders the search inside the page container', async () => {
    const { container } = render(<App />);

    const input = await screen.findByPlaceholderText('Digite o nome da cidade...');
    const page = container.firstElementChild;
    expect(page?.className).toBe(pageStyles.pageContainer);
    expect(page?.contains(input)).toBe(true);
  });
});
