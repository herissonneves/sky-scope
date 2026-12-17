import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CityNotFoundError, DailyQuotaError, UpstreamError } from '../../lib/errors.js';
import {
  getCachedGeolocation,
  getGeolocationPermission,
  isGeolocationSupported,
} from '../../lib/geolocation.js';
import {
  fetchCityCandidates,
  fetchWeatherForCoordinates,
  fetchWeatherForPlace,
} from '../../lib/index.js';
import type {
  CityWeatherSnapshot,
  GeoLocationResult,
  NonEmptyArray,
  WeatherCurrent,
} from '../../lib/types.js';
import { recifeGeo, recifeWeather } from '../../test/fixtures.js';

import { PageContainerContent } from './PageContainerContent.js';
import styles from './PageContainerContent.module.css';

vi.mock('../../lib/geolocation.js', () => ({
  getCachedGeolocation: vi.fn(),
  getGeolocationPermission: vi.fn(),
  isGeolocationSupported: vi.fn(),
}));
vi.mock('../../lib/index.js', () => ({
  fetchCityCandidates: vi.fn(),
  fetchWeatherForCoordinates: vi.fn(),
  fetchWeatherForPlace: vi.fn(),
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

const recife: CityWeatherSnapshot = { geo: recifeGeo, weather: recifeWeather };
const olindaGeo: GeoLocationResult = { name: 'Olinda', lat: -8.01, lon: -34.85, country: 'BR' };
const santaMariaRS: GeoLocationResult = {
  name: 'Santa Maria',
  lat: -29.68,
  lon: -53.8,
  country: 'BR',
  state: 'Rio Grande do Sul',
};
const santaMariaDF: GeoLocationResult = { ...santaMariaRS, lat: -16, state: 'Distrito Federal' };

function input() {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Nome da cidade' });
}

function isBusy() {
  return screen.getByRole('search').getAttribute('aria-busy') === 'true';
}

function status() {
  return screen.getByRole('status');
}

function locationButton() {
  return screen.getByRole('button', { name: 'Usar minha localização' });
}

function search(city: string) {
  fireEvent.change(input(), { target: { value: city } });
  fireEvent.submit(screen.getByRole('search'));
}

/** Renders and waits for the permission check on mount to settle. */
async function renderPage() {
  const view = render(<PageContainerContent />);
  await waitFor(() => expect(getGeolocationPermission).toHaveBeenCalled());
  await Promise.resolve();
  return view;
}

beforeEach(() => {
  vi.mocked(isGeolocationSupported).mockReturnValue(true);
  vi.mocked(getGeolocationPermission).mockResolvedValue('prompt');
  vi.mocked(getCachedGeolocation).mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
});

describe('PageContainerContent — location', () => {
  it('does not ask for the location on load without prior permission', async () => {
    await renderPage();

    expect(getCachedGeolocation).not.toHaveBeenCalled();
    expect(status().textContent).toBe('');
    expect(locationButton()).toBeTruthy();
  });

  it('loads the local weather on load when permission was already granted', async () => {
    vi.mocked(getGeolocationPermission).mockResolvedValue('granted');
    vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: -8.05, longitude: -34.88 });
    vi.mocked(fetchWeatherForCoordinates).mockResolvedValue(recife);

    render(<PageContainerContent />);

    expect(await screen.findByText('Recife, Pernambuco, BR')).toBeTruthy();
    expect(fetchWeatherForCoordinates).toHaveBeenCalledWith(-8.05, -34.88, expect.any(AbortSignal));
  });

  it('keeps the search usable while the automatic location load runs', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    vi.mocked(getGeolocationPermission).mockResolvedValue('granted');
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    render(<PageContainerContent />);

    expect(await screen.findByText('Obtendo localização...')).toBeTruthy();
    expect(isBusy()).toBe(false);
    position.resolve(null);
  });

  it('asks for the location when the button is pressed', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    const weather = deferred<CityWeatherSnapshot>();
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    vi.mocked(fetchWeatherForCoordinates).mockReturnValue(weather.promise);
    await renderPage();

    fireEvent.click(locationButton());

    expect(await screen.findByText('Obtendo localização...')).toBeTruthy();
    expect(isBusy()).toBe(true);
    expect(locationButton().getAttribute('aria-disabled')).toBe('true');
    position.resolve({ latitude: -8.05, longitude: -34.88 });
    expect(await screen.findByText('Buscando previsão para sua localização...')).toBeTruthy();
    weather.resolve(recife);
    expect(await screen.findByText('30°C')).toBeTruthy();
    expect(isBusy()).toBe(false);
  });

  it('ignores presses while busy', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    await renderPage();

    fireEvent.click(locationButton());
    await waitFor(() => expect(isBusy()).toBe(true));
    fireEvent.click(locationButton());

    expect(getCachedGeolocation).toHaveBeenCalledTimes(1);
    position.resolve(null);
  });

  it('explains when the position is not available', async () => {
    await renderPage();

    fireEvent.click(locationButton());

    const message = await screen.findByText(
      'Não foi possível obter sua localização. Verifique se o navegador tem permissão para usá-la.',
    );
    expect(message.className).toContain(styles.pageContainerContent__status_info);
    await waitFor(() => expect(isBusy()).toBe(false));
  });

  it.each([
    [
      new DailyQuotaError('quota'),
      'O limite diário de consultas do app foi atingido. Tente novamente a partir das 21:00.',
    ],
    ['falha sem Error', 'Não foi possível falar com o serviço de clima. Verifique sua conexão.'],
  ])('reports errors while loading the local weather (%s)', async (error, detail) => {
    vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: 1, longitude: 2 });
    vi.mocked(fetchWeatherForCoordinates).mockRejectedValue(error);
    await renderPage();

    fireEvent.click(locationButton());

    const message = await screen.findByText(
      `Não foi possível carregar o clima da sua localização. ${detail}`,
    );
    expect(message.className).toContain(styles.pageContainerContent__status_error);
  });

  it('hides the button when the browser has no geolocation', async () => {
    vi.mocked(isGeolocationSupported).mockReturnValue(false);
    await renderPage();

    expect(screen.queryByRole('button', { name: 'Usar minha localização' })).toBeNull();
  });

  it('drops the automatic location result once unmounted', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    vi.mocked(getGeolocationPermission).mockResolvedValue('granted');
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    const { unmount } = render(<PageContainerContent />);
    await waitFor(() => expect(getCachedGeolocation).toHaveBeenCalled());

    unmount();
    position.resolve({ latitude: 1, longitude: 2 });
    await position.promise;

    expect(fetchWeatherForCoordinates).not.toHaveBeenCalled();
  });

  it('does not start the automatic load if the permission check ends after unmount', async () => {
    const permission = deferred<PermissionState>();
    vi.mocked(getGeolocationPermission).mockReturnValue(permission.promise);
    const { unmount } = render(<PageContainerContent />);

    unmount();
    permission.resolve('granted');
    await permission.promise;

    expect(getCachedGeolocation).not.toHaveBeenCalled();
  });

  it('does not start the automatic load once the user has searched', async () => {
    const permission = deferred<PermissionState>();
    vi.mocked(getGeolocationPermission).mockReturnValue(permission.promise);
    vi.mocked(fetchCityCandidates).mockResolvedValue([olindaGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue({ geo: olindaGeo, weather: recifeWeather });
    render(<PageContainerContent />);

    search('Olinda');
    permission.resolve('granted');

    expect(await screen.findByText('Olinda, BR')).toBeTruthy();
    expect(getCachedGeolocation).not.toHaveBeenCalled();
  });

  it.each(['resolves', 'rejects'] as const)(
    'lets a search win over a location load that %s later',
    async (outcome) => {
      const local = deferred<CityWeatherSnapshot>();
      vi.mocked(getGeolocationPermission).mockResolvedValue('granted');
      vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: 1, longitude: 2 });
      vi.mocked(fetchWeatherForCoordinates).mockReturnValue(local.promise);
      vi.mocked(fetchCityCandidates).mockResolvedValue([olindaGeo]);
      vi.mocked(fetchWeatherForPlace).mockResolvedValue({ geo: olindaGeo, weather: recifeWeather });
      render(<PageContainerContent />);
      await waitFor(() => expect(fetchWeatherForCoordinates).toHaveBeenCalled());

      search('Olinda');
      expect(await screen.findByText('Olinda, BR')).toBeTruthy();
      if (outcome === 'resolves') local.resolve(recife);
      else local.reject(new Error('boom'));
      await local.promise.catch(() => undefined);

      expect(screen.getByText('Olinda, BR')).toBeTruthy();
      expect(screen.queryByText(/sua localização/)).toBeNull();
    },
  );

  it('lets a search win over a position that arrives later', async () => {
    const position = deferred<{ latitude: number; longitude: number } | null>();
    vi.mocked(getGeolocationPermission).mockResolvedValue('granted');
    vi.mocked(getCachedGeolocation).mockReturnValue(position.promise);
    vi.mocked(fetchCityCandidates).mockResolvedValue([olindaGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue({ geo: olindaGeo, weather: recifeWeather });
    render(<PageContainerContent />);
    await waitFor(() => expect(getCachedGeolocation).toHaveBeenCalled());

    search('Olinda');
    expect(await screen.findByText('Olinda, BR')).toBeTruthy();
    position.resolve({ latitude: 1, longitude: 2 });
    await position.promise;

    expect(fetchWeatherForCoordinates).not.toHaveBeenCalled();
  });
});

