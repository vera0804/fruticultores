import { useEffect, useMemo, useRef, useState } from 'react';
import { isBoardMember, isPlantRole, isTenantAdmin } from '../layouts/dashboardMenuData.js';
import { listColdRooms } from '../services/coldRooms.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { exportTableToExcel } from '../utils/tableExport.js';
import { listAllWorkers } from '../services/workers.js';
import { downloadAffiliationBalancePdf } from '../services/associates.js';
import {
  downloadFruitSelectionPdf,
  getFruitSelectionLot,
  getFruitSelectionReceipt,
  listFruitSelection,
  resetFruitSelectionDraft,
  saveFruitSelection,
  updateFruitSelection,
  voidFruitSelection,
} from '../services/fruitSelection.js';

const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:bg-slate-50';

const STATUS_LABEL = {
  sin_clasificar: 'Sin clasificar',
  en_seleccion: 'En selección',
};

const EMPTY_FILTERS = {
  date: '',
  code: '',
  fruit: '',
  associate: '',
  responsible: '',
  status: '',
};

const STATUS_FILTERS = [
  ['sin_clasificar', 'Sin clasificar'],
  ['en_seleccion', 'En selección'],
  ['emitido', 'Recibo emitido'],
  ['anulado', 'Anulado'],
];

const SELECTION_RULES = 'Al clasificar, la fruta puede quedar en más cajas. Solo se resta 1,5 kg por cada caja nueva. La merma de la recepción se descuenta una sola vez y el pago sigue en el neto de ese recibo. El desecho se le paga al asociado y no entra al inventario. Si el peso sin cajas baja, y esa baja no pasa de la merma ya informada, el inventario guarda lo pesado, sin el desecho, y la diferencia queda como merma real. Si al pesar todo el lote salen hasta 3 kg de más, el inventario conserva el peso sin cajas de cada calibre, excepto el desecho, y esos kilos se pagan como Roña Grande o Roña Pequeña, rebajados en proporción al peso de cada calibre. Un avance guardado no clasifica el inventario: hasta emitir el recibo, el lote sigue entero como sin clasificar.';

