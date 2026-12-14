import { useState } from 'react';

import { useWeather } from '../../hooks/useWeather.js';
import { CityLabel } from '../CityLabel/CityLabel.js';
import { CityOptions } from '../CityOptions/CityOptions.js';
import { DetailsCardsContainer } from '../DetailsCardsContainer/DetailsCardsContainer.js';
import { LocationButton } from '../LocationButton/LocationButton.js';
import { SearchInput } from '../SearchInput/SearchInput.js';
import { TemperatureCard } from '../TemperatureCard/TemperatureCard.js';

import styles from './PageContainerContent.module.css';

export function PageContainerContent() {
  const [query, setQuery] = useState('');
  const { status, weather, candidates, busy, canLocate, search, choose, locate } = useWeather();

  return (
    <>
      <SearchInput
        value={query}
        onChange={setQuery}
        onSearch={() => void search(query)}
        busy={busy}
      />
      {canLocate ? <LocationButton onLocate={() => void locate()} busy={busy} /> : null}
      {weather ? (
        <>
          <CityLabel text={weather.location} />
          <TemperatureCard value={weather.temperature} description={weather.description} />
          <DetailsCardsContainer
            feelsLike={weather.feelsLike}
            humidity={weather.humidity}
            windSpeed={weather.wind}
          />
        </>
      ) : null}
      {/*
        Always in the DOM so screen readers announce every change: progress, errors and,
        once loaded, a one-line summary of the weather (visually hidden, the cards show it).
      */}
      <p
        role="status"
        className={
          status
            ? `${styles.pageContainerContent__status} ${styles[`pageContainerContent__status_${status.variant}`]}`
            : 'visually-hidden'
        }
      >
        {status ? status.text : (weather?.summary ?? '')}
      </p>
      {candidates ? (
        <CityOptions places={candidates} onChoose={(place) => void choose(place)} />
      ) : null}
    </>
  );
}
