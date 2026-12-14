/**
 * Page state for the weather lookup: loads the weather for the user's location on mount and
 * searches by city on demand. Components only render what this returns.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { formatWeather, type WeatherView } from '../lib/formatWeather.js';
import { getCachedGeolocation } from '../lib/geolocation.js';
import { fetchCityWeather, fetchWeatherForCoordinates } from '../lib/index.js';
import type { CityWeatherSnapshot } from '../lib/types.js';

import { describeError, MESSAGES, type WeatherStatus } from './weatherMessages.js';

export interface UseWeather {
  /** Progress, error or info message; `null` when there is nothing to say. */
  status: WeatherStatus | null;
  /** The weather to show; `null` while loading, on error, or before the first result. */
  weather: WeatherView | null;
  /** A city search is running (`SearchInput` ignores submits until it ends). */
  busy: boolean;
  search: (query: string) => Promise<void>;
}

export function useWeather(): UseWeather {
  const [status, setStatus] = useState<WeatherStatus | null>(null);
  const [weather, setWeather] = useState<WeatherView | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set once the user searches; the location lookup then stops updating the page. */
  const userSearchedRef = useRef(false);

  const report = useCallback((next: WeatherStatus) => {
    setWeather(null);
    setStatus(next);
  }, []);

  const show = useCallback(
    ({ geo, weather: data }: CityWeatherSnapshot) => {
      const view = formatWeather(geo, data);
      if (!view) {
        report({ text: MESSAGES.noTemperature, variant: 'info' });
        return;
      }
      setWeather(view);
      setStatus(null);
    },
    [report],
  );

  useEffect(() => {
    let cancelled = false;
    // The search stays usable meanwhile: a city the user asks for wins over their location.
    const superseded = () => cancelled || userSearchedRef.current;

    const loadLocationWeather = async () => {
      setStatus({ text: MESSAGES.locating, variant: 'default' });
      try {
        const position = await getCachedGeolocation();
        if (superseded()) return;
        if (!position) {
          setStatus(null);
          return;
        }

        setStatus({ text: MESSAGES.loadingLocalWeather, variant: 'default' });
        const snapshot = await fetchWeatherForCoordinates(position.latitude, position.longitude);
        if (superseded()) return;
        show(snapshot);
      } catch (error) {
        if (superseded()) return;
        report(describeError(error, 'location'));
      }
    };

    void loadLocationWeather();
    return () => {
      cancelled = true;
    };
  }, [report, show]);

  const search = useCallback(
    async (query: string) => {
      userSearchedRef.current = true;

      const city = query.trim();
      if (!city) {
        report({ text: MESSAGES.emptyQuery, variant: 'error' });
        return;
      }

      setBusy(true);
      report({ text: MESSAGES.searching, variant: 'default' });
      try {
        show(await fetchCityWeather(city));
      } catch (error) {
        report(describeError(error, 'search'));
      } finally {
        setBusy(false);
      }
    },
    [report, show],
  );

  return { status, weather, busy, search };
}
