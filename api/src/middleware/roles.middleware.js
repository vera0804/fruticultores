const VIEW_ONLY_ROLES = new Set(['junta', 'miembro de junta']);

function isReadMethod(method) {
  const name = String(method || '').toUpperCase();
  return name === 'GET' || name === 'HEAD' || name === 'OPTIONS';
}

/**
 * @param {string[]} allowedRoles role names (case-insensitive), e.g. ['admin', 'superadmin'].
 * Para permitir acceso en modo soporte con organización elegida, incluir explícitamente `'superadmin'`.
 * Si la ruta admite administrador, el miembro de junta puede consultarla, pero no modificarla.
 */
function requireRoles(allowedRoles) {
  const allowed = new Set(allowedRoles.map((r) => String(r || '').trim().toLowerCase()));
  const adminArea = allowed.has('admin') || allowed.has('administrador');
  return function requireRolesMiddleware(req, res, next) {
    const role = String(req.user?.role || '').trim().toLowerCase();
    if (VIEW_ONLY_ROLES.has(role) && adminArea) {
      if (!isReadMethod(req.method)) {
        return res.status(403).json({
          message: 'Tu rol solo puede consultar. No puede crear, editar, anular ni eliminar.',
        });
      }
      return next();
    }
    if (role === 'planta' || role === 'rol de planta') {
      if (!allowed.has('planta')) {
        return res.status(403).json({ message: 'No tienes permiso para esta sección.' });
      }
      return next();
    }
    if (role === 'superadmin') {
      if (!req.user?.actingClientId) {
        return res.status(400).json({
          message: 'Seleccione una organización para acceder a esta sección.',
          code: 'TENANT_REQUIRED',
        });
      }
      if (!allowed.has('superadmin')) {
        return res.status(403).json({
          message: 'Este recurso no está habilitado para soporte de plataforma.',
          code: 'SUPERADMIN_ROUTE_DENIED',
        });
      }
      return next();
    }
    if (!allowed.has(role)) {
      return res.status(403).json({ message: 'No tienes permiso para esta sección.' });
    }
    return next();
  };
}

function requireSuperadmin(req, res, next) {
  if (String(req.user?.role || '').trim().toLowerCase() !== 'superadmin') {
    return res.status(403).json({ message: 'Solo personal de plataforma puede acceder.' });
  }
  return next();
}

function isPlantRole(user) {
  const role = String(user?.role || '').trim().toLowerCase();
  return role === 'planta' || role === 'rol de planta';
}

const MONEY_KEYS = new Set([
  'price',
  'price_per_kg',
  'custom_price',
  'subtotal',
  'iva',
  'amount_payable',
  'affiliation_percent',
  'affiliation_withholding',
  'affiliation_balance_after',
  'affiliation',
  'open_salary',
]);

const PERSONAL_KEYS = new Set([
  'national_id',
  'legal_id',
  'id_number',
  'id_type',
  'associate_id_number',
  'phone',
  'phone_1',
  'phone_2',
  'mobile',
  'whatsapp',
]);

function omitKeyedFields(value, keys, { dropTotal = false } = {}) {
  if (Array.isArray(value)) return value.map((item) => omitKeyedFields(item, keys, { dropTotal }));
  if (!value || typeof value !== 'object' || value instanceof Date || Buffer.isBuffer(value)) return value;
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (keys.has(key)) continue;
    if (dropTotal && key === 'total') continue;
    out[key] = omitKeyedFields(val, keys, { dropTotal });
  }
  return out;
}

function omitMoneyFields(value, options) {
  return omitKeyedFields(value, MONEY_KEYS, options);
}

function omitPersonalFields(value) {
  return omitKeyedFields(value, PERSONAL_KEYS);
}

/** Quita precios de la respuesta cuando entra el rol de planta. */
function hidePlantPrices({ dropTotal = false } = {}) {
  return function hidePlantPricesMiddleware(req, res, next) {
    if (!isPlantRole(req.user)) return next();
    const send = res.json.bind(res);
    res.json = (body) => send(omitMoneyFields(body, { dropTotal }));
    return next();
  };
}

/** Quita identificación y teléfono cuando entra el rol de planta. */
function hidePlantPersonalData(req, res, next) {
  if (!isPlantRole(req.user)) return next();
  const send = res.json.bind(res);
  res.json = (body) => send(omitPersonalFields(body));
  return next();
}

/** El rol de planta consulta el catálogo y no lo modifica. */
function blockPlantCatalogChanges(req, res, next) {
  if (isPlantRole(req.user) && !isReadMethod(req.method)) {
    return res.status(403).json({ message: 'Tu rol no puede modificar este catálogo.' });
  }
  return next();
}

/** Escritura operativa que también puede hacer el rol de planta. */
function requirePlantOrAdminWrite(req, res, next) {
  const role = String(req.user?.role || '').trim().toLowerCase();
  if (role === 'admin' || role === 'administrador' || role === 'superadmin' || isPlantRole(req.user)) {
    return next();
  }
  return res.status(403).json({ message: 'Tu rol no tiene permiso de escritura.' });
}

/** Escritura de la organización: administrador y superadministrador con empresa elegida. */
function requireWritePermission(req, res, next) {
  const role = String(req.user?.role || '').trim().toLowerCase();
  if (role !== 'admin' && role !== 'administrador' && role !== 'superadmin') {
    return res.status(403).json({ message: 'Tu rol no tiene permiso de escritura.' });
  }
  return next();
}

const { bindTenantRlsContext } = require('./tenant-rls.middleware');
const appContractService = require('../services/appContract.service');

/**
 * Rutas multitenant: exige `req.user.clientId` (para superadmin, la org. en sesión).
 * Evita duplicar lógica de `requireRoles` cuando se permiten roles distintos por ruta.
 */
function requireEffectiveClient(req, res, next) {
  const role = String(req.user?.role || '').trim().toLowerCase();
  if (role === 'superadmin' && !req.user?.actingClientId) {
    return res.status(400).json({
      message: 'Seleccione una organización para acceder a esta sección.',
      code: 'TENANT_REQUIRED',
    });
  }
  const cid = req.user?.clientId;
  if (cid == null || !String(cid).trim()) {
    return res.status(400).json({
      message: 'Organización no disponible en esta sesión.',
      code: 'TENANT_REQUIRED',
    });
  }
  if (role === 'admin' || role === 'administrador') {
    return appContractService
      .requiresAcceptance({ role: req.user.role, clientId: cid })
      .then((needsAcceptance) => {
        if (needsAcceptance) {
          return res.status(403).json({
            message:
              'Debe aceptar los términos y condiciones antes de continuar.',
            code: 'CONTRACT_ACCEPTANCE_REQUIRED',
          });
        }
        return bindTenantRlsContext(req, res, next);
      })
      .catch(next);
  }
  return bindTenantRlsContext(req, res, next);
}

module.exports = {
  requireRoles,
  requireSuperadmin,
  requireEffectiveClient,
  requireWritePermission,
  requirePlantOrAdminWrite,
  blockPlantCatalogChanges,
  hidePlantPrices,
  hidePlantPersonalData,
  isPlantRole,
};
