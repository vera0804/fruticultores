import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { CONTRACT_REQUIRED_EVENT } from '../utils/contractEvents.js';
import { resolveAppRole } from '../utils/userRole.js';

/**
 * Si la API responde CONTRACT_ACCEPTANCE_REQUIRED, sincroniza el perfil y redirige a términos.
 */
export default function ContractRequiredRedirect() {
  const navigate = useNavigate();
  const { setUser } = useAuth();

  useEffect(() => {
    function onContractRequired() {
      setUser((prev) => {
        if (!prev || resolveAppRole(prev) !== 'admin') return prev;
        return { ...prev, requiresContractAcceptance: true };
      });
      navigate('/admin/terminos', { replace: true });
    }

    window.addEventListener(CONTRACT_REQUIRED_EVENT, onContractRequired);
    return () => window.removeEventListener(CONTRACT_REQUIRED_EVENT, onContractRequired);
  }, [setUser, navigate]);

  return null;
}
