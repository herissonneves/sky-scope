import { formatLocation } from '../../lib/formatWeather.js';
import type { GeoLocationResult } from '../../lib/types.js';

import styles from './CityOptions.module.css';

export interface CityOptionsProps {
  places: GeoLocationResult[];
  onChoose: (place: GeoLocationResult) => void;
}

/** Places that share the searched name, as buttons, so the user picks the right one. */
export function CityOptions({ places, onChoose }: CityOptionsProps) {
  return (
    <ul className={styles.cityOptions} aria-label="Lugares encontrados">
      {places.map((place) => (
        <li key={`${place.lat},${place.lon}`}>
          <button
            type="button"
            className={styles.cityOptions__option}
            onClick={() => onChoose(place)}
          >
            {formatLocation(place)}
          </button>
        </li>
      ))}
    </ul>
  );
}
