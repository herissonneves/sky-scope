/**
 * Page state for the weather lookup. Components only render what this returns.
 *
 * - **Location:** asked for only when the user presses the location button, or on load when the
 *   browser says permission was already granted (no permission prompt without a user gesture).
 * - **Search:** a name that matches several places lists them for the user to choose from.
 * - **Latest wins:** every action gets its own `AbortController`, and starting one aborts the
 *   one before. Its requests are cancelled and its result is dropped, so a slow location lookup
 *   never overwrites a city the user searched for afterwards.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { formatWeather, type WeatherView } from '../lib/formatWeather.js';
import {
  getCachedGeolocation,
  getGeolocationPermission,
  isGeolocationSupported,
} from '../lib/geolocation.js';
import {
  fetchCityCandidates,
  fetchWeatherForCoordinates,
  fetchWeatherForPlace,
} from '../lib/index.js';
import type { CityWeatherSnapshot, GeoLocationResult } from '../lib/types.js';

import {
  chooseAmongMessage,
  describeError,
  MESSAGES,
  type ErrorContext,
  type WeatherStatus,
} from './weatherMessages.js';

export interface UseWeather {
  /** Progress, error or info message; `null` when there is nothing to say. */
  status: WeatherStatus | null;
  /** The weather to show; `null` while loading, on error, or before the first result. */
  weather: WeatherView | null;
  /** Places to choose from when a search matched more than one; otherwise `null`. */
  candidates: GeoLocationResult[] | null;
  /** An action the user started is running (the controls ignore input until it ends). */
  busy: boolean;
  /** The browser can give a position (show the location button). */
  canLocate: boolean;
  search: (query: string) => Promise<void>;
  choose: (place: GeoLocationResult) => Promise<void>;
  locate: () => Promise<void>;
}

/** What an action ended with: weather to show, or places to choose from. */
type Outcome = CityWeatherSnapshot | GeoLocationResult[] | null;

export function useWeather(): UseWeather {
  const [status, setStatus] = useState<WeatherStatus | null>(null);
  const [weather, setWeather] = useState<WeatherView | null>(null);
  const [candidates, setCandidates] = useState<GeoLocationResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [canLocate] = useState(isGeolocationSupported);
  /** The running action's controller; aborted when another action starts or the page unmounts. */
  const actionRef = useRef<AbortController | null>(null);
  /** Set by the first user action, so the automatic location load on mount stays out of the way. */
  const userActedRef = useRef(false);

  /**
   * Runs one action: shows `loading`, then whatever `work` ends with. If another action starts
   * meanwhile, `signal` aborts (cancelling the requests `work` passed it to) and this one's result
   * is dropped. `background` actions don't block the controls.
   */
  const run = useCallback(
    async (
      loading: string,
      context: ErrorContext,
      work: (signal: AbortSignal) => Promise<Outcome>,
      { background = false } = {},
    ) => {
      actionRef.current?.abort();
      const controller = new AbortController();
      actionRef.current = controller;
      const { signal } = controller;
      const isCurrent = () => !signal.aborted;

      if (!background) setBusy(true);
      setWeather(null);
      setCandidates(null);
      setStatus({ text: loading, variant: 'default' });
      try {
        const outcome = await work(signal);
        if (!isCurrent()) return;
        if (outcome === null) return;
        if (Array.isArray(outcome)) {
          setCandidates(outcome);
          setStatus({ text: chooseAmongMessage(outcome.length), variant: 'info' });
          return;
        }
        const view = formatWeather(outcome.geo, outcome.weather);
        setWeather(view);
        setStatus(view ? null : { text: MESSAGES.noTemperature, variant: 'info' });
      } catch (error) {
        if (isCurrent()) setStatus(describeError(error, context));
      } finally {
        if (isCurrent()) setBusy(false);
      }
    },
    [],
  );

  const loadLocation = useCallback(
    (background: boolean) =>
      run(
        MESSAGES.locating,
        'location',
        async (signal) => {
          const position = await getCachedGeolocation();
          if (signal.aborted) return null;
          if (!position) {
            setStatus({ text: MESSAGES.locationUnavailable, variant: 'info' });
            return null;
          }
          setStatus({ text: MESSAGES.loadingLocalWeather, variant: 'default' });
          return fetchWeatherForCoordinates(position.latitude, position.longitude, signal);
        },
        { background },
      ),
    [run],
  );

  // On load, only use the location if the browser already has permission: no prompt without a
  // user gesture. Otherwise the user can press the location button.
  useEffect(() => {
    let active = true;
    void getGeolocationPermission().then((permission) => {
      if (active && permission === 'granted' && !userActedRef.current) {
        void loadLocation(true);
      }
    });
    return () => {
      active = false;
      actionRef.current?.abort(); // cancel requests and drop results after unmount
    };
  }, [loadLocation]);

  const locate = useCallback(async () => {
    userActedRef.current = true;
    await loadLocation(false);
  }, [loadLocation]);

  const search = useCallback(
    async (query: string) => {
      userActedRef.current = true;
      const city = query.trim();
      if (!city) {
        actionRef.current?.abort();
        setWeather(null);
        setCandidates(null);
        setStatus({ text: MESSAGES.emptyQuery, variant: 'error' });
        return;
      }
      await run(MESSAGES.searching, 'search', async (signal) => {
        const places = await fetchCityCandidates(city, signal);
        if (signal.aborted) return null;
        return places.length === 1 ? fetchWeatherForPlace(places[0], signal) : places;
      });
    },
    [run],
  );

  const choose = useCallback(
    async (place: GeoLocationResult) => {
      userActedRef.current = true;
      await run(MESSAGES.loadingPlaceWeather, 'search', (signal) =>
        fetchWeatherForPlace(place, signal),
      );
    },
    [run],
  );

  return { status, weather, candidates, busy, canLocate, search, choose, locate };
}
