import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext.jsx';
import App from './App.jsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { dropStaleOfflineApiCaches } from './offline/offlineCacheScope.js';

async function dropOldReadCaches() {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await dropStaleOfflineApiCaches();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
}

dropOldReadCaches().catch((error) => {
  console.error('No se pudo descartar el caché anterior de lecturas.', error);
});

registerSW({
  immediate: true,
  onOfflineReady() {
    // App lista para uso sin conexión (activos estáticos en caché).
  },
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