describe('PageContainerContent — search', () => {
  it('shows the weather straight away when one place matches', async () => {
    vi.mocked(fetchCityCandidates).mockResolvedValue([recifeGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue(recife);
    await renderPage();

    search('Recife');

    expect(await screen.findByText('30°C')).toBeTruthy();
    expect(screen.getByText('Recife, Pernambuco, BR')).toBeTruthy();
    expect(screen.getByText('33°C')).toBeTruthy();
    expect(screen.getByText('70%')).toBeTruthy();
    expect(screen.getByText('18 km/h')).toBeTruthy();
    expect(screen.getByText('Algumas nuvens')).toBeTruthy();
    expect(fetchCityCandidates).toHaveBeenCalledWith('Recife', expect.any(AbortSignal));
    expect(fetchWeatherForPlace).toHaveBeenCalledWith(recifeGeo, expect.any(AbortSignal));
  });

  it('lets the user choose when several places share the name', async () => {
    vi.mocked(fetchCityCandidates).mockResolvedValue([santaMariaRS, santaMariaDF]);
    vi.mocked(fetchWeatherForPlace).mockImplementation((geo) =>
      Promise.resolve({ geo, weather: recifeWeather }),
    );
    await renderPage();

    search('Santa Maria');

    const list = await screen.findByRole('list', { name: 'Lugares encontrados' });
    expect(status().textContent).toBe('Encontramos 2 lugares com esse nome. Escolha um:');
    expect(list.querySelectorAll('button')).toHaveLength(2);
    expect(fetchWeatherForPlace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Santa Maria, Distrito Federal, BR' }));

    const heading = await screen.findByRole('heading', {
      name: 'Santa Maria, Distrito Federal, BR',
    });
    expect(screen.queryByRole('list', { name: 'Lugares encontrados' })).toBeNull();
    expect(fetchWeatherForPlace).toHaveBeenCalledWith(santaMariaDF, expect.any(AbortSignal));
    // The chosen button is gone; focus moves to the result instead of falling to <body>.
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('returns focus to the search field when the chosen place fails to load', async () => {
    vi.mocked(fetchCityCandidates).mockResolvedValue([santaMariaRS, santaMariaDF]);
    vi.mocked(fetchWeatherForPlace).mockRejectedValue(new UpstreamError(502, 'bad gateway'));
    await renderPage();
    search('Santa Maria');

    fireEvent.click(
      await screen.findByRole('button', { name: 'Santa Maria, Rio Grande do Sul, BR' }),
    );

    await screen.findByText(
      'O serviço de clima respondeu com erro (HTTP 502). Tente novamente mais tarde.',
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Nome da cidade' })),
    );
  });

  it('does not move focus when a search ends without a choice', async () => {
    vi.mocked(fetchCityCandidates).mockResolvedValue([recifeGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue({ geo: recifeGeo, weather: recifeWeather });
    await renderPage();
    const button = locationButton();
    button.focus();

    search('Recife');

    await screen.findByRole('heading', { name: 'Recife, Pernambuco, BR' });
    expect(document.activeElement).toBe(button);
  });

  it('shows progress and errors after choosing a place', async () => {
    const weather = deferred<CityWeatherSnapshot>();
    vi.mocked(fetchCityCandidates).mockResolvedValue([santaMariaRS, santaMariaDF]);
    vi.mocked(fetchWeatherForPlace).mockReturnValue(weather.promise);
    await renderPage();
    search('Santa Maria');

    fireEvent.click(
      await screen.findByRole('button', { name: 'Santa Maria, Rio Grande do Sul, BR' }),
    );

    expect(await screen.findByText('Buscando previsão...')).toBeTruthy();
    weather.reject(new UpstreamError(502, 'bad gateway'));
    expect(
      await screen.findByText(
        'O serviço de clima respondeu com erro (HTTP 502). Tente novamente mais tarde.',
      ),
    ).toBeTruthy();
  });

  it('asks for a city name when the search is blank', async () => {
    await renderPage();

    search('   ');

    const message = await screen.findByText('Por favor, digite o nome de uma cidade.');
    expect(message.className).toContain(styles.pageContainerContent__status_error);
    expect(fetchCityCandidates).not.toHaveBeenCalled();
  });

  it.each([
    [new CityNotFoundError('none'), 'Nenhuma cidade encontrada com esse nome.', 'info'],
    [
      new DailyQuotaError('quota'),
      'O limite diário de consultas do app foi atingido. Tente novamente a partir das 21:00.',
      'error',
    ],
    [
      'falha sem Error',
      'Não foi possível falar com o serviço de clima. Verifique sua conexão.',
      'error',
    ],
  ] as const)('reports %s', async (error, text, variant) => {
    vi.mocked(fetchCityCandidates).mockRejectedValue(error);
    await renderPage();

    search('Recife');

    const message = await screen.findByText(text);
    expect(message.className).toContain(styles[`pageContainerContent__status_${variant}`]);
  });

  it('shows N/A for readings missing from the API and no condition line', async () => {
    const current: Partial<WeatherCurrent> = { ...recifeWeather.current, weather: [] };
    delete current.feels_like;
    delete current.humidity;
    delete current.wind_speed;
    vi.mocked(fetchCityCandidates).mockResolvedValue([recifeGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue({
      geo: recifeGeo,
      weather: { ...recifeWeather, current: current as WeatherCurrent },
    });
    await renderPage();

    search('Recife');

    expect(await screen.findByText('30°C')).toBeTruthy();
    expect(screen.getAllByText('N/A')).toHaveLength(3);
    expect(screen.queryByText('Algumas nuvens')).toBeNull();
  });

  it('says the temperature is unavailable when the API has none', async () => {
    const current = { ...recifeWeather.current, temp: undefined as unknown as number };
    vi.mocked(fetchCityCandidates).mockResolvedValue([recifeGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue({
      geo: recifeGeo,
      weather: { ...recifeWeather, current },
    });
    await renderPage();

    search('Recife');

    const message = await screen.findByText('Dados de temperatura não disponíveis.');
    expect(message.className).toContain(styles.pageContainerContent__status_info);
    expect(screen.queryByText('Recife, Pernambuco, BR')).toBeNull();
  });

  it('marks the search busy while it runs, clears old results and ignores a second submit', async () => {
    const result = deferred<NonEmptyArray<GeoLocationResult>>();
    vi.mocked(fetchCityCandidates).mockResolvedValueOnce([recifeGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue(recife);
    await renderPage();
    search('Recife');
    expect(await screen.findByText('30°C')).toBeTruthy();
    vi.mocked(fetchCityCandidates).mockReturnValueOnce(result.promise);

    search('Olinda');
    expect(await screen.findByText('Buscando cidade...')).toBeTruthy();
    expect(isBusy()).toBe(true);
    expect(screen.queryByText('30°C')).toBeNull();
    search('Caruaru');

    expect(input().disabled).toBe(false);
    expect(fetchCityCandidates).toHaveBeenCalledTimes(2);
    result.reject(new CityNotFoundError('none'));
    expect(await screen.findByText('Nenhuma cidade encontrada com esse nome.')).toBeTruthy();
    expect(isBusy()).toBe(false);
  });

  it('drops a search result that arrives after unmount', async () => {
    const places = deferred<NonEmptyArray<GeoLocationResult>>();
    vi.mocked(fetchCityCandidates).mockReturnValue(places.promise);
    const { unmount } = await renderPage();
    search('Recife');
    await waitFor(() => expect(isBusy()).toBe(true));

    unmount();
    places.resolve([recifeGeo]);
    await places.promise;

    expect(fetchWeatherForPlace).not.toHaveBeenCalled();
  });

  it('cancels the requests of a search when the page unmounts', async () => {
    vi.mocked(fetchCityCandidates).mockReturnValue(new Promise(() => {}));
    const { unmount } = await renderPage();
    search('Recife');
    await waitFor(() => expect(fetchCityCandidates).toHaveBeenCalled());
    const signal = vi.mocked(fetchCityCandidates).mock.calls[0]![1]!;
    expect(signal.aborted).toBe(false);

    unmount();

    expect(signal.aborted).toBe(true);
  });

  it('cancels the running location lookup when the user searches', async () => {
    vi.mocked(getGeolocationPermission).mockResolvedValue('granted');
    vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: -8.05, longitude: -34.88 });
    vi.mocked(fetchWeatherForCoordinates).mockReturnValue(new Promise(() => {}));
    vi.mocked(fetchCityCandidates).mockResolvedValue([olindaGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue({ geo: olindaGeo, weather: recifeWeather });
    render(<PageContainerContent />);
    await waitFor(() => expect(fetchWeatherForCoordinates).toHaveBeenCalled());
    const location = vi.mocked(fetchWeatherForCoordinates).mock.calls[0]![2]!;

    search('Olinda');

    expect(location.aborted).toBe(true);
    expect(await screen.findByText('Olinda, BR')).toBeTruthy();
    expect(vi.mocked(fetchCityCandidates).mock.calls[0]![1]!.aborted).toBe(false);
  });

  it('cancels a running action when the search is left blank', async () => {
    vi.mocked(getGeolocationPermission).mockResolvedValue('granted');
    vi.mocked(getCachedGeolocation).mockResolvedValue({ latitude: -8.05, longitude: -34.88 });
    vi.mocked(fetchWeatherForCoordinates).mockReturnValue(new Promise(() => {}));
    render(<PageContainerContent />);
    await waitFor(() => expect(fetchWeatherForCoordinates).toHaveBeenCalled());

    search('   ');

    expect(vi.mocked(fetchWeatherForCoordinates).mock.calls[0]![2]!.aborted).toBe(true);
  });

  it('announces a one-line weather summary once it loads', async () => {
    vi.mocked(fetchCityCandidates).mockResolvedValue([recifeGeo]);
    vi.mocked(fetchWeatherForPlace).mockResolvedValue(recife);
    await renderPage();

    search('Recife');

    await waitFor(() =>
      expect(status().textContent).toBe(
        'Recife, Pernambuco, BR: Algumas nuvens, 30°C, sensação 33°C, umidade 70%, vento 18 km/h.',
      ),
    );
    expect(status().className).toBe('visually-hidden');
  });
});
