import { useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { adminMustAcceptTerms } from '../utils/contractGate.js';
import { superadminLeaveTenant } from '../services/superadminApi.js';
import DashboardShell from '../layouts/DashboardShell.jsx';
import { getUserDisplayName } from '../utils/userDisplayName.js';
import DashboardMenuIcon from '../layouts/DashboardMenuIcon.jsx';
import {
  CONFIG_GROUPS,
  DASHBOARD_MENU_STORAGE_KEY,
  MENU_ITEMS,
  normalizeDashboardMenuLabel,
  canAccessElectronicInvoicing,
  canManageOperationalCatalogs,
  isBoardMember,
  isPlantRole,
  isSuperadmin,
  isTenantAdmin,
  PLANT_MENU,
} from '../layouts/dashboardMenuData.js';
import FarmsPage from './FarmsPage.jsx';
import AssociatesPage from './AssociatesPage.jsx';
import CustomersPage from './CustomersPage.jsx';
import HarvestEstimatesPage from './HarvestEstimatesPage.jsx';
import WorkersPage from './WorkersPage.jsx';
import AttendanceImportPage from './AttendanceImportPage.jsx';
import AguinaldoForecastPage from './AguinaldoForecastPage.jsx';
import CalibersSettingsSection from './CalibersSettingsSection.jsx';
import ProductsSettingsSection from './ProductsSettingsSection.jsx';
import AffiliationFeesSettingsSection from './AffiliationFeesSettingsSection.jsx';
import FruitTypesSettingsSection from './FruitTypesSettingsSection.jsx';
import ColdRoomsSettingsSection from './ColdRoomsSettingsSection.jsx';
import JobPositionsSettingsSection from './JobPositionsSettingsSection.jsx';
import InventoryPage from './InventoryPage.jsx';
import FruitReceptionPage from './FruitReceptionPage.jsx';
import FruitSelectionPage from './FruitSelectionPage.jsx';
import FruitPickListPage from './FruitPickListPage.jsx';
import FruitSalesPage from './FruitSalesPage.jsx';
import FePurchasesPage from './FePurchasesPage.jsx';
import FeSettingsSection from './FeSettingsSection.jsx';
import TransportPage from './TransportPage.jsx';
import PayrollSection from './payroll/PayrollSection.jsx';
import OfflineModuleGate from '../components/OfflineModuleGate.jsx';
import HomeDashboard from './HomeDashboard.jsx';
import { useOnlineStatus } from '../hooks/useOnlineStatus.js';
import { isOfflineMenuLabel, OFFLINE_UNAVAILABLE_MESSAGE } from '../offline/offlineConfig.js';

const INICIO_MAIN_STYLE = {
  backgroundColor: '#f1f5f9',
};

export default function Dashboard() {
  const { user, setUser, signOut } = useAuth();
  const navigate = useNavigate();
  const [activeMenu, setActiveMenu] = useState('Inicio');
  const [activeSettingItem, setActiveSettingItem] = useState('');
  const visibleSettingItem = isPlantRole(user)
    ? ''
    : isBoardMember(user) && activeSettingItem !== 'Definir categorías o calibres del aguacate'
      ? ''
      : activeSettingItem;

  useEffect(() => {
    if (isPlantRole(user) && !PLANT_MENU.has(activeMenu)) {
      setActiveMenu('Recepción de fruta');
    }
    if (!canAccessElectronicInvoicing(user) && activeMenu === 'Compras') {
      setActiveMenu('Inicio');
    }
    if (!canAccessElectronicInvoicing(user) && activeSettingItem === 'Facturación electrónica') {
      setActiveSettingItem('');
    }
  }, [user, activeMenu, activeSettingItem]);

  useEffect(() => {
    if (adminMustAcceptTerms(user)) {
      navigate('/admin/terminos', { replace: true });
    }
  }, [user, navigate]);

  useEffect(() => {
    try {
      const m = normalizeDashboardMenuLabel(sessionStorage.getItem(DASHBOARD_MENU_STORAGE_KEY));
      const menuAllowed = !isPlantRole(user) || PLANT_MENU.has(m);
      const purchasesAllowed = m !== 'Compras' || canAccessElectronicInvoicing(user);
      if (m && MENU_ITEMS.some((i) => i.label === m) && menuAllowed && purchasesAllowed) {
        setActiveMenu(m);
      }
      if (m) sessionStorage.removeItem(DASHBOARD_MENU_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  async function handleLogout() {
    await signOut();
    navigate('/login', { replace: true });
  }

  async function handleLeaveTenantView() {
    try {
      const profile = await superadminLeaveTenant();
      setUser(profile);
      navigate('/superadmin/clients', { replace: true });
    } catch {
      navigate('/superadmin/clients', { replace: true });
    }
  }

  const superadminBanner =
    isSuperadmin(user) && user?.actingClientId ? (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-sm text-amber-950">
        <span>
          Plataforma: viendo la organización{' '}
          <strong>{user.clientName || user.clientId}</strong>
        </span>
        <button
          type="button"
          className="font-medium text-amber-900 underline"
          onClick={handleLeaveTenantView}
        >
          Cambiar organización
        </button>
      </div>
    ) : null;

  const mainClassName = `min-h-[calc(100vh-53px)] p-6 ${activeMenu === 'Inicio' ? 'bg-slate-100' : 'bg-slate-100'}`;
  const mainStyle = activeMenu === 'Inicio' ? INICIO_MAIN_STYLE : undefined;

  function handleMenuSelection(label) {
    if (label === 'Activos') {
      navigate('/admin/assets');
      return;
    }
    if (label === 'Gastos') {
      navigate('/expenses/historial');
      return;
    }
    if (label === 'Estadísticas') {
      navigate('/stats');
      return;
    }
    setActiveMenu(label);
    if (label !== 'Configuración') setActiveSettingItem('');
  }

  return (
    <DashboardShell
      user={user}
      banner={superadminBanner}
      highlightedMenu={activeMenu}
      onMenuItemClick={handleMenuSelection}
      onLogout={handleLogout}
      mainClassName={mainClassName}
      mainStyle={mainStyle}
    >
            {activeMenu === 'Empresa' ? (
              <OfflineModuleGate menuLabel="Empresa">
                <FarmsPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Asociados' ? (
              <OfflineModuleGate menuLabel="Asociados">
                <AssociatesPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Clientes' ? (
              <OfflineModuleGate menuLabel="Clientes">
                <CustomersPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Estimación de cosecha' ? (
              <OfflineModuleGate menuLabel="Estimación de cosecha">
                <HarvestEstimatesPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Trabajadores' ? (
              <OfflineModuleGate menuLabel="Trabajadores">
                <WorkersPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Recepción de fruta' ? (
              <OfflineModuleGate menuLabel="Recepción de fruta">
                <FruitReceptionPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Selección de fruta' ? (
              <OfflineModuleGate menuLabel="Selección de fruta">
                <FruitSelectionPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Alistado de fruta' ? (
              <OfflineModuleGate menuLabel="Alistado de fruta">
                <FruitPickListPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Ventas' ? (
              <OfflineModuleGate menuLabel="Ventas">
                <FruitSalesPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Compras' && canAccessElectronicInvoicing(user) ? (
              <OfflineModuleGate menuLabel="Compras">
                <FePurchasesPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Unidades de transporte' ? (
              <OfflineModuleGate menuLabel="Unidades de transporte">
                <TransportPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Inventario' ? (
              <OfflineModuleGate menuLabel="Inventario">
                <InventoryPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Registro de jornadas' ? (
              <OfflineModuleGate menuLabel="Registro de jornadas">
                <AttendanceImportPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Previsiones de aguinaldo' ? (
              <OfflineModuleGate menuLabel="Previsiones de aguinaldo">
                <AguinaldoForecastPage user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Planilla' ? (
              <OfflineModuleGate menuLabel="Planilla">
                <PayrollSection user={user} />
              </OfflineModuleGate>
            ) : activeMenu === 'Configuración' ? (
              <OfflineModuleGate menuLabel="Configuración">
              <>
                {visibleSettingItem === 'Monto de afiliación' ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <AffiliationFeesSettingsSection user={user} />
                  </>
                ) : visibleSettingItem === 'Definir categorías o calibres del aguacate' ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <CalibersSettingsSection user={user} />
                  </>
                ) : visibleSettingItem === 'Facturación electrónica' && canAccessElectronicInvoicing(user) ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <FeSettingsSection />
                  </>
                ) : visibleSettingItem === 'Productos' ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <ProductsSettingsSection user={user} />
                  </>
                ) : visibleSettingItem === 'Tipos de fruta' ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <FruitTypesSettingsSection user={user} />
                  </>
                ) : visibleSettingItem === 'Cámaras de frío' ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <ColdRoomsSettingsSection user={user} />
                  </>
                ) : visibleSettingItem === 'Trabajadores' ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <WorkersPage user={user} />
                  </>
                ) : visibleSettingItem === 'Posiciones de trabajo' ? (
                  <>
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={() => setActiveSettingItem('')}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ← Volver a Configuración
                      </button>
                    </div>
                    <JobPositionsSettingsSection />
                  </>
                ) : (
                  <section className="rounded-2xl border border-white/50 bg-white/85 p-5 text-slate-800 shadow">
                    <h3 className="text-base font-semibold text-lime-800">Configuración del sistema</h3>
                    <p className="mt-1 text-sm text-slate-600">
                      {isPlantRole(user)
                        ? 'La contraseña de esta cuenta la cambia el administrador.'
                        : isBoardMember(user)
                        ? 'Puede cambiar su contraseña y consultar los calibres y períodos.'
                        : 'Catálogos y parámetros administrativos que deben configurarse en este módulo.'}
                    </p>

                    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {CONFIG_GROUPS.map((group) => {
                        const items = group.items.filter((item) => {
                          if (isPlantRole(user)) return false;
                          if (item.label === 'Facturación electrónica') return canAccessElectronicInvoicing(user);
                          if (isBoardMember(user)) {
                            return (
                              item.label === 'Cambiar contraseña' ||
                              item.label === 'Definir categorías o calibres del aguacate'
                            );
                          }
                          if (item.label === 'Categorías de activos') return canManageOperationalCatalogs(user);
                          if (item.label === 'Categorías de gastos') return canManageOperationalCatalogs(user);
                          if (item.label === 'Gestión de usuarios') return isTenantAdmin(user);
                          return true;
                        });
                        if (items.length === 0) return null;
                        return (
                        <section
                          key={group.title}
                          className="rounded-xl border border-slate-200 bg-slate-50/90 p-3"
                        >
                          <h4 className="mb-2 text-sm font-semibold text-slate-800">{group.title}</h4>
                          <div className="grid grid-cols-1 gap-2">
                            {items.map((item) => {
                              const isCalibersItem = item.label === 'Definir categorías o calibres del aguacate';
                              const isProductsItem = item.label === 'Productos';
                              const isFeItem = item.label === 'Facturación electrónica';
                              const isFruitTypesItem = item.label === 'Tipos de fruta';
                              const isColdRoomsItem = item.label === 'Cámaras de frío';
                              const isWorkersItem = item.label === 'Trabajadores';
                              const isJobPositionsItem = item.label === 'Posiciones de trabajo';
                              const isAffiliationItem = item.label === 'Monto de afiliación';
                              const isAssetCats = item.label === 'Categorías de activos';
                              const isExpenseCats = item.label === 'Categorías de gastos';
                              const isUsersMgmt = item.label === 'Gestión de usuarios';
                              const isChangePassword = item.label === 'Cambiar contraseña';
                              return (
                                <button
                                  key={item.label}
                                  type="button"
                                  onClick={() => {
                                    if (isAssetCats) {
                                      navigate('/settings/asset-categories');
                                      return;
                                    }
                                    if (isExpenseCats) {
                                      navigate('/settings/expense-categories');
                                      return;
                                    }
                                    if (isUsersMgmt) {
                                      navigate('/settings/users');
                                      return;
                                    }
                                    if (isChangePassword) {
                                      navigate('/settings/change-password');
                                      return;
                                    }
                                    if (isCalibersItem || isProductsItem || isFeItem || isColdRoomsItem || isFruitTypesItem || isWorkersItem || isJobPositionsItem || isAffiliationItem) {
                                      setActiveSettingItem(item.label);
                                    }
                                  }}
                                  className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm hover:border-lime-300 hover:bg-lime-50/50"
                                >
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-lime-100 text-lime-700">
                                    <DashboardMenuIcon name={item.icon} />
                                  </span>
                                  <span>{item.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                        );
                      })}
                    </div>
                  </section>
                )}
              </>
              </OfflineModuleGate>
            ) : (
              <HomeLanding
                userName={getUserDisplayName(user) || 'Usuario'}
                onSelectMenu={handleMenuSelection}
              />
            )}
    </DashboardShell>
  );
}

/** Visibilidad del menú lateral (misma lógica que DashboardShell). */
function HomeLanding({ userName, onSelectMenu }) {
  const online = useOnlineStatus();
  const [offlineHint, setOfflineHint] = useState('');

  function trySelectMenu(label) {
    if (!online && !isOfflineMenuLabel(label)) {
      setOfflineHint(OFFLINE_UNAVAILABLE_MESSAGE);
      return;
    }
    setOfflineHint('');
    onSelectMenu(label);
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      {online ? (
        <HomeDashboard userName={userName} onOpen={trySelectMenu} />
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-6 text-slate-800 shadow-sm">
          <p className="text-2xl font-semibold">
            Bienvenido(a), <span className="text-lime-700">{userName}</span>
          </p>
          <p className="mt-2 text-sm text-slate-600">Sin conexión no se cargan los gráficos.</p>
        </div>
      )}
      {offlineHint ? <p className="text-sm text-amber-800">{offlineHint}</p> : null}
    </div>
  );
}
