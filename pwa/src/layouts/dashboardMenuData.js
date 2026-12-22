export const DASHBOARD_MENU_STORAGE_KEY = 'wardi.dashboard.menu';

/** Etiquetas de menú antes del modelo Empresa + Fincas (sessionStorage / favoritos). */
export const LEGACY_MENU_LABEL_MAP = {
  Fincas: 'Asociados',
  Lotes: 'Asociados',
  'Registro de labores': 'Registro de jornadas',
  'Jornadas del reloj': 'Registro de jornadas',
};

export function normalizeDashboardMenuLabel(label) {
  const key = String(label || '').trim();
  return LEGACY_MENU_LABEL_MAP[key] || key;
}

export const MENU_ITEMS = [
  { label: 'Inicio', icon: 'home' },
  { label: 'Empresa', icon: 'farm' },
  { label: 'Asociados', icon: 'lot' },
  { label: 'Clientes', icon: 'customers' },
  { label: 'Estimación de cosecha', icon: 'harvest' },
  { label: 'Inventario', icon: 'inventory' },
  { label: 'Recepción de fruta', icon: 'reception' },
  { label: 'Selección de fruta', icon: 'selection' },
  { label: 'Alistado de fruta', icon: 'pick' },
  { label: 'Ventas', icon: 'sales' },
  { label: 'Compras', icon: 'purchases' },
  { label: 'Unidades de transporte', icon: 'transport' },
  { label: 'Trabajadores', icon: 'workers' },
  { label: 'Registro de jornadas', icon: 'calendar' },
  { label: 'Previsiones de aguinaldo', icon: 'payroll' },
  { label: 'Activos', icon: 'assets' },
  { label: 'Gastos', icon: 'expenses' },
  { label: 'Planilla', icon: 'payroll' },
  { label: 'Estadísticas', icon: 'stats' },
  { label: 'Configuración', icon: 'settings' },
];

export const CONFIG_GROUPS = [
  {
    title: 'Seguridad y acceso',
    items: [
      { label: 'Gestión de usuarios', icon: 'workers' },
      { label: 'Cambiar contraseña', icon: 'password' },
    ],
  },
  {
    title: 'Hacienda',
    items: [
      { label: 'Facturación electrónica', icon: 'sales' },
    ],
  },
  {
    title: 'Catálogos operativos',
    items: [
      { label: 'Categorías de activos', icon: 'assets' },
      { label: 'Categorías de gastos', icon: 'expenses' },
      { label: 'Tipos de fruta', icon: 'avocado' },
      { label: 'Definir categorías o calibres del aguacate', icon: 'avocado' },
      { label: 'Productos', icon: 'avocado' },
      { label: 'Cámaras de frío', icon: 'cold' },
      { label: 'Monto de afiliación', icon: 'expenses' },
    ],
  },
  {
    title: 'Personal',
    items: [
      { label: 'Trabajadores', icon: 'workers' },
      { label: 'Posiciones de trabajo', icon: 'workers' },
    ],
  },
];

export function isSuperadmin(user) {
  return String(user?.role || '').trim().toLowerCase() === 'superadmin';
}

/** Compras a Hacienda y el comprobante electrónico. El administrador y la junta no los ven. */
export function canAccessElectronicInvoicing(user) {
  return isSuperadmin(user);
}

export function isTenantAdmin(user) {
  const r = String(user?.role || '').trim().toLowerCase();
  if (r === 'superadmin' && user?.actingClientId) return true;
  return r === 'admin' || r === 'administrador';
}

export function isBoardMember(user) {
  const r = String(user?.role || '').trim().toLowerCase();
  return r === 'junta' || r === 'miembro de junta';
}

export function isPlantRole(user) {
  const r = String(user?.role || '').trim().toLowerCase();
  return r === 'planta' || r === 'rol de planta';
}

export const PLANT_MENU = new Set([
  'Recepción de fruta',
  'Selección de fruta',
  'Alistado de fruta',
]);

/** Ve los datos de la organización. El miembro de junta no puede modificarlos. */
export function canViewOrganization(user) {
  return isTenantAdmin(user) || isBoardMember(user);
}

/** Módulo Gastos: consulta para la organización. La escritura sigue en el administrador. */
export function canManageExpenses(user) {
  return canViewOrganization(user);
}

/** Activos fijos / depreciación (/admin/assets): consulta para la organización. */
export function canManageFixedAssets(user) {
  return canViewOrganization(user);
}

/** Estadísticas globales. */
export function canAccessEstadisticas(user) {
  return canViewOrganization(user);
}

/** Planilla y aguinaldos. */
export function canAccessPlanilla(user) {
  return canViewOrganization(user);
}

/** Previsión de aguinaldo: consulta para la organización. El pago lo hace el administrador. */
export function canAccessAguinaldo(user) {
  return canViewOrganization(user);
}

/** Catálogos operativos en Configuración (categorías y calibres). */
export function canManageOperationalCatalogs(user) {
  return canManageExpenses(user);
}
