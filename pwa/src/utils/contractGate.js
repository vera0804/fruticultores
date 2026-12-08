import { resolveAppRole } from './userRole.js';

/**
 * Administrador debe aceptar términos salvo que la API indique explícitamente lo contrario.
 *
 * @param {{ role?: string, roleKey?: string, requiresContractAcceptance?: boolean } | null | undefined} user
 */
export function adminMustAcceptTerms(user) {
  if (resolveAppRole(user) !== 'admin') return false;
  return user?.requiresContractAcceptance !== false;
}

/**
 * @param {{ role?: string|null, requiresContractAcceptance?: boolean, isSuperadmin?: boolean, needsTenantSelection?: boolean }} user
 */
export function postLoginPath(user) {
  if (!user) return '/login';
  if (user.isSuperadmin && user.needsTenantSelection) {
    return '/superadmin/clients';
  }
  if (adminMustAcceptTerms(user)) {
    return '/admin/terminos';
  }
  return '/dashboard';
}
