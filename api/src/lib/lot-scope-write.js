const MSG_FARM_SCOPE =
  'Los registros nuevos solo pueden asociarse a una finca operativa (lot_id).';
const MSG_FARM_ID_BODY =
  'farm_id no se acepta en el cuerpo de la solicitud; use lot_id.';
const MSG_LOT_REQUIRED = 'lot_id es obligatorio.';

function normalizeText(value) {
  if (value == null) return null;
  const v = String(value).trim();
  return v || null;
}

/**
 * Rechaza cost_scope=farm y farm_id en el body (altas y ediciones).
 * @param {object|null|undefined} payload
 */
function rejectFarmScopePayload(payload) {
  if (!payload || typeof payload !== 'object') return;

  const scope =
    payload.cost_scope !== undefined && payload.cost_scope !== null
      ? String(payload.cost_scope).trim().toLowerCase()
      : null;
  const farmId = normalizeText(payload.farm_id);

  if (scope === 'farm') {
    const err = new Error(MSG_FARM_SCOPE);
    err.status = 400;
    throw err;
  }
  if (farmId) {
    const err = new Error(MSG_FARM_ID_BODY);
    err.status = 400;
    throw err;
  }
}

/**
 * Alta operativa: solo alcance lot.
 * @param {object} payload
 */
function resolveLotScopeForCreate(payload) {
  rejectFarmScopePayload(payload);
  const lotId = normalizeText(payload?.lot_id);
  if (!lotId) {
    const err = new Error(MSG_LOT_REQUIRED);
    err.status = 400;
    throw err;
  }
  return { scope: 'lot', lotId, farmId: null, isLegacyFarm: false };
}

/**
 * Edición: rechaza farm en body; conserva registros legacy cost_scope=farm.
 * @param {object} payload
 * @param {{ cost_scope?: string, lot_id?: string|null, farm_id?: string|null }} current
 */
function resolveLotScopeForUpdate(payload, current) {
  rejectFarmScopePayload(payload);

  if (current.cost_scope === 'farm') {
    return {
      scope: 'farm',
      lotId: null,
      farmId: current.farm_id,
      isLegacyFarm: true,
    };
  }

  const lotId =
    payload?.lot_id !== undefined ? normalizeText(payload.lot_id) : current.lot_id;
  if (!lotId) {
    const err = new Error(MSG_LOT_REQUIRED);
    err.status = 400;
    throw err;
  }
  return { scope: 'lot', lotId, farmId: null, isLegacyFarm: false };
}

function rejectFarmIdInBody(body) {
  if (body?.farm_id != null && String(body.farm_id).trim()) {
    const err = new Error(MSG_FARM_ID_BODY);
    err.status = 400;
    throw err;
  }
}

module.exports = {
  rejectFarmScopePayload,
  rejectFarmIdInBody,
  resolveLotScopeForCreate,
  resolveLotScopeForUpdate,
  normalizeText,
};
