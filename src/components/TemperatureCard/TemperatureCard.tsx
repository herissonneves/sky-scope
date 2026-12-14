import styles from './TemperatureCard.module.css';

export interface TemperatureCardProps {
  value: string;
  /** Weather condition, e.g. "Céu limpo". Hidden when empty. */
  description?: string;
}

export function TemperatureCard({ value, description }: TemperatureCardProps) {
  return (
    <div className={styles.temperatureCard}>
      <div className={styles.temperatureCard__value}>{value}</div>
      {description ? (
        <div className={styles.temperatureCard__description}>{description}</div>
      ) : null}
      <div className={styles.temperatureCard__label}>Temperatura Atual</div>
    </div>
  );
}
