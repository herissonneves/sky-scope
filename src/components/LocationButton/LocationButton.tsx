import styles from './LocationButton.module.css';

export interface LocationButtonProps {
  onLocate: () => void;
  busy?: boolean;
}

/** Asks the browser for the user's position. The permission prompt only ever follows this press. */
export function LocationButton({ onLocate, busy = false }: LocationButtonProps) {
  return (
    <button
      type="button"
      className={styles.locationButton}
      aria-disabled={busy}
      onClick={() => {
        if (!busy) onLocate();
      }}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        fill="currentColor"
      >
        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z" />
      </svg>
      Usar minha localização
    </button>
  );
}
