import { useEffect, useMemo, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  getTransportGuide,
  listTransportDrivers,
  listTransportGuides,
  listTransportPicks,
  listTransportUnits,
  saveTransportGuide,
  saveTransportUnit,
  setTransportUnitActive,
  voidTransportGuide,
} from '../services/transport.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { exportTableToExcel } from '../utils/tableExport.js';

const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';

const GUIDE_STATE = {
  pending: 'Pendiente',
  partial: 'En entrega',
  delivered: 'Entregada',
  returned: 'Devuelta',
  mixed: 'Con devolución',
  voided: 'Anulada',
};

function toCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function formatKg(cents) {
  if (cents == null) return '—';
  return (cents / 100).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(value) {
  if (!value) return '';
  const [year, month, day] = String(value).slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

function todayCostaRica() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

function fold(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function unitLabel(unit) {
  if (!unit) return '';
  return unit.alias ? `${unit.plate} · ${unit.alias}` : unit.plate;
}

function orderLabel(row) {
  return row.purchase_order_number
    ? `Orden ${row.purchase_order_number}${row.purchase_order_on ? ` · ${formatDate(row.purchase_order_on)}` : ''}`
    : 'Sin orden de compra';
}

function caliberLines(line) {
  return (Array.isArray(line?.calibers) ? line.calibers : [])
    .filter((item) => item?.caliber_name && Number(item.box_count) >= 1);
}

function printGuide(guide) {
  const rows = (guide.lines || []).map((line) => `
    <tr>
      <td>${escapeHtml(line.customer_name)}</td>
      <td>${escapeHtml(orderLabel(line))}</td>
      <td>${escapeHtml(line.pick_number)}</td>
      <td>${caliberLines(line).map((item) => `<div>${escapeHtml(item.caliber_name)} · ${escapeHtml(item.box_count)} cajas</div>`).join('')}</td>
      <td class="num">${escapeHtml(line.box_count)}</td>
      <td class="num">${escapeHtml(formatKg(toCents(line.gross_kg)))} kg</td>
      <td class="date"></td>
      <td class="write"></td>
      <td class="write"></td>
      <td class="write"></td>
    </tr>
  `).join('');
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  doc.open();
  const base = window.location.origin;
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><base href="${base}/"><title>${escapeHtml(guide.guide_number)}</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      body { margin: 0; color: #000; font: 13px/1.35 Arial, sans-serif; }
      .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
      h1 { margin: 0 0 6px; font-size: 20px; }
      p { margin: 0; }
      .head img { width: 42mm; height: auto; max-height: 22mm; object-fit: contain; }
      table { width: 100%; border-collapse: collapse; margin-top: 10px; }
      th, td { border: 1px solid #334155; padding: 6px; vertical-align: top; }
      th { text-align: left; background: #f8fafc; }
      td.num { text-align: right; white-space: nowrap; }
      th.date, td.date { width: 22mm; }
      th.write, td.write { width: 16%; }
      td.date, td.write { height: 28mm; }
    </style></head><body>
    <div class="head">
      <div>
        <h1>Guía ${escapeHtml(guide.guide_number)}</h1>
        <p>Salida: ${escapeHtml(formatDate(guide.departure_on))}<br>
        Chofer: ${escapeHtml(guide.driver_name)}<br>
        Unidad: ${escapeHtml(unitLabel({ plate: guide.unit_plate, alias: guide.unit_alias }))}</p>
      </div>
      <img src="/images/FONDO%20BLANCO%201.png" alt="Asociación de Fruticultores de Llano Bonito de León Cortés">
    </div>
    <table>
      <thead><tr>
        <th>Cliente</th><th>Orden</th><th>Alistado</th><th>Detalle</th><th>Cajas</th><th>Peso bruto</th>
        <th class="date">Fecha</th><th class="write">Nombre</th><th class="write">Firma</th><th class="write">Devolución</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    </body></html>`);
  doc.close();
  const images = [...doc.images];
  const ready = images.length
    ? Promise.all(images.map((img) => (img.complete ? Promise.resolve() : new Promise((done) => {
      img.onload = done;
      img.onerror = done;
    }))))
    : Promise.resolve();
  const win = iframe.contentWindow;
  const finish = () => {
    win.removeEventListener('afterprint', finish);
    setTimeout(() => iframe.remove(), 400);
  };
  win.addEventListener('afterprint', finish);
  ready.then(() => {
    win.focus();
    win.print();
  });
}

function SidePanel({ title, subtitle, onClose, children, footer }) {
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30">
      <div className="flex h-full w-full max-w-6xl flex-col bg-white shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
            {subtitle ? <p className="text-sm text-slate-500">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="text-sm text-slate-500">Cerrar</button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="border-t border-slate-200 px-5 py-4">{footer}</footer> : null}
      </div>
    </div>
  );
}

export default function TransportPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [tab, setTab] = useState('guides');
  const [guides, setGuides] = useState([]);
  const [units, setUnits] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [picks, setPicks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [panelError, setPanelError] = useState('');
  const [guide, setGuide] = useState(null);
  const [guideMode, setGuideMode] = useState('');
  const [departureOn, setDepartureOn] = useState(todayCostaRica());
  const [driverId, setDriverId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [lines, setLines] = useState([]);
  const [customerQuery, setCustomerQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerFiltering, setCustomerFiltering] = useState(false);
  const [orderQuery, setOrderQuery] = useState('');
  const [unitMode, setUnitMode] = useState('');
  const [unitForm, setUnitForm] = useState(null);

  async function refresh() {
    const [guideRows, unitRows] = await Promise.all([
      listTransportGuides().catch(() => []),
      listTransportUnits().catch(() => []),
    ]);
    setGuides(Array.isArray(guideRows) ? guideRows : []);
    setUnits(Array.isArray(unitRows) ? unitRows : []);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    refresh()
      .catch((err) => {
        if (active) setError(err?.message || 'No se pudo cargar el transporte.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeUnits = useMemo(() => units.filter((row) => row.is_active), [units]);
  const unitChoices = useMemo(() => {
    const current = units.find((row) => row.id === unitId);
    if (current && !current.is_active && !activeUnits.some((row) => row.id === current.id)) {
      return [current, ...activeUnits];
    }
    return activeUnits;
  }, [units, activeUnits, unitId]);

  const availablePicks = useMemo(() => {
    const used = new Set(lines.map((line) => line.pick_list_id));
    return picks.filter((row) => !used.has(row.id));
  }, [picks, lines]);

  const customerChoices = useMemo(() => {
    const byId = new Map();
    availablePicks.forEach((row) => {
      if (!row.customer_id || byId.has(row.customer_id)) return;
      byId.set(row.customer_id, row.customer_name);
    });
    const query = customerFiltering ? fold(customerQuery) : '';
    return [...byId.entries()]
      .filter(([, name]) => !query || fold(name).includes(query))
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [availablePicks, customerQuery, customerFiltering]);

  const pickChoices = useMemo(() => {
    const order = fold(orderQuery);
    return availablePicks.filter((row) => {
      if (selectedCustomerId && row.customer_id !== selectedCustomerId) return false;
      if (!selectedCustomerId && !order) return false;
      if (!order) return true;
      const orderText = fold(`${row.pick_number} ${row.purchase_order_number || ''}`);
      return orderText.includes(order);
    });
  }, [availablePicks, selectedCustomerId, orderQuery]);

  useEffect(() => {
    const order = fold(orderQuery);
    if (!order) return;
    const matches = (exact) => availablePicks.filter((row) => {
      const pickNumber = fold(row.pick_number);
      const purchaseOrder = fold(row.purchase_order_number || '');
      return exact
        ? pickNumber === order || purchaseOrder === order
        : pickNumber.includes(order) || purchaseOrder.includes(order);
    });
    const found = matches(true);
    const rows = found.length ? found : matches(false);
    const customerIds = [...new Set(rows.map((row) => row.customer_id).filter(Boolean))];
    if (customerIds.length !== 1) return;
    const customer = rows.find((row) => row.customer_id === customerIds[0]);
    if (!customer) return;
    setSelectedCustomerId(customer.customer_id);
    setCustomerQuery(customer.customer_name);
    setCustomerFiltering(false);
  }, [orderQuery, availablePicks]);

  function openGuideForm(detail, mode) {
    setGuide(detail);
    setGuideMode(mode);
    setDepartureOn(detail?.departure_on || todayCostaRica());
    setDriverId(detail?.driver_id || '');
    setUnitId(detail?.unit_id || '');
    setLines((detail?.lines || []).map((line) => ({ ...line })));
    setCustomerQuery('');
    setSelectedCustomerId('');
    setCustomerOpen(false);
    setCustomerFiltering(false);
    setOrderQuery('');
    setPanelError('');
  }

  async function loadGuideOptions(guideId) {
    const [driverRows, pickRows] = await Promise.all([
      listTransportDrivers().catch(() => []),
      listTransportPicks(guideId).catch(() => []),
    ]);
    setDrivers(Array.isArray(driverRows) ? driverRows : []);
    setPicks(Array.isArray(pickRows) ? pickRows : []);
  }

  async function startGuide() {
    setSaving(true);
    setError('');
    try {
      await loadGuideOptions('');
      openGuideForm(null, 'create');
    } catch (err) {
      setError(err?.message || 'No se pudo preparar la guía.');
    } finally {
      setSaving(false);
    }
  }

  async function openGuide(row, mode) {
    setSaving(true);
    setError('');
    try {
      const detail = await getTransportGuide(row.id);
      if (mode === 'edit') await loadGuideOptions(detail.id);
      openGuideForm(detail, mode);
    } catch (err) {
      setError(err?.message || 'No se pudo abrir la guía.');
    } finally {
      setSaving(false);
    }
  }

  function addPick(row) {
    setLines((current) => [...current, {
      pick_list_id: row.id,
      pick_number: row.pick_number,
      customer_id: row.customer_id,
      customer_name: row.customer_name,
      purchase_order_on: row.purchase_order_on,
      purchase_order_number: row.purchase_order_number,
      box_count: row.box_count,
      gross_kg: row.gross_kg,
      calibers: row.calibers || [],
    }]);
    setOrderQuery('');
    setCustomerQuery(row.customer_name);
    setSelectedCustomerId(row.customer_id || '');
    setCustomerFiltering(false);
    setCustomerOpen(false);
  }

  async function handleSaveGuide() {
    setSaving(true);
    setPanelError('');
    try {
      const saved = await saveTransportGuide({
        departureOn,
        driverId,
        unitId,
        lines: lines.map((line) => ({ pickListId: line.pick_list_id })),
      }, guide?.id);
      openGuideForm(saved, 'view');
      await refresh();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo guardar la guía.');
    } finally {
      setSaving(false);
    }
  }

  async function handleVoidGuide(row) {
    const current = row?.id ? row : guide;
    if (!current?.id) return;
    if (!window.confirm(`Se anula la guía ${current.guide_number}. Los pedidos pueden usarse en otra guía.`)) return;
    setSaving(true);
    setError('');
    setPanelError('');
    try {
      const saved = await voidTransportGuide(current.id);
      if (guide?.id === current.id) openGuideForm(saved, 'view');
      await refresh();
    } catch (err) {
      const message = err?.message || 'No se pudo anular la guía.';
      if (guide?.id === current.id) setPanelError(message);
      else setError(message);
    } finally {
      setSaving(false);
    }
  }

  function startUnit() {
    setUnitForm({ plate: '', model: '', model_year: '', alias: '' });
    setUnitMode('create');
    setPanelError('');
  }

  function openUnit(row, mode) {
    setUnitForm({ ...row, model_year: String(row.model_year) });
    setUnitMode(mode);
    setPanelError('');
  }

  async function handleSaveUnit() {
    setSaving(true);
    setPanelError('');
    try {
      await saveTransportUnit({
        plate: unitForm.plate,
        model: unitForm.model,
        modelYear: unitForm.model_year,
        alias: unitForm.alias,
      }, unitMode === 'edit' ? unitForm.id : undefined);
      setUnitMode('');
      setUnitForm(null);
      await refresh();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo guardar la unidad.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUnitActive(row) {
    const next = row.is_active !== true;
    if (!window.confirm(next ? `Se activa ${row.plate}.` : `Se inactiva ${row.plate}. No se podrá elegir en guías nuevas.`)) return;
    setSaving(true);
    setError('');
    try {
      await setTransportUnitActive(row.id, next);
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo cambiar la unidad.');
    } finally {
      setSaving(false);
    }
  }

  function exportExcel() {
    const listedGuides = tab === 'guides' ? guides : [];
    const listedUnits = tab === 'units' ? units : [];
    if (tab === 'guides' && !listedGuides.length) throw new Error('No hay guías para exportar.');
    if (tab === 'units' && !listedUnits.length) throw new Error('No hay unidades para exportar.');
    return exportTableToExcel({
      filename: tab === 'guides' ? 'guias-de-transporte' : 'unidades-de-transporte',
      sheets: [tab === 'guides' ? {
        name: 'Guías',
        columns: [
          { header: 'Guía', value: (row) => row.guide_number || '' },
          { header: 'Salida', value: (row) => row.departure_on || '' },
          { header: 'Chofer', value: (row) => row.driver_name || '' },
          { header: 'Unidad', value: (row) => unitLabel({ plate: row.unit_plate, alias: row.unit_alias }) },
          { header: 'Pedidos', value: (row) => row.line_count ?? '' },
          { header: 'Estado', value: (row) => GUIDE_STATE[row.state] || row.state || '' },
        ],
        rows: listedGuides,
      } : {
        name: 'Unidades',
        columns: [
          { header: 'Placa', value: (row) => row.plate || '' },
          { header: 'Modelo', value: (row) => row.model || '' },
          { header: 'Año', value: (row) => row.model_year || '' },
          { header: 'Alias', value: (row) => row.alias || '' },
          { header: 'Estado', value: (row) => (row.is_active ? 'Activa' : 'Inactiva') },
        ],
        rows: listedUnits,
      }],
    });
  }

  const guideEditable = guideMode === 'create' || guideMode === 'edit';

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Unidades de transporte</h3>
          <p className="text-sm text-slate-600">Guías para el chofer y el detalle de los camiones.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!readOnly ? <ExportExcelButton onExport={exportExcel} disabled={loading} /> : null}
          <button type="button" onClick={() => setTab('guides')} className={tab === 'guides' ? PRIMARY_BUTTON_CLASS : OUTLINE_BUTTON_CLASS}>Guías de transporte</button>
          <button type="button" onClick={() => setTab('units')} className={tab === 'units' ? PRIMARY_BUTTON_CLASS : OUTLINE_BUTTON_CLASS}>Unidades de transporte</button>
        </div>
      </header>
      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      {tab === 'guides' ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            {readOnly ? null : (
              <button type="button" onClick={startGuide} disabled={saving} className={PRIMARY_BUTTON_CLASS}>Nueva guía</button>
            )}
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Guía</th>
                  <th className="px-3 py-2 font-medium">Salida</th>
                  <th className="px-3 py-2 font-medium">Chofer</th>
                  <th className="px-3 py-2 font-medium">Unidad</th>
                  <th className="px-3 py-2 font-medium">Pedidos</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="px-3 py-4 text-slate-500">Cargando...</td></tr>
                ) : guides.length === 0 ? (
                  <tr><td colSpan={7} className="px-3 py-4 text-slate-500">Todavía no hay guías.</td></tr>
                ) : guides.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium">{row.guide_number}</td>
                    <td className="px-3 py-2">{formatDate(row.departure_on)}</td>
                    <td className="px-3 py-2">{row.driver_name}</td>
                    <td className="px-3 py-2">{unitLabel({ plate: row.unit_plate, alias: row.unit_alias })}</td>
                    <td className="px-3 py-2">{row.line_count}</td>
                    <td className="px-3 py-2">{GUIDE_STATE[row.state] || row.state}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => openGuide(row, 'view')} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Ver</button>
                        {!readOnly && row.state !== 'voided' ? (
                          <button type="button" onClick={() => openGuide(row, 'edit')} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Editar</button>
                        ) : null}
                        {!readOnly && row.state !== 'voided' ? (
                          <button type="button" onClick={() => handleVoidGuide(row)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Anular</button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            {readOnly ? null : (
              <button type="button" onClick={startUnit} disabled={saving} className={PRIMARY_BUTTON_CLASS}>Nueva unidad</button>
            )}
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Placa</th>
                  <th className="px-3 py-2 font-medium">Modelo</th>
                  <th className="px-3 py-2 font-medium">Año</th>
                  <th className="px-3 py-2 font-medium">Alias</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={6} className="px-3 py-4 text-slate-500">Cargando...</td></tr>
                ) : units.length === 0 ? (
                  <tr><td colSpan={6} className="px-3 py-4 text-slate-500">Todavía no hay unidades.</td></tr>
                ) : units.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium">{row.plate}</td>
                    <td className="px-3 py-2">{row.model}</td>
                    <td className="px-3 py-2">{row.model_year}</td>
                    <td className="px-3 py-2">{row.alias || '—'}</td>
                    <td className="px-3 py-2">{row.is_active ? 'Activa' : 'Inactiva'}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => openUnit(row, 'view')} className={OUTLINE_BUTTON_CLASS}>Ver</button>
                        {!readOnly ? (
                          <button type="button" onClick={() => openUnit(row, 'edit')} className={OUTLINE_BUTTON_CLASS}>Editar</button>
                        ) : null}
                        {!readOnly ? (
                          <button type="button" onClick={() => handleUnitActive(row)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>
                            {row.is_active ? 'Inactivar' : 'Activar'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {guideMode ? (
        <SidePanel
          title={guide ? `Guía ${guide.guide_number}` : 'Nueva guía'}
          subtitle={guide?.created_label ? `Generada ${guide.created_label}` : 'El número se asigna al guardar.'}
          onClose={() => setGuideMode('')}
          footer={(
            <div className="flex flex-wrap gap-2">
              {panelError ? <p className="w-full text-sm text-rose-800">{panelError}</p> : null}
              {guideEditable && !readOnly ? (
                <button type="button" onClick={handleSaveGuide} disabled={saving} className={PRIMARY_BUTTON_CLASS}>
                  {saving ? 'Guardando...' : 'Guardar guía'}
                </button>
              ) : null}
              {guide && guideMode === 'view' && !readOnly && !guide.voided ? (
                <button type="button" onClick={() => openGuide(guide, 'edit')} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Editar</button>
              ) : null}
              {guide && !readOnly ? (
                <button type="button" onClick={() => printGuide(guide)} className={OUTLINE_BUTTON_CLASS}>Imprimir</button>
              ) : null}
              {guide && !guide.voided && !readOnly ? (
                <button type="button" onClick={() => handleVoidGuide(guide)} disabled={saving} className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm text-rose-800">Anular</button>
              ) : null}
            </div>
          )}
        >
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block text-sm font-semibold">
                Fecha de salida
                <input type="date" value={departureOn} disabled={!guideEditable} onChange={(event) => setDepartureOn(event.target.value)} className={`${INPUT_CLASS} mt-1 font-normal`} />
              </label>
              <label className="block text-sm font-semibold">
                Chofer
                <select value={driverId} disabled={!guideEditable} onChange={(event) => setDriverId(event.target.value)} className={`${INPUT_CLASS} mt-1 font-normal`}>
                  <option value="">Seleccione</option>
                  {drivers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                  {guide && driverId && !drivers.some((row) => row.id === driverId) ? (
                    <option value={driverId}>{guide.driver_name}</option>
                  ) : null}
                </select>
              </label>
              <label className="block text-sm font-semibold">
                Unidad
                <select value={unitId} disabled={!guideEditable} onChange={(event) => setUnitId(event.target.value)} className={`${INPUT_CLASS} mt-1 font-normal`}>
                  <option value="">Seleccione</option>
                  {unitChoices.map((row) => <option key={row.id} value={row.id}>{unitLabel(row)}</option>)}
                </select>
              </label>
            </div>
            {guideEditable && drivers.length === 0 ? (
              <p className="text-sm text-amber-800">No hay trabajadores activos con puesto de chofer.</p>
            ) : null}
            {guideEditable && activeUnits.length === 0 ? (
              <p className="text-sm text-amber-800">No hay unidades activas. Créelas en la otra pestaña.</p>
            ) : null}

            {guideEditable ? (
              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <h4 className="text-sm font-semibold">Agregar pedido</h4>
                <p className="text-sm text-slate-600">Elija el cliente y la orden de compra, o escriba el número del alistado. Solo aparecen alistados finalizados.</p>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="block text-sm">
                    Cliente
                    <input
                      value={customerQuery}
                      placeholder="Nombre del cliente"
                      onFocus={(event) => {
                        event.target.select();
                        setCustomerOpen(true);
                        setCustomerFiltering(false);
                      }}
                      onBlur={() => setCustomerOpen(false)}
                      onChange={(event) => {
                        setCustomerQuery(event.target.value);
                        setSelectedCustomerId('');
                        setCustomerFiltering(true);
                        setCustomerOpen(true);
                      }}
                      className={`${INPUT_CLASS} mt-1`}
                    />
                    {customerOpen ? (
                      <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white">
                        {customerChoices.length === 0 ? (
                          <li className="px-3 py-2 text-sm text-slate-500">
                            {customerFiltering && customerQuery ? 'Ningún cliente coincide.' : 'No hay clientes con alistado listo.'}
                          </li>
                        ) : customerChoices.map((customer) => (
                          <li key={customer.id}>
                            <button
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                setCustomerQuery(customer.name);
                                setSelectedCustomerId(customer.id);
                                setCustomerFiltering(false);
                                setCustomerOpen(false);
                                setOrderQuery('');
                              }}
                              className="w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-lime-50"
                            >
                              {customer.name}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                  <label className="block text-sm">
                    Orden o alistado
                    <input value={orderQuery} onChange={(event) => setOrderQuery(event.target.value)} placeholder="Consecutivo o número de alistado" className={`${INPUT_CLASS} mt-1`} />
                  </label>
                </div>
                {pickChoices.length > 0 ? (
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {pickChoices.map((row) => (
                      <li key={row.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span>{row.customer_name} · {row.pick_number} · {orderLabel(row)} · {row.box_count} cajas · {formatKg(toCents(row.gross_kg))} kg</span>
                        <button type="button" onClick={() => addPick(row)} className={OUTLINE_BUTTON_CLASS}>Agregar</button>
                      </li>
                    ))}
                  </ul>
                ) : selectedCustomerId ? (
                  <p className="text-sm text-slate-500">Este cliente no tiene alistados disponibles.</p>
                ) : null}
              </div>
            ) : null}

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-2 font-medium">Cliente</th>
                    <th className="px-2 py-2 font-medium">Pedido</th>
                    <th className="px-2 py-2 font-medium">Detalle</th>
                    <th className="px-2 py-2 font-medium">Cajas</th>
                    <th className="px-2 py-2 font-medium">Peso bruto</th>
                    {guideEditable ? <th className="px-2 py-2 font-medium">Acción</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {lines.length === 0 ? (
                    <tr><td colSpan={guideEditable ? 6 : 5} className="px-3 py-3 text-slate-500">Esta guía todavía no tiene pedidos.</td></tr>
                  ) : lines.map((line) => (
                    <tr key={line.pick_list_id} className="border-t border-slate-100 align-top">
                      <td className="px-3 py-2 font-medium">{line.customer_name}</td>
                      <td className="px-2 py-2">{line.pick_number}<div className="text-xs text-slate-500">{orderLabel(line)}</div></td>
                      <td className="px-2 py-2">
                        {caliberLines(line).map((item, index) => (
                          <div key={`${index}-${item.caliber_name}`}>{item.caliber_name} · {item.box_count} cajas</div>
                        ))}
                      </td>
                      <td className="px-2 py-2">{line.box_count}</td>
                      <td className="px-2 py-2">{formatKg(toCents(line.gross_kg))} kg</td>
                      {guideEditable ? (
                        <td className="px-2 py-2">
                          <button type="button" onClick={() => setLines((current) => current.filter((item) => item.pick_list_id !== line.pick_list_id))} className={OUTLINE_BUTTON_CLASS}>Quitar</button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {readOnly ? null : (
              <p className="text-sm text-slate-600">Al imprimir, la guía sale en horizontal con espacio para anotar a mano la fecha, el nombre, la firma y la devolución.</p>
            )}
          </div>
        </SidePanel>
      ) : null}

      {unitMode && unitForm ? (
        <SidePanel
          title={unitMode === 'create' ? 'Nueva unidad' : unitForm.plate}
          subtitle={unitMode === 'view' ? (unitForm.is_active ? 'Activa' : 'Inactiva') : 'Placa, modelo, año y alias.'}
          onClose={() => setUnitMode('')}
          footer={(
            <div className="flex flex-wrap gap-2">
              {panelError ? <p className="w-full text-sm text-rose-800">{panelError}</p> : null}
              {unitMode !== 'view' && !readOnly ? (
                <button type="button" onClick={handleSaveUnit} disabled={saving} className={PRIMARY_BUTTON_CLASS}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              ) : null}
              {unitMode === 'view' && !readOnly ? (
                <button type="button" onClick={() => setUnitMode('edit')} className={OUTLINE_BUTTON_CLASS}>Editar</button>
              ) : null}
              {unitMode === 'view' && !readOnly ? (
                <button type="button" onClick={() => handleUnitActive(unitForm)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>
                  {unitForm.is_active ? 'Inactivar' : 'Activar'}
                </button>
              ) : null}
            </div>
          )}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-sm font-semibold">
              Placa
              <input value={unitForm.plate} disabled={unitMode === 'view'} onChange={(event) => setUnitForm({ ...unitForm, plate: event.target.value })} className={`${INPUT_CLASS} mt-1 font-normal`} />
            </label>
            <label className="block text-sm font-semibold">
              Modelo
              <input value={unitForm.model} disabled={unitMode === 'view'} onChange={(event) => setUnitForm({ ...unitForm, model: event.target.value })} className={`${INPUT_CLASS} mt-1 font-normal`} />
            </label>
            <label className="block text-sm font-semibold">
              Año
              <input inputMode="numeric" value={unitForm.model_year} disabled={unitMode === 'view'} onChange={(event) => setUnitForm({ ...unitForm, model_year: event.target.value })} className={`${INPUT_CLASS} mt-1 font-normal`} />
            </label>
            <label className="block text-sm font-semibold">
              Alias
              <input value={unitForm.alias || ''} disabled={unitMode === 'view'} onChange={(event) => setUnitForm({ ...unitForm, alias: event.target.value })} placeholder="Opcional" className={`${INPUT_CLASS} mt-1 font-normal`} />
            </label>
          </div>
        </SidePanel>
      ) : null}
    </section>
  );
}
