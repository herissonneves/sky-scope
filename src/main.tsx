/// <reference types="vite/client" />

import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// Roboto served from our own origin (no request to Google, no third-party CSS blocking render).
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-500.css';
import '@fontsource/roboto/latin-700.css';
import './styles/global.css';
import { App } from './App.js';
import { installGlobalErrorReporting } from './lib/errorReporting.js';

const rootEl = document.querySelector<HTMLDivElement>('#app');

if (rootEl) {
  installGlobalErrorReporting();
  createRoot(rootEl).render(
    <StrictMode>
      <App />
      {/* Cookieless page views and Core Web Vitals, served from this origin (/_vercel/...). */}
      <Analytics />
      <SpeedInsights />
    </StrictMode>,
  );
}
