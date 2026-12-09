import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import '@fontsource-variable/inter';
import './styles.css';
import { getState } from './store/store';
import { applyTheme } from './theme';

// Antes del primer pintado, para que no parpadee con el color por defecto.
applyTheme(getState().settings);
if (location.hash.startsWith('#/overlay')) document.documentElement.classList.add('is-overlay');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
