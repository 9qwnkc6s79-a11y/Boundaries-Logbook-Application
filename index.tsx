
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { HideSalesProvider } from './utils/hideSalesContext';
import { driveThruFixturePreviewAllowed } from './utils/driveThruStores';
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

function renderApp(node: React.ReactNode) {
  root.render(
    <React.StrictMode>
      <HideSalesProvider>{node}</HideSalesProvider>
    </React.StrictMode>
  );
}

async function boot() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('driveThruFixture') === '1' && driveThruFixturePreviewAllowed(window.location.hostname)) {
    const { DriveThruFixturePreview } = await import('./components/DriveThruFixturePreview');
    renderApp(<DriveThruFixturePreview />);
    return;
  }
  // import.meta.env.DEV is replaced at build time so these preview chunks are omitted from production.
  if (import.meta.env.DEV && params.get('hideSalesFixture') === '1') {
    const { default: HideSalesFixture } = await import('./components/HideSalesFixture');
    renderApp(<HideSalesFixture />);
    return;
  }
  const preview = import.meta.env.DEV
    && params.get('cameraTile') === '1';
  if (preview) {
    const { CameraTilePreview } = await import('./components/CameraTilePreview');
    renderApp(<CameraTilePreview />);
    return;
  }
  renderApp(<App />);
}

void boot();
