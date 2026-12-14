import type { Ref } from 'react';

import styles from './CityLabel.module.css';

export interface CityLabelProps {
  text: string;
  /** Lets the page move keyboard focus here once a result loads (the heading is focusable by script only). */
  ref?: Ref<HTMLHeadingElement>;
}

/** The place the weather is for, as the result's heading. */
export function CityLabel({ text, ref }: CityLabelProps) {
  return (
    <h2 ref={ref} tabIndex={-1} className={styles.cityLabel}>
      {text}
    </h2>
  );
}
