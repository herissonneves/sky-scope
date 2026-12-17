import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App.js';
import pageStyles from './components/PageContainer/PageContainer.module.css';
import { fetchCityCandidates, fetchWeatherForPlace } from './lib/index.js';
import { recifeGeo, recifeWeather } from './test/fixtures.js';

vi.mock('./lib/geolocation.js', () => ({
  getCachedGeolocation: vi.fn(() => Promise.resolve(null)),
  getGeolocationPermission: vi.fn(() => Promise.resolve('prompt')),
  isGeolocationSupported: vi.fn(() => true),
}));
vi.mock('./lib/index.js', () => ({
  fetchCityCandidates: vi.fn(),
  fetchWeatherForCoordinates: vi.fn(),
  fetchWeatherForPlace: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

/** Runs axe on the page. Contrast needs real layout and colours, which jsdom doesn't have. */
async function axeViolations(container: Element): Promise<string[]> {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  return results.violations.map((v) => `${v.id}: ${v.help}`);
}

async function search(city: string) {
  await waitFor(() => expect(screen.getByRole('search').getAttribute('aria-busy')).toBe('false'));
  fireEvent.change(screen.getByRole('textbox', { name: 'Nome da cidade' }), {
    target: { value: city },
  });
  fireEvent.submit(screen.getByRole('search'));
}

describe('App', () => {
  it('renders the search inside the main landmark, under a heading', async () => {
    render(<App />);

    const input = await screen.findByRole('textbox', { name: 'Nome da cidade' });
    const main = screen.getByRole('main');
    expect(main.className).toBe(pageStyles.pageContainer);
    expect(main.contains(input)).toBe(true);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Sky Scope: clima atual');
  });

  it('has no axe violations on load', async () => {
    const { container } = render(<App />);
    await screen.findByRole('search');

    expect(await axeViolations(container)).toEqual([]);
  });

  it('has no axe violations with the weather shown', async () => {
    vi.mocked(fetchCityCandidates).mockResolvedValue([recifeGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue({ geo: recifeGeo, weather: recifeWeather });
    const { container } = render(<App />);

    await search('Recife');
    await screen.findByText('30°C');

    expect(await axeViolations(container)).toEqual([]);
  });

  it('has no axe violations with an error shown', async () => {
    vi.mocked(fetchCityCandidates).mockRejectedValue(new TypeError('Failed to fetch'));
    const { container } = render(<App />);

    await search('Recife');
    await screen.findByText(/Verifique sua conexão/);

    expect(await axeViolations(container)).toEqual([]);
  });

  it('has no axe violations with places to choose from', async () => {
    vi.mocked(fetchCityCandidates).mockResolvedValue([
      recifeGeo,
      { ...recifeGeo, state: 'Outro estado', lat: 1 },
    ]);
    const { container } = render(<App />);

    await search('Recife');
    await screen.findByRole('list', { name: 'Lugares encontrados' });

    expect(await axeViolations(container)).toEqual([]);
  });
});
