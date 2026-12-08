
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Service Worker registration disabled to prevent cross-origin errors in preview environments.
// Uncomment in production if PWA features are required and served from the same origin.
/*
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(registration => {
        console.log('SW registered: ', registration);
      })
      .catch(registrationError => {
        console.log('SW registration failed: ', registrationError);
      });
  });
}
*/

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);

async function boot() {
  // import.meta.env.DEV is replaced at build time so the preview chunk is omitted from production.
  const preview = import.meta.env.DEV
    && new URLSearchParams(window.location.search).get('cameraTile') === '1';
  if (preview) {
    const { CameraTilePreview } = await import('./components/CameraTilePreview');
    root.render(
      <React.StrictMode>
        <CameraTilePreview />
      </React.StrictMode>
    );
    return;
  }
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

void boot();
