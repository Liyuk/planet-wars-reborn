/// <reference types="vite/client" />
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { I18nProvider } from './utils/i18n';
import './index.css';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    if (!sessionStorage.getItem('pw_chunk_reloaded')) {
      sessionStorage.setItem('pw_chunk_reloaded', '1');
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<StrictMode><I18nProvider><App /></I18nProvider></StrictMode>);
