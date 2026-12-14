import { DetailCard } from '../DetailCard/DetailCard.js';

import styles from './DetailsCardsContainer.module.css';

export interface DetailsCardsContainerProps {
  feelsLike: string;
  humidity: string;
  windSpeed: string;
}

export function DetailsCardsContainer({
  feelsLike,
  humidity,
  windSpeed,
}: DetailsCardsContainerProps) {
  return (
    <div className={styles.detailsCardsContainer}>
      <DetailCard label="Sensação" value={feelsLike} />
      <DetailCard label="Umidade" value={humidity} />
      <DetailCard label="Vento" value={windSpeed} />
    </div>
  );
}
