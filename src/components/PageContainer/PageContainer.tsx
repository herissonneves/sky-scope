import { PageContainerContent } from '../PageContainerContent/PageContainerContent.js';

import styles from './PageContainer.module.css';

export function PageContainer() {
  return (
    <main className={styles.pageContainer}>
      <h1 className="visually-hidden">Sky Scope: clima atual</h1>
      <PageContainerContent />
    </main>
  );
}
