const HECTARES_PER_MANZANA = 0.70;
const AREA_DECIMALS = 4;
// Tolerancia holgada: ambos valores se redondean a 4 decimales de forma independiente.
const AREA_TOLERANCE = 0.01;

function isBlank(value) {
  return value === undefined || value === null || value === '';
}

/** Redondea un área a 4 decimales para evitar exceso de decimales al derivar/convertir. */
function roundArea(value) {
  if (value == null || !Number.isFinite(Number(value))) return value;
  const factor = 10 ** AREA_DECIMALS;
  return Math.round(Number(value) * factor) / factor;
}

function parsePositiveNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    const err = new Error(`${label} debe ser un número mayor que 0.`);
    err.status = 400;
    throw err;
  }
  return n;
}

function manzanasToHectares(mz) {
  return roundArea(mz * HECTARES_PER_MANZANA);
}

function hectaresToManzanas(ha) {
  return roundArea(ha / HECTARES_PER_MANZANA);
}

function resolveLotAreas({ areaHa, areaMz, required = false } = {}) {
  const haBlank = isBlank(areaHa);
  const mzBlank = isBlank(areaMz);

  if (haBlank && mzBlank) {
    if (required) {
      const err = new Error('El área es obligatoria (hectáreas o manzanas).');
      err.status = 400;
      throw err;
    }
    return { areaHa: null, areaMz: null };
  }

  if (!haBlank && !mzBlank) {
    const ha = parsePositiveNumber(areaHa, 'El área (ha)');
    const mz = parsePositiveNumber(areaMz, 'El área (manzanas)');
    const expectedMz = hectaresToManzanas(ha);
    if (Math.abs(mz - expectedMz) > AREA_TOLERANCE) {
      const err = new Error(
        'El área en hectáreas y manzanas no coincide (1 manzana = 0,70 ha).'
      );
      err.status = 400;
      throw err;
    }
    return { areaHa: ha, areaMz: mz };
  }

  if (!haBlank) {
    const ha = parsePositiveNumber(areaHa, 'El área (ha)');
    return { areaHa: ha, areaMz: hectaresToManzanas(ha) };
  }

  const mz = parsePositiveNumber(areaMz, 'El área (manzanas)');
  return { areaHa: manzanasToHectares(mz), areaMz: mz };
}

function parseNonNegativeNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    const err = new Error(`${label} debe ser un número mayor o igual a 0.`);
    err.status = 400;
    throw err;
  }
  return n;
}

/**
 * Resuelve el área de la empresa (permite valores >= 0 y nulos = autosuma).
 * Devuelve { areaHa, areaMz, manual } donde manual indica que el usuario fijó un valor.
 */
function resolveEmpresaAreas({ areaHa, areaMz } = {}) {
  const haBlank = isBlank(areaHa);
  const mzBlank = isBlank(areaMz);

  if (haBlank && mzBlank) {
    return { areaHa: null, areaMz: null, manual: false };
  }

  if (!haBlank && !mzBlank) {
    const ha = parseNonNegativeNumber(areaHa, 'El área (ha)');
    const mz = parseNonNegativeNumber(areaMz, 'El área (manzanas)');
    if (Math.abs(mz - hectaresToManzanas(ha)) > AREA_TOLERANCE) {
      const err = new Error(
        'El área en hectáreas y manzanas no coincide (1 manzana = 0,70 ha).'
      );
      err.status = 400;
      throw err;
    }
    return { areaHa: ha, areaMz: mz, manual: true };
  }

  if (!haBlank) {
    const ha = parseNonNegativeNumber(areaHa, 'El área (ha)');
    return { areaHa: ha, areaMz: hectaresToManzanas(ha), manual: true };
  }

  const mz = parseNonNegativeNumber(areaMz, 'El área (manzanas)');
  return { areaHa: manzanasToHectares(mz), areaMz: mz, manual: true };
}

module.exports = {
  HECTARES_PER_MANZANA,
  roundArea,
  manzanasToHectares,
  hectaresToManzanas,
  resolveLotAreas,
  resolveEmpresaAreas,
};
