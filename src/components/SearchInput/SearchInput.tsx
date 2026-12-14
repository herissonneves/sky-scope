import { useId, type FormEvent, type Ref } from 'react';

import styles from './SearchInput.module.css';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  onSearch: () => void;
  /**
   * A search is running. The field stays focusable and editable (disabling it would drop
   * keyboard focus); submitting is ignored until the search ends.
   */
  busy?: boolean;
  /** The text field, so the page can return keyboard focus to it. */
  ref?: Ref<HTMLInputElement>;
}

export function SearchInput({ value, onChange, onSearch, busy = false, ref }: SearchInputProps) {
  const inputId = useId();

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!busy) onSearch();
  };

  return (
    <form role="search" className={styles.searchInput} onSubmit={handleSubmit} aria-busy={busy}>
      <label htmlFor={inputId} className="visually-hidden">
        Nome da cidade
      </label>
      <input
        ref={ref}
        id={inputId}
        type="text"
        className={styles.searchInput__input}
        placeholder="Digite o nome da cidade..."
        autoComplete="address-level2"
        enterKeyHint="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="submit"
        aria-label="Pesquisar cidade"
        aria-disabled={busy}
        className={styles.searchInput__searchIcon}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M15.5 14H14.71L14.43 13.73C15.41 12.59 16 11.11 16 9.5C16 5.91 13.09 3 9.5 3C5.91 3 3 5.91 3 9.5C3 13.09 5.91 16 9.5 16C11.11 16 12.59 15.41 13.73 14.43L14 14.71V15.5L19 20.49L20.49 19L15.5 14ZM9.5 14C7.01 14 5 11.99 5 9.5C5 7.01 7.01 5 9.5 5C11.99 5 14 7.01 14 9.5C14 11.99 11.99 14 9.5 14Z"
            fill="currentColor"
          />
        </svg>
      </button>
    </form>
  );
}
