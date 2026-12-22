import { useState } from 'react';
import {
  MENU_ITEMS,
  canAccessEstadisticas,
  canAccessPlanilla,
  canAccessAguinaldo,
  canManageExpenses,
  canManageFixedAssets,
  canAccessElectronicInvoicing,
  isPlantRole,
  PLANT_MENU,
} from './dashboardMenuData.js';
import DashboardMenuIcon from './DashboardMenuIcon.jsx';
import { getUserDisplayName } from '../utils/userDisplayName.js';
import { isTenantAdmin } from './dashboardMenuData.js';
import { licenseExpiryDisplayForUser } from '../utils/licenseExpiryDisplay.js';
import OfflineStatusBar from '../components/OfflineStatusBar.jsx';

/**
 * Marco visual compartido con el panel principal: barra lateral, encabezado y pie de sesión.
 */
export default function DashboardShell({
  user,
  highlightedMenu,
  onMenuItemClick,
  onLogout,
  banner = null,
  mainClassName = 'min-h-[calc(100vh-53px)] bg-slate-100 p-6',
  mainStyle,
  children,
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const displayName = getUserDisplayName(user);
  const licenseExpiryLabel = licenseExpiryDisplayForUser(user);

  function handleMenuClick(item) {
    onMenuItemClick(item.label);
    setSidebarOpen(false);
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-100">
      <div className="grid min-h-screen w-full grid-cols-1">
        {sidebarOpen ? (
          <button
            type="button"
            aria-label="Cerrar menú"
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
          />
        ) : null}

        <aside
          className={`fixed inset-y-0 left-0 z-40 flex h-dvh flex-col overflow-hidden bg-slate-900 py-5 transition-transform duration-200 lg:translate-x-0 ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          } ${sidebarCollapsed ? 'w-[84px] px-2' : 'w-[250px] px-4'}`}
        >
          <div className="mb-4 shrink-0 rounded-lg bg-slate-800 px-3 py-2 text-center text-sm font-semibold text-slate-100">
            {sidebarCollapsed ? (isPlantRole(user) ? 'PLT' : 'ADM') : (isPlantRole(user) ? 'Planta' : 'Administración')}
          </div>

          <nav aria-label="Menú principal" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
            <ul className="space-y-1">
              {MENU_ITEMS.filter((item) => {
                if (isPlantRole(user)) return PLANT_MENU.has(item.label);
                if (item.label === 'Compras') return canAccessElectronicInvoicing(user);
                if (item.label === 'Activos') return canManageFixedAssets(user);
                if (item.label === 'Gastos') return canManageExpenses(user);
                if (item.label === 'Estadísticas') return canAccessEstadisticas(user);
                if (item.label === 'Planilla') return canAccessPlanilla(user);
                if (item.label === 'Previsiones de aguinaldo') return canAccessAguinaldo(user);
                return true;
              }).map((item) => (
                <li key={item.label}>
                  <button
                    type="button"
                    onClick={() => handleMenuClick(item)}
                    className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
                      highlightedMenu === item.label
                        ? 'bg-lime-700 font-semibold text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-md ${
                        highlightedMenu === item.label ? 'bg-white/20' : 'bg-white/5'
                      }`}
                    >
                      <DashboardMenuIcon name={item.icon} />
                    </span>
                    {!sidebarCollapsed ? <span>{item.label}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        <main
          className={`relative min-h-screen overflow-hidden transition-all ${sidebarCollapsed ? 'lg:ml-[84px]' : 'lg:ml-[250px]'}`}
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button
                type="button"
                aria-label="Abrir menú"
                onClick={() => setSidebarOpen(true)}
                className="inline-flex items-center justify-center rounded border border-slate-300 px-2 py-1 text-slate-700 lg:hidden"
              >
                ☰
              </button>
              <button
                type="button"
                aria-label="Contraer menú"
                onClick={() => setSidebarCollapsed((v) => !v)}
                className="hidden items-center justify-center rounded border border-slate-300 px-2 py-1 text-slate-700 lg:inline-flex"
              >
                {sidebarCollapsed ? '»' : '«'}
              </button>
              <img
                src="/images/Original%20con%20fondo.jpeg"
                alt=""
                className="h-9 w-9 shrink-0 rounded-md object-cover"
              />
              <div className="min-w-0 text-xs font-semibold leading-snug text-lime-700 sm:text-sm">
                Asociación de Fruticultores de Llano Bonito de León Cortés
              </div>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-slate-600">{displayName}</span>
              {isPlantRole(user) ? null : (
                <button type="button" className="text-lime-700 hover:underline">
                  Cambiar contraseña
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                className="font-medium text-lime-800 hover:underline"
              >
                Salir
              </button>
            </div>
          </div>

          {banner}
          <OfflineStatusBar />

          <div className={mainClassName} style={mainStyle}>
            {children}

            <div className="mt-6 rounded-xl border border-white/50 bg-white/75 px-4 py-3 text-sm text-slate-700 shadow">
              Sesión activa como <span className="font-semibold">{displayName}</span>
              {user?.role ? (
                <>
                  {' '}
                  · rol <span className="font-semibold">{user.role}</span>
                </>
              ) : null}
              {user?.clientName ? (
                <>
                  {' '}
                  · <span className="font-semibold">{user.clientName}</span>
                </>
              ) : null}
              {isTenantAdmin(user) && licenseExpiryLabel ? (
                <>
                  <br />
                  <span className="text-slate-600">
                    Vencimiento de la licencia:{' '}
                    <span className="font-semibold text-slate-800">{licenseExpiryLabel}</span>
                  </span>
                </>
              ) : null}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
