import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/fira-code/400.css';
import '@fontsource/fira-code/700.css';
import App from './App.jsx';
import { track } from './track.js';
import './index.css';

track('open');

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