function fold(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function workerName(worker) {
  return [worker?.first_name, worker?.last_name_1, worker?.last_name_2].filter(Boolean).join(' ');
}

function hasJobPosition(worker, name) {
  const positions = Array.isArray(worker?.positions) ? worker.positions : [];
  return positions.some((position) => fold(position?.name) === fold(name));
}

function selectionRowMatches(row, filters, kind) {
  if (filters.date) {
    const date = kind === 'receipt' ? row.receipt_date : row.received_date;
    if (date !== filters.date) return false;
  }
  if (filters.code) {
    const haystack = kind === 'receipt' ? `${row.lot_number || ''} ${row.receipt_number || ''}` : row.lot_number;
    if (!fold(haystack).includes(fold(filters.code))) return false;
  }
  if (filters.fruit && row.fruit_name !== filters.fruit) return false;
  if (filters.associate && !fold(`${row.associate_name || ''} ${row.associate_number || ''}`).includes(fold(filters.associate))) return false;
  if (filters.responsible) {
    const name = kind === 'receipt' ? row.responsible_name : row.selection_responsible_name;
    if (!fold(name).includes(fold(filters.responsible))) return false;
  }
  if (filters.status === 'sin_clasificar' || filters.status === 'en_seleccion') {
    return kind === 'pending' && row.status === filters.status;
  }
  if (filters.status === 'emitido') return kind === 'receipt' && !row.voided;
  if (filters.status === 'anulado') return kind === 'receipt' && Boolean(row.voided);
  return true;
}

function toCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function splitByWeight(total, weights) {
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  if (weightSum <= 0 || total <= 0) return weights.map(() => 0);
  const base = weights.map((weight) => Math.floor((total * weight) / weightSum));
  const left = total - base.reduce((sum, value) => sum + value, 0);
  const order = weights
    .map((weight, index) => ({ index, remainder: (total * weight) % weightSum }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let step = 0; step < left; step += 1) base[order[step].index] += 1;
  return base;
}

function receptionWasteCents(lot) {
  if (lot?.waste_kg != null && String(lot.waste_kg).trim() !== '') return toCents(lot.waste_kg) || 0;
  return (Number(lot?.box_count) || 0) * 50;
}

function priceCents(value) {
  if (value == null || String(value).trim() === '') return null;
  return toCents(value);
}

function lineMoney(kilosCents, unitCents) {
  if (kilosCents == null || unitCents == null || kilosCents <= 0) return null;
  const subtotal = Math.round((kilosCents * unitCents) / 100);
  const iva = Math.round(subtotal / 100);
  return { subtotal, iva, total: subtotal + iva };
}

function formatMoney(cents) {
  if (cents == null) return '—';
  return (cents / 100).toLocaleString('es-CR', { style: 'currency', currency: 'CRC' });
}

function formatKg(cents) {
  if (cents == null) return '—';
  return (cents / 100).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function isRonaName(name) {
  const folded = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return folded === 'rona grande' || folded === 'rona pequena';
}

function isDiscardName(name) {
  const folded = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return folded === 'desecho';
}

function formatDate(iso) {
  const [year, month, day] = String(iso || '').slice(0, 10).split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
}

function formatWhen(date, time) {
  const day = formatDate(date);
  if (!day) return '';
  return time ? `${day} ${time}` : day;
}

function SidePanel({ title, subtitle, headerExtra, onClose, children, footer, wide = false }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <button type="button" className="h-full flex-1 cursor-default" aria-label="Cerrar panel" onClick={onClose} />
      <aside className={`flex h-full w-full flex-col border-l border-slate-200 bg-white ${wide ? 'max-w-[min(100%,96rem)]' : 'max-w-4xl'}`}>
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <h3 className="text-base font-semibold text-slate-800">{title}</h3>
              {headerExtra}
            </div>
            {subtitle ? <p className="mt-0.5 text-sm text-slate-600">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm">Cerrar</button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-3">{children}</div>
        {footer ? <footer className="border-t border-slate-200 px-5 py-3">{footer}</footer> : null}
      </aside>
    </div>
  );
}

function ReceiptTable({ lines, totals, hideMoney = false }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-100 text-left text-slate-700">
          <tr>
            <th className="px-3 py-2 font-semibold">Calibre</th>
            <th className="px-3 py-2 text-right font-semibold">Cajas</th>
            <th className="px-3 py-2 text-right font-semibold">Peso total</th>
            <th className="px-3 py-2 text-right font-semibold">Peso de cajas</th>
            <th className="px-3 py-2 text-right font-semibold">Kilos</th>
            {hideMoney ? null : <th className="px-3 py-2 text-right font-semibold">Precio/kg</th>}
            {hideMoney ? null : <th className="px-3 py-2 text-right font-semibold">Subtotal</th>}
            {hideMoney ? null : <th className="px-3 py-2 text-right font-semibold">IVA 1%</th>}
            {hideMoney ? null : <th className="px-3 py-2 text-right font-semibold">Total</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.key} className="border-t border-slate-100">
              <td className="px-3 py-2 font-medium">{line.name}</td>
              <td className="px-3 py-2 text-right">{line.boxes ?? '—'}</td>
              <td className="px-3 py-2 text-right">{formatKg(line.gross)}</td>
              <td className="px-3 py-2 text-right">{formatKg(line.tare)}</td>
              <td className="px-3 py-2 text-right">{formatKg(line.kilos)}</td>
              {hideMoney ? null : <td className="px-3 py-2 text-right">{formatMoney(line.price)}</td>}
              {hideMoney ? null : <td className="px-3 py-2 text-right">{formatMoney(line.subtotal)}</td>}
              {hideMoney ? null : <td className="px-3 py-2 text-right">{formatMoney(line.iva)}</td>}
              {hideMoney ? null : <td className="px-3 py-2 text-right">{formatMoney(line.total)}</td>}
            </tr>
          ))}
          <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
            <td className="px-3 py-2">Totales</td>
            <td className="px-3 py-2 text-right">{totals.boxes ?? ''}</td>
            <td className="px-3 py-2 text-right">{formatKg(totals.gross)}</td>
            <td className="px-3 py-2 text-right">{formatKg(totals.tare)}</td>
            <td className="px-3 py-2 text-right">{formatKg(totals.kilos)}</td>
            {hideMoney ? null : <td className="px-3 py-2" />}
            {hideMoney ? null : <td className="px-3 py-2 text-right">{formatMoney(totals.subtotal)}</td>}
            {hideMoney ? null : <td className="px-3 py-2 text-right">{formatMoney(totals.iva)}</td>}
            {hideMoney ? null : <td className="px-3 py-2 text-right">{formatMoney(totals.total)}</td>}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function ReceptionCompare({ gross, expected, waste, payment, gap, inventory }) {
  const attention = gap != null && (gap < 0 || (gap > 0 && inventory < payment));
  return (
    <div className="space-y-1">
      <p className="text-sm font-semibold text-slate-800">Comparativa con recepción</p>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-[11px] font-medium text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">Bruto de recepción</th>
              <th className="px-3 py-2 font-medium">Recepción sin cajas</th>
              <th className="px-3 py-2 font-medium">Merma de recepción</th>
              <th className="px-3 py-2 font-medium">Neto de recibo</th>
              <th className="px-3 py-2 font-medium">Diferencia</th>
              <th className="px-3 py-2 font-medium">Merma real</th>
              <th className="px-3 py-2 font-medium">Peso real para inventario</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-slate-200 font-semibold text-slate-800">
              <td className="px-3 py-2">{formatKg(gross)} kg</td>
              <td className="px-3 py-2">{formatKg(expected)} kg</td>
              <td className="px-3 py-2">{formatKg(waste)} kg</td>
              <td className="px-3 py-2">{formatKg(payment)} kg</td>
              <td className={`px-3 py-2 ${gap == null ? '' : attention ? 'text-amber-800' : 'text-lime-800'}`}>
                {gap == null ? '—' : `${formatKg(Math.abs(gap))} kg`}
                {gap == null ? null : (
                  <span className="mt-0.5 block text-[11px] font-normal text-slate-500">
                    {gap > 0 ? 'merma' : gap < 0 ? 'ajuste hacia arriba' : 'coincide'}
                  </span>
                )}
              </td>
              <td className="px-3 py-2">{gap == null ? '—' : `${formatKg(Math.max(gap, 0))} kg`}</td>
              <td className="px-3 py-2">{gap == null ? '—' : `${formatKg(inventory)} kg`}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatPercent(value) {
  const number = Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(number) || number <= 0) return '';
  return `${number.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}%`;
}

function AffiliationPreview({ percent, onPercent, balance, total, disabled }) {
  const parsed = Number(String(percent ?? '').replace(',', '.'));
  const valid = Number.isFinite(parsed) && parsed > 0 && parsed <= 100 && total != null;
  const withholding = valid ? Math.min(Math.round((total * Math.round(parsed * 100)) / 10000), balance) : 0;
  const payable = total == null ? null : total - withholding;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 pt-2 text-sm text-slate-700">
      <label className="flex items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Afiliación</span>
        <input
          value={percent}
          disabled={disabled}
          inputMode="decimal"
          aria-label="Rebajo de afiliación en porcentaje"
          title="Si el porcentaje queda en 0, este recibo no rebaja afiliación."
          onChange={(event) => onPercent(event.target.value)}
          className={`${INPUT_CLASS} w-16 text-right`}
        />
        <span>%</span>
      </label>
      <span>Saldo <span className="font-semibold text-slate-900">{formatMoney(balance)}</span></span>
      <span>Rebajo <span className="font-semibold text-slate-900">{withholding > 0 ? formatMoney(withholding) : '—'}</span></span>
      <span>A pagar <span className="font-semibold text-slate-900">{payable == null ? '—' : formatMoney(payable)}</span></span>
    </div>
  );
}

export default function FruitSelectionPage({ user }) {
  const plant = isPlantRole(user);
  const approvesSelection = isTenantAdmin(user);
  const canPrint = !isBoardMember(user);
  const readOnly = !approvesSelection && !plant;
  const [pending, setPending] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [showDescription, setShowDescription] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [panelError, setPanelError] = useState('');
  const [lot, setLot] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [editingReceiptId, setEditingReceiptId] = useState('');
  const [packs, setPacks] = useState({});
  const [prices, setPrices] = useState({});
  const [samePrices, setSamePrices] = useState(true);
  const [affiliationPercent, setAffiliationPercent] = useState('');
  const [places, setPlaces] = useState({});
  const [placeNames, setPlaceNames] = useState({});
  const [adjustmentCaliberId, setAdjustmentCaliberId] = useState('');
  const [preselectionSaved, setPreselectionSaved] = useState(false);
  const [rooms, setRooms] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [responsibleWorkerId, setResponsibleWorkerId] = useState('');
  const [menuRowId, setMenuRowId] = useState(null);
  const menuRef = useRef(null);
  const classifyScrollRef = useRef(null);
  const totalsScrollRef = useRef(null);
  const [classifyCols, setClassifyCols] = useState([]);
  const [classifyInset, setClassifyInset] = useState(0);

  useEffect(() => {
    if (!menuRowId) return undefined;
    function onPointerDown(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuRowId(null);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuRowId]);

  async function refresh() {
    setLoading(true);
    setError('');
    try {
      const data = await listFruitSelection();
      setPending(Array.isArray(data?.pending) ? data.pending : []);
      setReceipts(Array.isArray(data?.receipts) ? data.receipts : []);
    } catch (e) {
      setError(e?.message || 'No se pudo cargar la selección de fruta.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
    listColdRooms({ active: 'true' })
      .then((rows) => setRooms(Array.isArray(rows) ? rows : []))
      .catch(() => setRooms([]));
    listAllWorkers({ active: 'true' })
      .then((rows) => setWorkers(Array.isArray(rows) ? rows : []))
      .catch(() => setWorkers([]));
  }, []);

  const fruitOptions = useMemo(() => {
    const names = new Set();
    pending.forEach((row) => { if (row.fruit_name) names.add(row.fruit_name); });
    receipts.forEach((row) => { if (row.fruit_name) names.add(row.fruit_name); });
    return [...names].sort((left, right) => left.localeCompare(right, 'es'));
  }, [pending, receipts]);
  const filtersActive = Object.values(filters).some(Boolean);
  const visiblePending = useMemo(
    () => pending.filter((row) => selectionRowMatches(row, filters, 'pending')),
    [pending, filters]
  );
  const visibleReceipts = useMemo(
    () => receipts.filter((row) => selectionRowMatches(row, filters, 'receipt')),
    [receipts, filters]
  );

  function setFilter(field, value) {
    setMenuRowId(null);
    setFilters((current) => ({ ...current, [field]: value }));
  }

  function applyLot(detail) {
    setLot(detail);
    setReceipt(null);
    const next = {};
    const nextPrices = {};
    let custom = false;
    (detail?.calibers || []).forEach((caliber) => {
      next[caliber.id] = {
        boxes: caliber.box_count ? String(caliber.box_count) : '',
        gross: caliber.gross_kg ? String(caliber.gross_kg) : '',
      };
      if (caliber.custom_price != null && caliber.custom_price !== '') {
        custom = true;
        nextPrices[caliber.id] = String(caliber.custom_price);
      } else {
        nextPrices[caliber.id] = '';
      }
    });
    setPacks(next);
    setPrices(nextPrices);
    setSamePrices(detail?.not_associate === true ? !custom : true);
    const balance = Number(detail?.affiliation?.balance || 0);
    setAffiliationPercent(detail?.not_associate || !(balance > 0) ? '' : '5');
    const nextPlaces = {};
    const names = {};
    (detail?.calibers || []).forEach((caliber) => {
      const stored = caliber.place;
      if (stored?.location_kind === 'chamber' && stored.cold_room_id) {
        nextPlaces[caliber.id] = stored.cold_room_id;
        if (stored.cold_room_name) names[stored.cold_room_id] = stored.cold_room_name;
      } else if (stored?.location_kind === 'boxes') {
        nextPlaces[caliber.id] = 'boxes';
      } else if (rooms[0]?.id) {
        nextPlaces[caliber.id] = rooms[0].id;
      }
    });
    setPlaces(nextPlaces);
    setPlaceNames(names);
    setAdjustmentCaliberId(detail?.adjustment_caliber_id || '');
    setResponsibleWorkerId(detail?.selection_responsible_worker_id || '');
    setPreselectionSaved(false);
    setPanelError('');
  }

  async function openLot(row) {
    setSaving(true);
    setError('');
    try {
      const detail = await getFruitSelectionLot(row.id);
      if (detail?.receipt_id) {
        const saved = await getFruitSelectionReceipt(detail.receipt_id);
        setLot(null);
        setReceipt(saved);
      } else {
        applyLot(detail);
      }
    } catch (e) {
      setError(e?.message || 'No se pudo abrir el lote.');
    } finally {
      setSaving(false);
    }
  }

  async function openReceipt(row) {
    setSaving(true);
    setError('');
    try {
      const saved = await getFruitSelectionReceipt(row.id);
      setLot(null);
      setReceipt(saved);
      setPanelError('');
    } catch (e) {
      setError(e?.message || 'No se pudo abrir el recibo.');
    } finally {
      setSaving(false);
    }
  }

  function closePanel() {
    setLot(null);
    setReceipt(null);
    setEditingReceiptId('');
    setPreselectionSaved(false);
    setPanelError('');
  }

  function centsToAmount(value) {
    return (value / 100).toFixed(2);
  }

  async function editReceipt(row) {
    setSaving(true);
    setError('');
    try {
      const saved = await getFruitSelectionReceipt(row.id);
      const detail = await getFruitSelectionLot(saved.lot_id);
      const withholding = toCents(saved.affiliation_withholding) || 0;
      const balance = (toCents(detail.affiliation?.balance) || 0) + withholding;
      if (detail.affiliation) detail.affiliation = { ...detail.affiliation, balance: centsToAmount(balance) };
      applyLot(detail);
      setResponsibleWorkerId(saved.responsible_worker_id || detail.selection_responsible_worker_id || '');
      const nextPacks = {};
      const nextPrices = {};
      (saved.lines || []).forEach((line) => {
        nextPacks[line.caliber_id] = { boxes: String(line.box_count ?? ''), gross: String(line.gross_kg ?? '') };
        nextPrices[line.caliber_id] = String(line.price_per_kg ?? '');
      });
      setPacks(nextPacks);
      if (detail.not_associate) {
        setPrices(nextPrices);
        setSamePrices(false);
      }
      setAffiliationPercent(saved.affiliation_percent ? String(saved.affiliation_percent) : '');
      setEditingReceiptId(saved.id);
      setReceipt(null);
      setPanelError('');
    } catch (e) {
      setError(e?.message || 'No se pudo abrir la selección.');
    } finally {
      setSaving(false);
    }
  }

  async function handleVoidReceipt(row) {
    const adjustmentNote = (toCents(row.adjustment_kg) || 0) > 0
      ? ' También se retiran los kilos del ajuste de roña.'
      : '';
    if (!window.confirm(`Se anula el recibo ${row.receipt_number}. El rebajo de afiliación se reversa y la fruta vuelve a quedar sin clasificar.${adjustmentNote}`)) return;
    setSaving(true);
    setError('');
    try {
      await voidFruitSelection(row.id);
      closePanel();
      await refresh();
    } catch (e) {
      setError(e?.message || 'No se pudo anular la selección.');
    } finally {
      setSaving(false);
    }
  }

  async function handleResetDraft(row) {
    if (!window.confirm(`Se anula el avance de ${row.lot_number} y la fruta vuelve a quedar sin clasificar.`)) return;
    setSaving(true);
    setError('');
    try {
      await resetFruitSelectionDraft(row.id);
      closePanel();
      await refresh();
    } catch (e) {
      setError(e?.message || 'No se pudo anular la selección.');
    } finally {
      setSaving(false);
    }
  }

  const receivedCents = toCents(lot?.reception_kg || lot?.received_kg) || 0;
  const draft = useMemo(() => {
    const rows = (lot?.calibers || []).map((caliber) => {
      const pack = packs[caliber.id] || { boxes: '', gross: '' };
      const boxesText = String(pack.boxes ?? '').trim();
      const grossText = String(pack.gross ?? '').trim();
      const empty = !boxesText && !grossText;
      const boxes = /^\d+$/.test(boxesText) ? Number(boxesText) : null;
      const gross = grossText ? toCents(grossText) : null;
      const tare = boxes > 0 ? boxes * 150 : null;
      const fruit = tare != null && gross != null ? gross - tare : null;
      const invalid = !empty && (!boxes || boxes < 1 || gross == null || gross <= 0 || fruit == null || fruit <= 0);
      const catalogPrice = priceCents(caliber.price_per_kg);
      const typedPrice = priceCents(prices[caliber.id] ?? '');
      const price = lot?.not_associate && !samePrices ? typedPrice : catalogPrice;
      return {
        key: caliber.id,
        id: caliber.id,
        name: caliber.name,
        price,
        empty,
        invalid,
        boxes: boxes > 0 ? boxes : null,
        gross,
        tare,
        fruit: invalid ? null : fruit,
        waste: null,
        kilos: null,
        subtotal: null,
        iva: null,
        total: null,
      };
    });
    const active = rows.filter((row) => !row.empty && !row.invalid && row.fruit > 0);
    const blocked = rows.some((row) => row.invalid);
    const waste = receptionWasteCents(lot);
    const expectedFruit = receivedCents + waste;
    const fruitSum = blocked || active.length === 0 ? null : active.reduce((total, row) => total + row.fruit, 0);
    const surplus = fruitSum != null && expectedFruit > 0 ? fruitSum - expectedFruit : 0;
    const overLimit = surplus > 300;
    const adjustable = surplus > 0 && surplus <= 300;
    const chosen = rows.find((row) => row.id === adjustmentCaliberId && isRonaName(row.name));
    if (!blocked && !overLimit && active.length && expectedFruit > 0) {
      if (adjustable) {
        const shares = chosen ? splitByWeight(surplus, active.map((row) => row.fruit)) : null;
        active.forEach((row, index) => {
          let kilos = row.fruit;
          if (shares) kilos -= shares[index];
          if (chosen && row.id === chosen.id) kilos += surplus;
          row.kilos = kilos;
          row.waste = null;
          const money = kilos > 0 ? lineMoney(kilos, row.price) : { subtotal: 0, iva: 0, total: 0 };
          row.subtotal = money && (kilos === 0 || row.price != null) ? money.subtotal : null;
          row.iva = money && (kilos === 0 || row.price != null) ? money.iva : null;
          row.total = money && (kilos === 0 || row.price != null) ? money.total : null;
        });
      } else {
        const recognized = fruitSum >= receivedCents
          ? receivedCents
          : Math.floor((fruitSum * receivedCents) / expectedFruit);
        const shares = splitByWeight(recognized, active.map((row) => row.fruit));
        active.forEach((row, index) => {
          const kilos = shares[index];
          const money = lineMoney(kilos, row.price);
          row.kilos = kilos;
          row.waste = row.fruit - kilos;
          row.subtotal = money?.subtotal ?? null;
          row.iva = money?.iva ?? null;
          row.total = money?.total ?? null;
        });
      }
    }
    const roñaWeighed = Boolean(chosen && active.some((row) => row.id === chosen.id && row.kilos != null));
    const adjustmentMoney = adjustable && chosen?.price != null && !roñaWeighed
      ? lineMoney(surplus, chosen.price)
      : null;
    const sum = blocked || overLimit
      ? null
      : active.reduce((total, row) => total + (row.kilos || 0), 0) + (adjustmentMoney ? surplus : 0);
    const lineSubtotal = !blocked && !overLimit && active.every((row) => row.subtotal != null)
      ? active.reduce((total, row) => total + row.subtotal, 0)
      : null;
    const lineIva = !blocked && !overLimit && active.every((row) => row.iva != null)
      ? active.reduce((total, row) => total + row.iva, 0)
      : null;
    const subtotal = lineSubtotal == null ? null : lineSubtotal + (adjustmentMoney?.subtotal || 0);
    const iva = lineIva == null ? null : lineIva + (adjustmentMoney?.iva || 0);
    return {
      rows,
      sum,
      subtotal,
      iva,
      total: subtotal != null && iva != null ? subtotal + iva : null,
      missingPrice: active.filter((row) => row.kilos > 0 && row.price == null).map((row) => row.name),
      fruitSum,
      inventoryFruit: fruitSum == null
        ? null
        : fruitSum - active.filter((row) => isDiscardName(row.name)).reduce((total, row) => total + row.fruit, 0),
      over: overLimit,
      overLimit,
      adjustable,
      surplus: adjustable ? surplus : 0,
      adjustmentReady: Boolean(adjustmentMoney) || (roñaWeighed && chosen?.price != null),
      receptionWaste: waste,
      expectedFruit,
      realShrink: fruitSum != null && fruitSum >= receivedCents && fruitSum < expectedFruit
        ? expectedFruit - fruitSum
        : 0,
    };
  }, [lot, packs, prices, samePrices, receivedCents, adjustmentCaliberId]);

  useEffect(() => {
    const scroller = classifyScrollRef.current;
    if (!scroller) {
      setClassifyCols([]);
      return undefined;
    }
    const measure = () => {
      const cells = [...scroller.querySelectorAll('thead th')];
      const table = scroller.querySelector('table');
      if (!cells.length || !table) return;
      const next = cells.map((cell) => cell.getBoundingClientRect().width);
      const inset = table.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
      setClassifyCols((current) => (
        current.length === next.length && current.every((width, index) => Math.abs(width - next[index]) < 0.5)
          ? current
          : next
      ));
      setClassifyInset((current) => (Math.abs(current - inset) < 0.5 ? current : inset));
      if (totalsScrollRef.current) totalsScrollRef.current.scrollLeft = scroller.scrollLeft;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    const table = scroller.querySelector('table');
    if (table) observer.observe(table);
    return () => observer.disconnect();
  }, [lot, draft.rows.length, samePrices, rooms.length]);

  const allBoxes = (lot?.boxes || []).length > 0;
  const physicalGap = allBoxes && draft.fruitSum != null ? draft.expectedFruit - draft.fruitSum : null;
  const receptionGrossCents = toCents(lot?.gross_kg) || (draft.expectedFruit + (Number(lot?.box_count) || 0) * 150);
  const canClose = !readOnly
    && !draft.adjustable
    && !draft.overLimit
    && draft.sum != null
    && draft.sum === receivedCents
    && draft.fruitSum >= receivedCents
    && draft.fruitSum <= draft.expectedFruit
    && receivedCents > 0
    && allBoxes
    && draft.missingPrice.length === 0
    && draft.rows.some((row) => row.kilos > 0);
  const canApprove = !readOnly
    && draft.adjustable
    && draft.adjustmentReady
    && draft.sum != null
    && draft.sum === draft.fruitSum
    && receivedCents > 0
    && allBoxes
    && draft.missingPrice.length === 0;
  const weighedWithinReceipt = !draft.overLimit
    && draft.sum != null
    && draft.sum > 0
    && draft.sum <= receivedCents;
  const canAdvance = !readOnly
    && !canClose
    && !draft.adjustable
    && draft.fruitSum != null
    && allBoxes
    && (weighedWithinReceipt || draft.overLimit);
  const canSavePreselection = plant
    && !draft.adjustable
    && draft.fruitSum != null
    && allBoxes
    && receivedCents > 0
    && (weighedWithinReceipt || draft.overLimit);

  async function handleSave(close) {
    if (!lot) return;
    if (!responsibleWorkerId) {
      setPanelError('Seleccione el responsable.');
      return;
    }
    setSaving(true);
    setPanelError('');
    try {
      const payload = {
        lotId: lot.id,
        responsibleWorkerId,
        close,
        boxNumbers: (lot.boxes || []).map((box) => box.box_number),
        samePrices: lot.not_associate === true && samePrices,
        lines: (lot.calibers || []).map((caliber) => {
          const chosen = places[caliber.id] || rooms[0]?.id || 'boxes';
          return {
            caliberId: caliber.id,
            boxCount: String(packs[caliber.id]?.boxes ?? '').trim(),
            grossKg: String(packs[caliber.id]?.gross ?? '').trim(),
            pricePerKg: lot.not_associate === true && !samePrices
              ? String(prices[caliber.id] ?? '').trim()
              : '',
            locationKind: chosen === 'boxes' ? 'boxes' : 'chamber',
            coldRoomId: chosen === 'boxes' ? null : chosen,
          };
        }),
        affiliationPercent: close ? affiliationPercent : '',
        approveAdjustment: close && draft.adjustable,
        adjustmentCaliberId: close && draft.adjustable ? adjustmentCaliberId : '',
      };
      const saved = editingReceiptId
        ? await updateFruitSelection(editingReceiptId, payload)
        : await saveFruitSelection(payload);
      await refresh();
      if (saved?.receipt) {
        setLot(null);
        setEditingReceiptId('');
        setReceipt(saved.receipt);
      } else if (saved?.lot) {
        applyLot(saved.lot);
        if (plant && !close) setPreselectionSaved(true);
      }
    } catch (e) {
      setPanelError(e?.message || 'No se pudo guardar la selección.');
    } finally {
      setSaving(false);
    }
  }

  async function handleBalancePdf(associateId) {
    if (!canPrint) return;
    setPanelError('');
    setError('');
    try {
      await downloadAffiliationBalancePdf(associateId, 'saldos-afiliacion.pdf');
    } catch (e) {
      const message = e?.message || 'No se pudo generar el PDF de saldos de afiliación.';
      if (receipt) setPanelError(message);
      else setError(message);
    }
  }

  async function handlePdf(row) {
    if (!canPrint) return;
    setPanelError('');
    setError('');
    try {
      await downloadFruitSelectionPdf(row.id, `recibo-${row.receipt_number}.pdf`);
    } catch (e) {
      const message = e?.message || 'No se pudo generar el PDF.';
      if (receipt) setPanelError(message);
      else setError(message);
    }
  }

  const receiptView = useMemo(() => {
    if (!receipt) return null;
    const lines = (receipt.associate_lines || receipt.lines || []).map((line) => ({
      key: line.caliber_name,
      name: line.caliber_name,
      boxes: line.box_count,
      gross: line.gross_kg == null || line.gross_kg === '' ? null : toCents(line.gross_kg),
      tare: line.tare_kg == null || line.tare_kg === '' ? null : toCents(line.tare_kg),
      waste: line.waste_kg == null || line.waste_kg === '' ? null : toCents(line.waste_kg),
      kilos: toCents(line.kilos) || 0,
      price: priceCents(line.price_per_kg),
      subtotal: toCents(line.subtotal) || 0,
      iva: toCents(line.iva) || 0,
      total: toCents(line.line_total) || 0,
    }));
    return {
      lines,
      totals: {
        boxes: lines.reduce((sum, line) => sum + (Number(line.boxes) || 0), 0),
        gross: lines.reduce((sum, line) => sum + (line.gross || 0), 0),
        tare: lines.reduce((sum, line) => sum + (line.tare || 0), 0),
        waste: lines.reduce((sum, line) => sum + (line.waste || 0), 0),
        kilos: toCents(receipt.total_kilos) || 0,
        subtotal: toCents(receipt.subtotal) || 0,
        iva: toCents(receipt.iva) || 0,
        total: toCents(receipt.total) || 0,
        withholding: toCents(receipt.affiliation_withholding) || 0,
        balanceAfter: toCents(receipt.affiliation_balance_after),
        payable: toCents(receipt.amount_payable),
      },
      weightSummary: (() => {
        const fruit = lines.reduce((sum, line) => (
          line.gross == null || line.tare == null ? sum : sum + line.gross - line.tare
        ), 0);
        const discard = lines.reduce((sum, line) => (
          !isDiscardName(line.name) || line.gross == null || line.tare == null
            ? sum
            : sum + line.gross - line.tare
        ), 0);
        const receptionWaste = toCents(receipt.lot_waste_kg) || 0;
        const payment = toCents(receipt.received_kg) || 0;
        const expected = payment + receptionWaste;
        const gross = toCents(receipt.gross_kg) || (expected + (Number(receipt.box_count) || 0) * 150);
        if (!(fruit > 0) || !(expected > 0)) return null;
        return {
          payment,
          expected,
          gross,
          gap: expected - fruit,
          receptionWaste,
          inventory: fruit - discard,
        };
      })(),
    };
  }, [receipt]);

  function exportExcel() {
    if (!visiblePending.length && !visibleReceipts.length) {
      throw new Error('No hay selecciones con los filtros actuales.');
    }
    return exportTableToExcel({
      filename: 'seleccion',
      sheets: [
        {
          name: 'Pendientes',
          columns: [
            { header: 'Código', value: (row) => row.lot_number || '' },
            { header: 'Fecha', value: (row) => row.received_date || '' },
            { header: 'Fruta', value: (row) => row.fruit_name || '' },
            { header: 'Asociado', value: (row) => row.associate_name || '' },
            { header: 'Número de asociado', value: (row) => row.associate_number || '' },
            { header: 'Responsable', value: (row) => row.selection_responsible_name || '' },
            { header: 'Kilos', value: (row) => row.received_kg || '' },
            { header: 'Estado', value: (row) => STATUS_LABEL[row.status] || '' },
          ],
          rows: visiblePending,
        },
        {
          name: 'Recibos',
          columns: [
            { header: 'Recibo', value: (row) => row.receipt_number || '' },
            { header: 'Fecha', value: (row) => row.receipt_date || '' },
            { header: 'Hora', value: (row) => row.receipt_time || '' },
            { header: 'Lote', value: (row) => row.lot_number || '' },
            { header: 'Asociado', value: (row) => row.associate_name || '' },
            { header: 'Número de asociado', value: (row) => row.associate_number || '' },
            { header: 'Responsable', value: (row) => row.responsible_name || '' },
            { header: 'Kilos', value: (row) => row.total_kilos || '' },
            { header: 'Total', value: (row) => row.total || '' },
            { header: 'Estado', value: (row) => (row.voided ? 'Anulado' : 'Emitido') },
          ],
          rows: visibleReceipts,
        },
      ],
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
        <h3 className="text-base font-semibold text-lime-800">Selección de fruta</h3>
        {plant ? (
          <p className="text-sm text-slate-600">Registre el peso y las cajas de cada calibre. Esa preselección queda pendiente hasta que el administrador la apruebe y emita el recibo.</p>
        ) : (
          <div>
            <button
              type="button"
              onClick={() => setShowDescription((open) => !open)}
              className="bg-transparent p-0 text-xs font-normal text-slate-600 hover:underline"
            >
              {showDescription ? 'Ocultar descripción' : 'Ver descripción'}
            </button>
            {showDescription ? <p className="mt-1 text-sm text-slate-600">{SELECTION_RULES}</p> : null}
          </div>
        )}
        </div>
        {approvesSelection ? <ExportExcelButton onExport={exportExcel} disabled={loading} /> : null}
      </header>

      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      <div className="space-y-2">
        {filtersActive ? (
          <div className="flex justify-end">
            <button type="button" onClick={() => setFilters(EMPTY_FILTERS)} className="text-sm font-medium text-lime-800">
              Limpiar filtros
            </button>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Fecha</span>
            <input type="date" value={filters.date} onChange={(event) => setFilter('date', event.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Código</span>
            <input value={filters.code} onChange={(event) => setFilter('code', event.target.value)} placeholder="Lote o recibo" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Fruta</span>
            <select value={filters.fruit} onChange={(event) => setFilter('fruit', event.target.value)} className={INPUT_CLASS}>
              <option value="">Todas</option>
              {fruitOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Asociado</span>
            <input value={filters.associate} onChange={(event) => setFilter('associate', event.target.value)} placeholder="Nombre o número" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Responsable</span>
            <input value={filters.responsible} onChange={(event) => setFilter('responsible', event.target.value)} placeholder="Escriba el responsable" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Estado</span>
            <select value={filters.status} onChange={(event) => setFilter('status', event.target.value)} className={INPUT_CLASS}>
              <option value="">Todos</option>
              {STATUS_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
      </div>

      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-800">Lotes sin clasificar</h4>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-left text-slate-700">
              <tr>
                <th className="px-3 py-2 font-semibold">Código</th>
                <th className="px-3 py-2 font-semibold">Fecha</th>
                <th className="px-3 py-2 font-semibold">Fruta</th>
                <th className="px-3 py-2 font-semibold">Asociado</th>
                <th className="px-3 py-2 font-semibold">Responsable</th>
                <th className="px-3 py-2 text-right font-semibold">Kilos</th>
                <th className="px-3 py-2 font-semibold">Estado</th>
                <th className="sticky right-0 bg-slate-100 px-3 py-2 text-right font-semibold shadow-[-8px_0_8px_-8px_rgba(15,23,42,0.18)]">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="px-3 py-4 text-center text-slate-500">Cargando...</td></tr>
              ) : visiblePending.length === 0 ? (
                <tr><td colSpan={8} className="px-3 py-4 text-center text-slate-500">{filtersActive ? 'Ningún lote coincide con los filtros.' : 'No hay lotes pendientes de clasificar.'}</td></tr>
              ) : visiblePending.map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium">{row.lot_number}</td>
                  <td className="px-3 py-2">{formatDate(row.received_date)}</td>
                  <td className="px-3 py-2">{row.fruit_name}</td>
                  <td className="px-3 py-2">{row.associate_name}</td>
                  <td className="px-3 py-2">{row.selection_responsible_name || '—'}</td>
                  <td className="px-3 py-2 text-right">{formatKg(toCents(row.received_kg) || 0)}</td>
                  <td className="px-3 py-2">{STATUS_LABEL[row.status] || 'Sin clasificar'}</td>
                  <td className="sticky right-0 bg-white px-3 py-2 text-right shadow-[-8px_0_8px_-8px_rgba(15,23,42,0.18)]">
                    <div className="flex items-center justify-end gap-2">
                      {!readOnly && row.status === 'en_seleccion' ? (
                        <button
                          type="button"
                          className="text-sm text-rose-800 hover:underline disabled:opacity-60"
                          disabled={saving}
                          onClick={() => handleResetDraft(row)}
                        >
                          Anular
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={OUTLINE_BUTTON_CLASS}
                        disabled={saving}
                        onClick={() => openLot(row)}
                      >
                        {plant ? 'Preseleccionar' : (readOnly ? 'Ver' : 'Clasificar')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-800">Recibos guardados</h4>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-left text-slate-700">
              <tr>
                <th className="px-3 py-2 font-semibold">Recibo</th>
                <th className="px-3 py-2 font-semibold">Fecha y hora</th>
                <th className="px-3 py-2 font-semibold">Lote</th>
                <th className="px-3 py-2 font-semibold">Asociado</th>
                <th className="px-3 py-2 font-semibold">Responsable</th>
                <th className="px-3 py-2 text-right font-semibold">Kilos</th>
                {plant ? null : <th className="px-3 py-2 text-right font-semibold">Total</th>}
                <th className="px-3 py-2 text-right font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={plant ? 7 : 8} className="px-3 py-4 text-center text-slate-500">Cargando...</td></tr>
              ) : visibleReceipts.length === 0 ? (
                <tr><td colSpan={plant ? 7 : 8} className="px-3 py-4 text-center text-slate-500">{filtersActive ? 'Ningún recibo coincide con los filtros.' : 'Todavía no hay recibos de selección.'}</td></tr>
              ) : visibleReceipts.map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium">
                    {row.receipt_number}
                    {row.voided ? <div className="text-xs font-medium text-rose-700">Anulado</div> : null}
                  </td>
                  <td className="px-3 py-2">
                    <div>{formatWhen(row.receipt_date, row.receipt_time)}</div>
                    {row.edited_date ? (
                      <div className="text-xs text-slate-500">Editada {formatWhen(row.edited_date, row.edited_time)}</div>
                    ) : null}
                    {row.voided ? (
                      <div className="text-xs font-medium text-rose-700">Anulada {formatWhen(row.voided_date, row.voided_time)}</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{row.lot_number}</td>
                  <td className="px-3 py-2">{row.associate_name}</td>
                  <td className="px-3 py-2">{row.responsible_name || '—'}</td>
                  <td className="px-3 py-2 text-right">{formatKg(toCents(row.total_kilos) || 0)}</td>
                  {plant ? null : <td className="px-3 py-2 text-right">{formatMoney(toCents(row.total) || 0)}</td>}
                  <td className="px-3 py-2 text-right">
                    <div className="relative inline-block" ref={menuRowId === `receipt:${row.id}` ? menuRef : null}>
                      <button
                        type="button"
                        aria-label={`Acciones del recibo ${row.receipt_number}`}
                        aria-expanded={menuRowId === `receipt:${row.id}`}
                        onClick={() => setMenuRowId(menuRowId === `receipt:${row.id}` ? null : `receipt:${row.id}`)}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        ⋯
                      </button>
                      {menuRowId === `receipt:${row.id}` ? (
                        <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-slate-200 bg-white py-1 text-left text-sm">
                          <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" disabled={saving} onClick={() => { setMenuRowId(null); openReceipt(row); }}>Ver</button>
                          {canPrint && !plant ? (
                          <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setMenuRowId(null); handlePdf(row); }}>Descargar PDF</button>
                          ) : null}
                          {canPrint && !plant && Number(row.affiliation_withholding) > 0 && row.associate_id ? (
                            <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setMenuRowId(null); handleBalancePdf(row.associate_id); }}>Saldos de afiliación</button>
                          ) : null}
                          {approvesSelection && row.can_change ? (
                            <>
                              <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" disabled={saving} onClick={() => { setMenuRowId(null); editReceipt(row); }}>Editar</button>
                              <button type="button" className="block w-full px-3 py-2 text-left text-rose-800 hover:bg-rose-50" disabled={saving} onClick={() => { setMenuRowId(null); handleVoidReceipt(row); }}>Anular</button>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {lot ? (
        <SidePanel
          wide
          title={editingReceiptId ? `Editar selección ${lot.lot_number}` : (plant ? `Preselección ${lot.lot_number}` : `Clasificar ${lot.lot_number}`)}
          subtitle={`${lot.fruit_name} · ${lot.associate_name} · ${formatDate(lot.received_date)}`}
          headerExtra={(
            <label className="flex items-center gap-2 text-sm font-normal text-slate-700">
              <span className="whitespace-nowrap text-xs font-medium text-slate-600">Responsable *</span>
              <select
                value={responsibleWorkerId}
                disabled={readOnly || saving}
                title="Solo trabajadores con el puesto Selección de Fruta."
                onChange={(event) => setResponsibleWorkerId(event.target.value)}
                className={`${INPUT_CLASS} w-52`}
              >
                <option value="">Seleccione</option>
                {workers.filter((worker) => hasJobPosition(worker, 'Selección de Fruta')).map((worker) => (
                  <option key={worker.id} value={worker.id}>{workerName(worker)}</option>
                ))}
                {responsibleWorkerId && !workers.some((worker) => worker.id === responsibleWorkerId && hasJobPosition(worker, 'Selección de Fruta')) ? (
                  <option value={responsibleWorkerId}>{lot.selection_responsible_name || 'Responsable guardado'}</option>
                ) : null}
              </select>
            </label>
          )}
          onClose={closePanel}
          footer={(
            <div className="space-y-3">
              {classifyCols.length === (plant ? 8 : 10) ? (
                <div
                  ref={totalsScrollRef}
                  className="overflow-x-auto text-sm text-slate-800 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  <div className="flex" style={{ width: classifyCols.reduce((sum, width) => sum + width, 0), marginLeft: classifyInset }}>
                    <div className="flex shrink-0 items-end px-3 py-1 font-semibold" style={{ width: classifyCols.slice(0, 4).reduce((sum, width) => sum + width, 0) }}>
                      Totales de selección
                    </div>
                    {[
                      ['Peso de cajas', `${formatKg(draft.rows.reduce((sum, row) => sum + (row.tare || 0), 0))} kg`],
                      ['Peso bruto', draft.rows.some((row) => row.gross != null) ? `${formatKg(draft.rows.reduce((sum, row) => sum + (row.gross || 0), 0))} kg` : '—'],
                      ['Peso sin cajas', draft.fruitSum == null ? '—' : `${formatKg(draft.fruitSum)} kg`],
                      ['Neto selección', draft.sum == null ? '—' : `${formatKg(draft.sum)} kg`],
                    ].map(([label, value], index) => (
                      <div key={label} className="shrink-0 px-3 py-1 text-right" style={{ width: classifyCols[index + 4] }}>
                        <span className="block text-[11px] font-normal text-slate-500">{label}</span>
                        <span className="font-semibold">{value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              <ReceptionCompare
                gross={receptionGrossCents}
                expected={draft.expectedFruit}
                waste={draft.receptionWaste}
                payment={receivedCents}
                gap={physicalGap}
                inventory={draft.inventoryFruit}
              />
              {draft.inventoryFruit != null && draft.fruitSum != null && draft.fruitSum > draft.inventoryFruit ? (
                <p className="text-sm text-slate-700">
                  {plant
                    ? `El desecho, ${formatKg(draft.fruitSum - draft.inventoryFruit)} kg, no entra al inventario.`
                    : `El desecho, ${formatKg(draft.fruitSum - draft.inventoryFruit)} kg, se paga al asociado y no entra al inventario.`}
                </p>
              ) : null}
              {allBoxes && draft.fruitSum != null && draft.fruitSum < receivedCents ? (
                <p className="text-sm text-amber-800">
                  La baja supera la merma ya informada al asociado ({formatKg(draft.receptionWaste)} kg). Revise el pesaje.
                </p>
              ) : null}
              {draft.overLimit ? (
                <p className="text-sm text-amber-800">El pesaje supera la recepción por más de 3 kg. Revise el peso bruto y las cajas. Puede guardar el avance; el recibo queda pendiente.</p>
              ) : null}
              {plant && draft.adjustable ? (
                <p className="text-sm text-amber-800">
                  El pesaje supera la recepción en {formatKg(draft.surplus)} kg. El administrador debe revisar este lote.
                </p>
              ) : null}
              {!plant && draft.adjustable ? (
                <div className="space-y-2">
                  <p className="text-sm text-amber-800">
                    Salen {formatKg(draft.surplus)} kg de más. El inventario guarda el peso sin cajas de cada calibre, excepto el desecho.
                    {' '}Para el pago, esos kilos se rebajan en proporción al peso de cada calibre y se pagan como la roña que elija.
                  </p>
                  <label className="block text-sm text-slate-700">
                    Pagar los kilos de más como
                    <select
                      value={adjustmentCaliberId}
                      disabled={readOnly || saving}
                      onChange={(event) => setAdjustmentCaliberId(event.target.value)}
                      className={`${INPUT_CLASS} mt-1 text-slate-800`}
                    >
                      <option value="">Seleccione</option>
                      {(lot.calibers || []).filter((caliber) => isRonaName(caliber.name)).map((caliber) => (
                        <option key={caliber.id} value={caliber.id}>{caliber.name}</option>
                      ))}
                    </select>
                  </label>
                  {(lot.calibers || []).some((caliber) => isRonaName(caliber.name)) ? null : (
                    <p className="text-sm text-amber-800">Este período no tiene Roña Grande ni Roña Pequeña.</p>
                  )}
                  {adjustmentCaliberId && !draft.adjustmentReady ? (
                    <p className="text-sm text-amber-800">Defina el precio por kilo de la roña elegida antes de aprobar el ajuste.</p>
                  ) : null}
                </div>
              ) : null}
              {canClose && approvesSelection ? (
                <p className="text-sm text-lime-800">
                  {draft.realShrink > 0
                    ? `El pago queda en ${formatKg(receivedCents)} kg. Ya puede emitir el recibo.`
                    : 'El peso sin cajas coincide con la recepción. Ya puede emitir el recibo.'}
                </p>
              ) : null}
              {!allBoxes ? (
                <p className="text-sm text-amber-800">Este lote no tiene cajas de la recepción.</p>
              ) : null}
              {!plant && draft.missingPrice.length > 0 ? (
                <p className="text-sm text-amber-800">
                  {lot?.not_associate && !samePrices
                    ? `Indique el precio por kilo de ${draft.missingPrice.join(', ')}.`
                    : lot?.not_associate
                      ? `Falta el precio de ${draft.missingPrice.join(', ')} en los calibres del período. Quite la opción y escriba el precio de este recibo.`
                      : `Falta el precio de ${draft.missingPrice.join(', ')}. Defínalo en los calibres del período para emitir el recibo.`}
                </p>
              ) : null}
              {!plant && lot && !lot.not_associate && Number(lot.affiliation?.balance || 0) > 0 ? (
                <AffiliationPreview
                  percent={affiliationPercent}
                  onPercent={setAffiliationPercent}
                  balance={toCents(lot.affiliation.balance) || 0}
                  total={draft.total}
                  disabled={readOnly || saving}
                />
              ) : null}
              {panelError ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{panelError}</p> : null}
              {plant ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleSave(false)}
                    disabled={saving || !canSavePreselection}
                    className={PRIMARY_BUTTON_CLASS}
                  >
                    {saving ? 'Guardando...' : 'Guardar preselección'}
                  </button>
                  {preselectionSaved ? (
                    <button type="button" onClick={closePanel} disabled={saving} className={OUTLINE_BUTTON_CLASS}>
                      Finalizar preselección
                    </button>
                  ) : null}
                </div>
              ) : readOnly ? null : (
                <div className="flex flex-wrap gap-2">
                  {editingReceiptId ? (
                    <button type="button" onClick={() => handleSave(true)} disabled={saving || !(canClose || canApprove)} className={PRIMARY_BUTTON_CLASS}>
                      {saving ? 'Guardando...' : (draft.adjustable ? 'Aprobar ajuste y guardar' : 'Guardar selección')}
                    </button>
                  ) : (
                    <>
                      <button type="button" onClick={() => handleSave(false)} disabled={saving || !canAdvance} className={OUTLINE_BUTTON_CLASS}>
                        {saving ? 'Guardando...' : 'Guardar avance'}
                      </button>
                      <button type="button" onClick={() => handleSave(true)} disabled={saving || !(canClose || canApprove)} className={PRIMARY_BUTTON_CLASS}>
                        {saving ? 'Guardando...' : (draft.adjustable ? 'Aprobar ajuste y emitir recibo' : 'Clasificar y emitir recibo')}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        >
          <div className="space-y-3">
            {lot.not_associate && !plant ? (
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={samePrices}
                  disabled={readOnly || saving}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSamePrices(true);
                      return;
                    }
                    setPrices((current) => {
                      const next = { ...current };
                      (lot.calibers || []).forEach((caliber) => {
                        if (!String(next[caliber.id] ?? '').trim() && caliber.price_per_kg) {
                          next[caliber.id] = String(caliber.price_per_kg);
                        }
                      });
                      return next;
                    });
                    setSamePrices(false);
                  }}
                />
                <span>Mismos precios que los asociados. Si lo quita, escriba el precio por kilo de cada calibre de este recibo.</span>
              </label>
            ) : null}

            {lot.calibers?.length ? (
              <>
              <div
                ref={classifyScrollRef}
                className="overflow-x-auto rounded-xl border border-slate-200"
                onScroll={(event) => {
                  if (totalsScrollRef.current) totalsScrollRef.current.scrollLeft = event.currentTarget.scrollLeft;
                }}
              >
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-100 text-left text-slate-700">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Calibre</th>
                      <th className="px-3 py-2 font-semibold">Cajas</th>
                      <th className="px-3 py-2 font-semibold">Peso total</th>
                      <th className="px-3 py-2 font-semibold">Guardar en</th>
                      <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Peso de cajas</th>
                      <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Peso bruto</th>
                      <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Peso sin cajas</th>
                      <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">
                        Peso neto
                        <span className="block text-[11px] font-normal normal-case text-slate-500">
                          {draft.adjustable && !plant ? 'para el pago' : '% de la merma'}
                        </span>
                      </th>
                      {plant ? null : <th className="px-3 py-2 text-right font-semibold">Precio/kg</th>}
                      {plant ? null : <th className="px-3 py-2 text-right font-semibold">Total</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {draft.rows.map((row) => (
                      <tr key={row.id} className="border-t border-slate-100">
                        <td className="px-3 py-2 font-medium">{row.name}</td>
                        <td className="px-3 py-2">
                          <input
                            inputMode="numeric"
                            value={packs[row.id]?.boxes ?? ''}
                            disabled={readOnly || saving}
                            placeholder="0"
                            aria-label={`Cajas de ${row.name}`}
                            onChange={(e) => setPacks((current) => ({
                              ...current,
                              [row.id]: { gross: '', ...current[row.id], boxes: e.target.value },
                            }))}
                            className={`${INPUT_CLASS} w-20`}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            inputMode="decimal"
                            value={packs[row.id]?.gross ?? ''}
                            disabled={readOnly || saving}
                            placeholder="0"
                            aria-label={`Peso total de ${row.name}`}
                            onChange={(e) => setPacks((current) => ({
                              ...current,
                              [row.id]: { boxes: '', ...current[row.id], gross: e.target.value },
                            }))}
                            className={`${INPUT_CLASS} w-28`}
                          />
                        </td>
                        <td className="px-3 py-2">
                          {isDiscardName(row.name) ? (
                            <span className="text-sm text-slate-600">No entra al inventario</span>
                          ) : (
                          <select
                            value={places[row.id] || rooms[0]?.id || 'boxes'}
                            disabled={readOnly || saving}
                            aria-label={`Dónde se guarda ${row.name}`}
                            onChange={(event) => setPlaces((current) => ({ ...current, [row.id]: event.target.value }))}
                            className={`${INPUT_CLASS} min-w-44 text-slate-800`}
                          >
                            <option value="boxes">Cajas fuera de cámara</option>
                            {rooms.map((room) => (
                              <option key={room.id} value={room.id}>{room.name}</option>
                            ))}
                            {places[row.id] && places[row.id] !== 'boxes' && !rooms.some((room) => room.id === places[row.id]) ? (
                              <option value={places[row.id]}>{placeNames[places[row.id]] || 'Cámara'}</option>
                            ) : null}
                          </select>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{formatKg(row.tare)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{row.gross == null ? '—' : formatKg(row.gross)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{row.fruit == null ? '—' : formatKg(row.fruit)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          {row.invalid || row.kilos == null ? '—' : (
                            <>
                              <span className="block">{formatKg(row.kilos)}</span>
                              {!draft.adjustable && draft.receptionWaste > 0 && row.waste != null ? (
                                <span className="block text-xs text-slate-500">
                                  {((row.waste / draft.receptionWaste) * 100).toLocaleString('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                                </span>
                              ) : null}
                            </>
                          )}
                        </td>
                        {plant ? null : (
                        <td className="px-3 py-2 text-right">
                          {lot.not_associate && !samePrices ? (
                            <input
                              inputMode="decimal"
                              value={prices[row.id] ?? ''}
                              disabled={readOnly || saving}
                              placeholder="0"
                              aria-label={`Precio por kilo de ${row.name}`}
                              onChange={(e) => {
                                const value = e.target.value;
                                const pairName = {
                                  'extra 1 feo': 'rona pequena',
                                  'rona pequena': 'extra 1 feo',
                                  segunda: 'rona grande',
                                  'rona grande': 'segunda',
                                  morado: 'extra 1',
                                  'extra 1': 'morado',
                                }[fold(row.name).trim()];
                                const pair = pairName
                                  ? (lot.calibers || []).find((caliber) => fold(caliber.name).trim() === pairName)
                                  : null;
                                setPrices((current) => ({
                                  ...current,
                                  [row.id]: value,
                                  ...(pair ? { [pair.id]: value } : {}),
                                }));
                              }}
                              className={`${INPUT_CLASS} w-28 text-right`}
                            />
                          ) : (row.price == null ? 'Sin precio' : formatMoney(row.price))}
                        </td>
                        )}
                        {plant ? null : <td className="px-3 py-2 text-right">{formatMoney(row.total)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {draft.rows.some((row) => row.invalid) ? (
                <p className="text-sm text-amber-800">El peso total de cada calibre debe cubrir 1,5 kg por cada caja.</p>
              ) : null}
              </>
            ) : (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                No hay calibres vigentes para la fecha de esta recepción.
              </p>
            )}
          </div>
        </SidePanel>
      ) : null}

      {receipt && receiptView ? (
        <SidePanel
          title={`Recibo ${receipt.receipt_number}`}
          subtitle={`${receipt.associate_name} · Lote ${receipt.lot_number}`}
          onClose={closePanel}
          footer={(
            <div className="flex flex-wrap items-center justify-between gap-3">
              {panelError ? <p className="text-sm text-rose-800">{panelError}</p> : (
                <p className="text-sm text-slate-600">
                  {receipt.voided
                    ? 'Este recibo está anulado. La fruta volvió a quedar sin clasificar.'
                    : 'Este recibo queda guardado.'}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {approvesSelection && receipt.can_change ? (
                  <>
                    <button type="button" onClick={() => editReceipt(receipt)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Editar</button>
                    <button type="button" onClick={() => handleVoidReceipt(receipt)} disabled={saving} className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm text-rose-800">Anular</button>
                  </>
                ) : null}
                {canPrint && !plant ? (
                  <button type="button" onClick={() => handlePdf(receipt)} className={PRIMARY_BUTTON_CLASS}>Descargar PDF</button>
                ) : null}
                {canPrint && !plant && receiptView.totals.withholding > 0 && receipt.associate_id ? (
                  <button type="button" onClick={() => handleBalancePdf(receipt.associate_id)} className={OUTLINE_BUTTON_CLASS}>PDF saldos de afiliación</button>
                ) : null}
              </div>
            </div>
          )}
        >
          <div className="space-y-3 text-sm">
            <p><span className="text-slate-500">Asociación: </span>{receipt.organization_name}</p>
            <p><span className="text-slate-500">Asociado: </span>{receipt.associate_name}{receipt.associate_id_number ? ` · ${receipt.associate_id_number}` : ''}</p>
            {receipt.responsible_name ? <p><span className="text-slate-500">Responsable: </span>{receipt.responsible_name}</p> : null}
            {receipt.associate_number ? <p><span className="text-slate-500">Número de asociado: </span>{receipt.associate_number}</p> : null}
            <p><span className="text-slate-500">Selección: </span>{formatWhen(receipt.receipt_date, receipt.receipt_time)}</p>
            {receipt.edited_date ? (
              <p><span className="text-slate-500">Edición: </span>{formatWhen(receipt.edited_date, receipt.edited_time)}</p>
            ) : null}
            {receipt.voided ? (
              <p><span className="text-slate-500">Anulación: </span>{formatWhen(receipt.voided_date, receipt.voided_time)}</p>
            ) : null}
            <p><span className="text-slate-500">Fruta: </span>{receipt.fruit_name} · Recepción {formatDate(receipt.received_on)}</p>
            <ReceiptTable lines={receiptView.lines} totals={receiptView.totals} hideMoney={plant} />
            {!plant && (toCents(receipt.adjustment_kg) || 0) > 0 ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700">
                La recepción fue de {formatKg(toCents(receipt.received_kg))} kg y el pago corresponde a {formatKg(toCents(receipt.total_kilos))} kg.
                En inventario quedaron los kilos pesados de cada calibre, excepto el desecho, que se paga y no se guarda.
                {receipt.adjustment_source_caliber_name
                  ? `Para el pago, ${formatKg(toCents(receipt.adjustment_kg))} kg de ${receipt.adjustment_source_caliber_name} se reconocen como ${receipt.adjustment_caliber_name}.`
                  : `Para el pago, ${formatKg(toCents(receipt.adjustment_kg))} kg se rebajaron en proporción al peso de cada calibre y se reconocen como ${receipt.adjustment_caliber_name}.`}
                {' '}Queda guardado para las estadísticas.
              </p>
            ) : null}
            {receiptView.weightSummary ? (
              <ReceptionCompare
                gross={receiptView.weightSummary.gross}
                expected={receiptView.weightSummary.expected}
                waste={receiptView.weightSummary.receptionWaste}
                payment={receiptView.weightSummary.payment}
                gap={receiptView.weightSummary.gap}
                inventory={receiptView.weightSummary.inventory}
              />
            ) : null}
            {!plant && receiptView.totals.withholding > 0 ? (
              <dl className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <div>
                  <dt className="text-xs uppercase text-slate-500">Rebajo por afiliación {formatPercent(receipt.affiliation_percent)}</dt>
                  <dd className="font-semibold">{formatMoney(receiptView.totals.withholding)}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase text-slate-500">Monto a pagar</dt>
                  <dd className="font-semibold">{formatMoney(receiptView.totals.payable)}</dd>
                </div>
              </dl>
            ) : null}
          </div>
        </SidePanel>
      ) : null}
    </section>
  );
}
