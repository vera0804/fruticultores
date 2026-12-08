import {
  createContext,
  useContext,
  useMemo,
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { apiRequest } from '../services/api.js';
import { syncOfflineCacheContext } from '../offline/offlineCacheScope.js';
import {
  extractLoginProfile,
  isSessionProfileComplete,
  looksLikeHtmlApiResponse,
  normalizeSessionProfile,
} from '../utils/sessionProfile.js';
import { resolveAppRole } from '../utils/userRole.js';

const AuthContext = createContext(null);

async function ensureContractFields(profile) {
  const normalized = normalizeSessionProfile(profile);
  if (!normalized || resolveAppRole(normalized) !== 'admin') {
    return normalized;
  }
  try {
    const status = await apiRequest('/api/contracts/status');
    const merged = normalizeSessionProfile({ ...normalized, ...status });
    const acceptedExplicitly =
      normalized.requiresContractAcceptance === false &&
      status?.requiresContractAcceptance === false;
    merged.requiresContractAcceptance = acceptedExplicitly ? false : true;
    return merged;
  } catch {
    return normalizeSessionProfile({
      ...normalized,
      requiresContractAcceptance: true,
      contractVersion: normalized.contractVersion || '1.0',
      previousContractVersion: normalized.previousContractVersion ?? null,
    });
  }
}

async function loadSessionProfile() {
  await apiRequest('/api/auth/csrf');
  const profile = await apiRequest('/api/auth/me');
  const normalized = normalizeSessionProfile(profile);
  if (!isSessionProfileComplete(normalized)) {
    const err = new Error('Perfil de sesión inválido. Vuelva a iniciar sesión.');
    err.code = 'INVALID_SESSION_PROFILE';
    throw err;
  }
  return ensureContractFields(normalized);
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const hadUserRef = useRef(false);

  useEffect(() => {
    const dropIndexedDb = hadUserRef.current && !user;
    hadUserRef.current = Boolean(user);
    let cancelled = false;
    (async () => {
      for (let attempt = 0; attempt < 3 && !cancelled; attempt += 1) {
        try {
          await syncOfflineCacheContext(user, { dropIndexedDb });
          return;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const profile = await loadSessionProfile();
        if (!cancelled) {
          setUser(profile);
        }
      } catch (err) {
        if (!cancelled) {
          setUser(null);
          if (
            err?.code === 'INVALID_SESSION_PROFILE' &&
            typeof navigator !== 'undefined' &&
            'serviceWorker' in navigator
          ) {
            try {
              const regs = await navigator.serviceWorker.getRegistrations();
              await Promise.all(regs.map((r) => r.unregister()));
            } catch {
              /* ignore */
            }
          }
        }
        if (err?.code === 'LICENSE_EXPIRED' && typeof window !== 'undefined') {
          const path = window.location.pathname;
          if (path !== '/login') {
            window.location.replace('/login');
          }
        }
      } finally {
        if (!cancelled) {
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (identifier, password) => {
    await apiRequest('/api/auth/csrf');
    const profile = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });
    if (looksLikeHtmlApiResponse(profile)) {
      const err = new Error(
        'No se pudo contactar la API (respuesta HTML). Verifique que el servidor en el puerto 3001 esté en ejecución.',
      );
      err.code = 'INVALID_SESSION_PROFILE';
      throw err;
    }
    let normalized = extractLoginProfile(profile);
    if (!isSessionProfileComplete(normalized)) {
      try {
        normalized = await loadSessionProfile();
      } catch {
        const err = new Error(
          'No se pudo obtener el perfil tras iniciar sesión. Reinicie la API (npm run dev en api/) e intente de nuevo.',
        );
        err.code = 'INVALID_SESSION_PROFILE';
        throw err;
      }
    } else {
      normalized = await ensureContractFields(normalized);
    }
    if (resolveAppRole(normalized) === 'admin' && normalized.requiresContractAcceptance !== false) {
      normalized = { ...normalized, requiresContractAcceptance: true };
    }
    setUser(normalized);
    return normalized;
  }, []);

  const refreshProfile = useCallback(async () => {
    const profile = await loadSessionProfile();
    setUser(profile);
    return profile;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, setUser, login, refreshProfile, signOut, ready }),
    [user, login, refreshProfile, signOut, ready],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe usarse dentro de AuthProvider');
  }
  return ctx;
}
