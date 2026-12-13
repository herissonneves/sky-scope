import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getCachedGeolocation } from '../../lib/geolocation.js';
import { fetchCityWeather, fetchWeatherForCoordinates } from '../../lib/index.js';
import { recifeGeo, recifeWeather } from '../../test/fixtures.js';

import { PageContainerContent } from './PageContainerContent.js';

vi.mock('../../lib/geolocation.js', () => ({ getCachedGeolocation: vi.fn() }));
vi.mock('../../lib/index.js', () => ({
  fetchCityWeather: vi.fn(),
  fetchWeatherForCoordinates: vi.fn(),
}));

function search(city: string) {
  fireEvent.change(screen.getByPlaceholderText('Digite o nome da cidade...'), {
    target: { value: city },
  });
  fireEvent.keyDown(screen.getByPlaceholderText('Digite o nome da cidade...'), { key: 'Enter' });
}

beforeEach(() => {
  vi.mocked(getCachedGeolocation).mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
});

describe('PageContainerContent', () => {
  it('shows the weather for the user location on load', async () => {
    vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: -8.05, longitude: -34.88 });
    vi.mocked(fetchWeatherForCoordinates).mockResolvedValue({
      geo: recifeGeo,
      weather: recifeWeather,
    });

    render(<PageContainerContent />);

    expect(await screen.findByText('Recife, Pernambuco, BR')).toBeTruthy();
    expect(fetchWeatherForCoordinates).toHaveBeenCalledWith(-8.05, -34.88);
  });

  it('converts Kelvin and m/s to °C and km/h after a search', async () => {
    vi.mocked(fetchCityWeather).mockResolvedValue({ geo: recifeGeo, weather: recifeWeather });
    render(<PageContainerContent />);

    search('Recife');

    expect(await screen.findByText('30°C')).toBeTruthy();
    expect(screen.getByText('33°C')).toBeTruthy();
    expect(screen.getByText('70%')).toBeTruthy();
    expect(screen.getByText('18 km/h')).toBeTruthy();
    expect(fetchCityWeather).toHaveBeenCalledWith('Recife');
  });

  it('prefers the Portuguese name and skips a missing state', async () => {
    const geo = {
      name: 'Lisbon',
      local_names: { pt: 'Lisboa' },
      lat: 38.7,
      lon: -9.1,
      country: 'PT',
    };
    vi.mocked(fetchCityWeather).mockResolvedValue({ geo, weather: recifeWeather });
    render(<PageContainerContent />);

    search('Lisbon');

    expect(await screen.findByText('Lisboa, PT')).toBeTruthy();
  });

  it('asks for a city name when the search is blank', async () => {
    render(<PageContainerContent />);
    await screen.findByPlaceholderText('Digite o nome da cidade...');

    search('   ');

    expect(await screen.findByText('Por favor, digite o nome de uma cidade.')).toBeTruthy();
    expect(fetchCityWeather).not.toHaveBeenCalled();
  });

  it('shows the not-found message as is', async () => {
    vi.mocked(fetchCityWeather).mockRejectedValue(
      new Error('Nenhuma cidade encontrada com esse nome.'),
    );
    render(<PageContainerContent />);

    search('Atlantis');

    expect(await screen.findByText('Nenhuma cidade encontrada com esse nome.')).toBeTruthy();
  });

  it('shows the daily-limit error from the API', async () => {
    vi.mocked(fetchCityWeather).mockRejectedValue(
      new Error('Limite diário de consultas atingido. Tente novamente amanhã.'),
    );
    render(<PageContainerContent />);

    search('Recife');

    expect(
      await screen.findByText(
        'Erro ao buscar dados: Limite diário de consultas atingido. Tente novamente amanhã.',
      ),
    ).toBeTruthy();
  });
});
