import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CityNotFoundError, DailyQuotaError, UpstreamError } from '../../lib/errors.js';
import { getCachedGeolocation } from '../../lib/geolocation.js';
import { fetchCityWeather, fetchWeatherForCoordinates } from '../../lib/index.js';
import type { WeatherCurrent } from '../../lib/types.js';
import { recifeGeo, recifeWeather } from '../../test/fixtures.js';

import { PageContainerContent } from './PageContainerContent.js';
import styles from './PageContainerContent.module.css';

vi.mock('../../lib/geolocation.js', () => ({ getCachedGeolocation: vi.fn() }));
vi.mock('../../lib/index.js', () => ({
  fetchCityWeather: vi.fn(),
  fetchWeatherForCoordinates: vi.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function input() {
  return screen.getByPlaceholderText<HTMLInputElement>('Digite o nome da cidade...');
}

function isBusy() {
  return screen.getByRole('search').getAttribute('aria-busy') === 'true';
}

function status() {
  return screen.getByRole('status');
}

function submit(city: string) {
  fireEvent.change(input(), { target: { value: city } });
  fireEvent.submit(screen.getByRole('search'));
}

/** Waits for the initial location lookup to finish (searches are ignored while busy), then searches. */
async function search(city: string) {
  await waitFor(() => expect(isBusy()).toBe(false));
  submit(city);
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

  it('shows the formatted weather and condition after a search', async () => {
    vi.mocked(fetchCityWeather).mockResolvedValue({ geo: recifeGeo, weather: recifeWeather });
    render(<PageContainerContent />);

    await search('Recife');

    expect(await screen.findByText('30°C')).toBeTruthy();
    expect(screen.getByText('33°C')).toBeTruthy();
    expect(screen.getByText('70%')).toBeTruthy();
    expect(screen.getByText('18 km/h')).toBeTruthy();
    expect(screen.getByText('Algumas nuvens')).toBeTruthy();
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

    await search('Lisbon');

    expect(await screen.findByText('Lisboa, PT')).toBeTruthy();
  });

  it('asks for a city name when the search is blank', async () => {
    render(<PageContainerContent />);
    await screen.findByPlaceholderText('Digite o nome da cidade...');

    await search('   ');

    expect(await screen.findByText('Por favor, digite o nome de uma cidade.')).toBeTruthy();
    expect(fetchCityWeather).not.toHaveBeenCalled();
  });

  it('tells the user when no city matches', async () => {
    vi.mocked(fetchCityWeather).mockRejectedValue(new CityNotFoundError('none'));
    render(<PageContainerContent />);

    await search('Atlantis');

    expect(await screen.findByText('Nenhuma cidade encontrada com esse nome.')).toBeTruthy();
  });

  it('shows the daily-limit error from the API', async () => {
    vi.mocked(fetchCityWeather).mockRejectedValue(new DailyQuotaError('quota'));
    render(<PageContainerContent />);

    await search('Recife');

    expect(
      await screen.findByText('Limite diário de consultas atingido. Tente novamente amanhã.'),
    ).toBeTruthy();
  });

  it('shows progress while locating the user, without blocking the search', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    const weather = deferred<{ geo: typeof recifeGeo; weather: typeof recifeWeather }>();
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    vi.mocked(fetchWeatherForCoordinates).mockReturnValue(weather.promise);
    render(<PageContainerContent />);

    expect(await screen.findByText('Obtendo localização...')).toBeTruthy();
    expect(isBusy()).toBe(false);

    position.resolve({ latitude: -8.05, longitude: -34.88 });
    expect(await screen.findByText('Buscando previsão para sua localização...')).toBeTruthy();

    weather.resolve({ geo: recifeGeo, weather: recifeWeather });
    expect(await screen.findByText('30°C')).toBeTruthy();
    expect(screen.queryByText('Buscando previsão para sua localização...')).toBeNull();
    expect(isBusy()).toBe(false);
  });

  it('hides the status message when the user denies location access', async () => {
    render(<PageContainerContent />);

    await waitFor(() => expect(isBusy()).toBe(false));
    expect(screen.queryByText('Obtendo localização...')).toBeNull();
    expect(fetchWeatherForCoordinates).not.toHaveBeenCalled();
  });

  it.each([
    [new DailyQuotaError('quota'), 'Limite diário de consultas atingido. Tente novamente amanhã.'],
    ['falha sem Error', 'Não foi possível falar com o serviço de clima. Verifique sua conexão.'],
  ])('reports errors while loading the local weather (%s)', async (error, detail) => {
    vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: 1, longitude: 2 });
    vi.mocked(fetchWeatherForCoordinates).mockRejectedValue(error);
    render(<PageContainerContent />);

    const message = await screen.findByText(
      `Não foi possível carregar o clima da sua localização. ${detail}`,
    );
    expect(message.className).toContain(styles.pageContainerContent__status_error);
    expect(isBusy()).toBe(false);
  });

  it('ignores the location result once unmounted', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    const { unmount } = render(<PageContainerContent />);

    unmount();
    position.resolve({ latitude: 1, longitude: 2 });
    await position.promise;

    expect(fetchWeatherForCoordinates).not.toHaveBeenCalled();
  });

  it.each(['resolves', 'rejects'] as const)(
    'settles quietly when the weather request %s after unmount',
    async (outcome) => {
      const weather = deferred<{ geo: typeof recifeGeo; weather: typeof recifeWeather }>();
      const consoleError = vi.spyOn(console, 'error');
      vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: 1, longitude: 2 });
      vi.mocked(fetchWeatherForCoordinates).mockReturnValue(weather.promise);
      const { container, unmount } = render(<PageContainerContent />);
      await waitFor(() => expect(fetchWeatherForCoordinates).toHaveBeenCalled());

      unmount();
      if (outcome === 'resolves') weather.resolve({ geo: recifeGeo, weather: recifeWeather });
      else weather.reject(new Error('boom'));
      await weather.promise.catch(() => undefined);

      expect(container.innerHTML).toBe('');
      expect(consoleError).not.toHaveBeenCalled();
    },
  );

  it('shows N/A for readings missing from the API', async () => {
    const current: Partial<WeatherCurrent> = { ...recifeWeather.current };
    delete current.feels_like;
    delete current.humidity;
    delete current.wind_speed;
    current.weather = [];
    vi.mocked(fetchCityWeather).mockResolvedValue({
      geo: recifeGeo,
      weather: { ...recifeWeather, current: current as WeatherCurrent },
    });
    render(<PageContainerContent />);

    await search('Recife');

    expect(await screen.findByText('30°C')).toBeTruthy();
    expect(screen.getAllByText('N/A')).toHaveLength(3);
    expect(screen.queryByText('Algumas nuvens')).toBeNull();
  });

  it('says the temperature is unavailable when the API has none', async () => {
    const current = { ...recifeWeather.current, temp: undefined as unknown as number };
    vi.mocked(fetchCityWeather).mockResolvedValue({
      geo: recifeGeo,
      weather: { ...recifeWeather, current },
    });
    render(<PageContainerContent />);

    await search('Recife');

    const message = await screen.findByText('Dados de temperatura não disponíveis.');
    expect(message.className).toContain(styles.pageContainerContent__status_info);
    expect(screen.queryByText('Recife, Pernambuco, BR')).toBeNull();
  });

  it('shows the place name without state or country when they are missing', async () => {
    vi.mocked(fetchCityWeather).mockResolvedValue({
      geo: { name: 'Localização atual', lat: 1, lon: 2, country: '' },
      weather: recifeWeather,
    });
    render(<PageContainerContent />);

    await search('x');

    expect(await screen.findByText('Localização atual')).toBeTruthy();
  });

  it('reports unknown search errors', async () => {
    vi.mocked(fetchCityWeather).mockRejectedValue('falha sem Error');
    render(<PageContainerContent />);

    await search('Recife');

    const message = await screen.findByText(
      'Não foi possível falar com o serviço de clima. Verifique sua conexão.',
    );
    expect(message.className).toContain(styles.pageContainerContent__status_error);
  });

  it('marks the search busy while it runs and clears old results', async () => {
    const result = deferred<{ geo: typeof recifeGeo; weather: typeof recifeWeather }>();
    vi.mocked(fetchCityWeather).mockResolvedValueOnce({ geo: recifeGeo, weather: recifeWeather });
    vi.mocked(fetchCityWeather).mockReturnValueOnce(result.promise);
    render(<PageContainerContent />);
    await search('Recife');
    expect(await screen.findByText('30°C')).toBeTruthy();

    await search('Olinda');

    expect(await screen.findByText('Buscando cidade...')).toBeTruthy();
    expect(isBusy()).toBe(true);
    expect(screen.queryByText('30°C')).toBeNull();

    result.reject(new CityNotFoundError('none'));
    const message = await screen.findByText('Nenhuma cidade encontrada com esse nome.');
    expect(message.className).toContain(styles.pageContainerContent__status_info);
    expect(isBusy()).toBe(false);
  });

  it('announces progress and errors in the status region', async () => {
    vi.mocked(fetchCityWeather).mockRejectedValue(new UpstreamError(500, 'boom'));
    render(<PageContainerContent />);

    await search('Recife');

    await waitFor(() =>
      expect(status().textContent).toBe(
        'O serviço de clima respondeu com erro (HTTP 500). Tente novamente mais tarde.',
      ),
    );
  });

  it('announces a one-line weather summary once it loads', async () => {
    vi.mocked(fetchCityWeather).mockResolvedValue({ geo: recifeGeo, weather: recifeWeather });
    render(<PageContainerContent />);

    await search('Recife');

    await waitFor(() =>
      expect(status().textContent).toBe(
        'Recife, Pernambuco, BR: Algumas nuvens, 30°C, sensação 33°C, umidade 70%, vento 18 km/h.',
      ),
    );
    expect(status().className).toBe('visually-hidden');
  });

  it('keeps the field usable while a search runs and ignores a second submit', async () => {
    const result = deferred<{ geo: typeof recifeGeo; weather: typeof recifeWeather }>();
    vi.mocked(fetchCityWeather).mockReturnValue(result.promise);
    render(<PageContainerContent />);

    await search('Recife');
    await waitFor(() => expect(isBusy()).toBe(true));
    submit('Olinda');

    expect(input().disabled).toBe(false);
    expect(input().value).toBe('Olinda');
    expect(fetchCityWeather).toHaveBeenCalledTimes(1);
    result.resolve({ geo: recifeGeo, weather: recifeWeather });
    await waitFor(() => expect(isBusy()).toBe(false));
  });

  it('lets a search made while locating win over the location', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    vi.mocked(fetchCityWeather).mockResolvedValue({
      geo: { ...recifeGeo, name: 'Olinda', local_names: undefined, state: undefined },
      weather: recifeWeather,
    });
    render(<PageContainerContent />);

    submit('Olinda');
    expect(await screen.findByText('Olinda, BR')).toBeTruthy();
    position.resolve({ latitude: 1, longitude: 2 });
    await position.promise;

    expect(fetchWeatherForCoordinates).not.toHaveBeenCalled();
    expect(screen.getByText('Olinda, BR')).toBeTruthy();
  });

  it.each(['resolves', 'rejects'] as const)(
    'ignores local weather that %s after the user searched',
    async (outcome) => {
      const local = deferred<{ geo: typeof recifeGeo; weather: typeof recifeWeather }>();
      vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: 1, longitude: 2 });
      vi.mocked(fetchWeatherForCoordinates).mockReturnValue(local.promise);
      vi.mocked(fetchCityWeather).mockResolvedValue({
        geo: { ...recifeGeo, name: 'Olinda', local_names: undefined, state: undefined },
        weather: recifeWeather,
      });
      render(<PageContainerContent />);
      await waitFor(() => expect(fetchWeatherForCoordinates).toHaveBeenCalled());

      submit('Olinda');
      expect(await screen.findByText('Olinda, BR')).toBeTruthy();
      if (outcome === 'resolves') local.resolve({ geo: recifeGeo, weather: recifeWeather });
      else local.reject(new Error('boom'));
      await local.promise.catch(() => undefined);

      expect(screen.getByText('Olinda, BR')).toBeTruthy();
      expect(screen.queryByText(/sua localização/)).toBeNull();
    },
  );
});
