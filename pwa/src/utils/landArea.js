export const HECTARES_PER_MANZANA = 0.7;

export function manzanasToHectares(mz) {
  return mz * HECTARES_PER_MANZANA;
}

export function hectaresToManzanas(ha) {
  return ha / HECTARES_PER_MANZANA;
}

export function formatAreaInput(value) {
  if (!Number.isFinite(value)) return '';
  return String(Math.round(value * 10000) / 10000);
}

export const AREA_UNITS = {
  HA: 'ha',
  MZ: 'mz',
};

export function areaUnitLabel(unit) {
  return unit === AREA_UNITS.MZ ? 'mz' : 'ha';
}

/** Convierte un área expresada en hectáreas a la unidad elegida. */
export function areaInUnit(areaHa, unit) {
  if (areaHa == null || Number.isNaN(Number(areaHa))) return null;
  const ha = Number(areaHa);
  return unit === AREA_UNITS.MZ ? hectaresToManzanas(ha) : ha;
}

/** Convierte una tasa por hectárea (₡/ha, kg/ha) a la unidad elegida. */
export function perAreaInUnit(perHa, unit) {
  if (perHa == null || Number.isNaN(Number(perHa))) return null;
  const rate = Number(perHa);
  return unit === AREA_UNITS.MZ ? rate * HECTARES_PER_MANZANA : rate;
}
