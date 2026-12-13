import styles from './CityLabel.module.css';

export interface CityLabelProps {
  text: string;
}

export function CityLabel({ text }: CityLabelProps) {
  return <p className={styles.cityLabel}>{text}</p>;
}
