import { useEffect, useMemo, useRef, useState } from 'react';
import { isPlantRole, isTenantAdmin } from '../layouts/dashboardMenuData.js';
import { getCustomer, listAllCustomers } from '../services/customers.js';
import { listAllWorkers } from '../services/workers.js';
import {
  closeFruitPickList,
  getFruitPickList,
  reopenFruitPickList,
  voidFruitPickList,
  listFruitPickLists,
  saveFruitPickList,
} from '../services/fruitPickLists.js';
import ListPager from '../components/ListPager.jsx';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { exportTableToExcel, fetchAllPaginatedRows } from '../utils/tableExport.js';

const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';

const STATUS_LABEL = {
  draft: 'Avance',
  pending_approval: 'Pendiente de aprobación',
  ready: 'Listo',
  voided: 'Anulado',
};

const EMPTY_FILTERS = {
  number: '',
  from: '',
  to: '',
  customer: '',
  responsible: '',
  status: '',
};

function fold(value) {
  return String(value || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function workerName(worker) {
  return [worker?.first_name, worker?.last_name_1, worker?.last_name_2].filter(Boolean).join(' ');
}

function hasJobPosition(worker, name) {
  const positions = Array.isArray(worker?.positions) ? worker.positions : [];
  return positions.some((position) => fold(position?.name) === fold(name));
}

function toCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function signedCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  const negative = raw.startsWith('-');
  const amount = toCents(negative ? raw.slice(1) : raw);
  if (amount == null) return null;
  return negative ? -amount : amount;
}

function formatKg(cents) {
  if (cents == null) return '—';
  return (cents / 100).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(value) {
  if (!value) return '—';
  const [year, month, day] = String(value).slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

function sourceKey(lotId, caliberId) {
  return `${lotId}:${caliberId}`;
}

let salidaSerial = 0;
let pickSerial = 0;
function emptyPick() {
  pickSerial += 1;
  return {
    key: `pick-${pickSerial}`,
    source_caliber_id: '',
    source_caliber_name: '',
    pick_all: false,
    pick_kg: '',
    short: false,
    found_kg: '',
    short_kg: '',
    takes: [],
  };
}

function syncSalida(salida) {
  return {
    ...salida,
    takes: (salida.picks || []).flatMap((pick) => pick.takes || []),
  };
}

function emptySalida() {
  salidaSerial += 1;
  const picks = [emptyPick()];
  return syncSalida({
    key: `salida-${salidaSerial}`,
    caliber_id: '',
    customer_caliber_id: '',
    caliber_name: '',
    orderedNet: '',
    boxes: '',
    gross: '',
    picks,
    takes: [],
  });
}

const CALIBER_ORDER = [
  'Supremo', 'Super Extra', 'Extra', 'Extra 1', 'Extra 1 feo', 'Extra 2', 'Primera', 'Segunda', 'Tercera', 'Cuarta',
  'Canica', 'Roña Grande', 'Roña Pequeña', 'Primera Criollo', 'Segunda Criollo', 'Tercera Criollo',
  'Morado', 'Maduro', 'Desecho',
];

function caliberRank(name) {
  const index = CALIBER_ORDER.findIndex((item) => fold(item) === fold(name));
  return index === -1 ? CALIBER_ORDER.length : index;
}

function takeFromLine(line) {
  return {
    lot_id: line.lot_id,
    caliber_id: line.caliber_id,
    lot_number: line.lot_number,
    source_caliber_name: line.caliber_name,
    book: String(line.book_kg ?? line.book ?? ''),
    count_shrink: String(line.count_shrink_kg ?? '0'),
  };
}

function attachSourcePick(salida) {
  const takes = (salida.takes || []).filter((take) => take.lot_id);
  const groups = new Map();
  takes.forEach((take) => {
    const id = take.caliber_id || '';
    if (!groups.has(id)) {
      groups.set(id, {
        ...emptyPick(),
        source_caliber_id: id,
        source_caliber_name: take.source_caliber_name || '',
        takes: [],
      });
    }
    groups.get(id).takes.push(take);
  });
  const picks = [...groups.values()].map((pick) => {
    const book = pick.takes.reduce((total, take) => total + (toCents(take.book) || 0), 0);
    const short = pick.takes.reduce((total, take) => total + (toCents(take.count_shrink) || 0), 0);
    const picked = book - short;
    return {
      ...pick,
      pick_kg: picked > 0 ? (picked / 100).toFixed(2) : '',
      short: short > 0,
      found_kg: '',
      short_kg: short > 0 ? (short / 100).toFixed(2) : '',
    };
  });
  return syncSalida({ ...salida, picks: picks.length ? picks : [emptyPick()] });
}

function caliberStock(sourceList) {
  const totals = new Map();
  const seen = new Set();
  (sourceList || []).forEach((row) => {
    const key = sourceKey(row.lot_id, row.caliber_id);
    if (!row.caliber_id || seen.has(key)) return;
    seen.add(key);
    const kilos = toCents(row.available_kg) || 0;
    if (kilos <= 0) return;
    totals.set(row.caliber_id, (totals.get(row.caliber_id) || 0) + kilos);
  });
  return totals;
}

function describePick(pick, available) {
  const base = {
    available,
    found: null,
    short: 0,
    ceiling: available,
    picked: 0,
    book: 0,
    reserved: 0,
    error: '',
  };
  if (!pick?.source_caliber_id) return base;
  let found = available;
  let short = 0;
  if (pick.short) {
    const storedShort = String(pick.found_kg ?? '').trim() ? null : toCents(pick.short_kg);
    if (storedShort != null && storedShort >= 0 && storedShort <= available) {
      short = storedShort;
      found = available - storedShort;
    } else {
      const typed = toCents(pick.found_kg);
      if (!String(pick.found_kg ?? '').trim() || typed == null) return { ...base, error: 'missing' };
      if (typed < 0 || typed > available) return { ...base, found: typed, error: 'range' };
      found = typed;
      short = available - typed;
    }
  }
  const ceiling = found;
  let picked = 0;
  if (pick.pick_all) {
    picked = ceiling;
  } else if (String(pick.pick_kg ?? '').trim()) {
    const typed = toCents(pick.pick_kg);
    if (typed == null || typed < 0) {
      return { ...base, found, short, ceiling, error: 'pick' };
    }
    if (typed > ceiling) {
      return { ...base, found, short, ceiling, picked: typed, reserved: short + ceiling, error: 'over' };
    }
    picked = typed;
  }
  const book = picked + short;
  return { available, found, short, ceiling, picked, book, reserved: book, error: '' };
}

function planSalidas(salidas, sourceList) {
  const left = caliberStock(sourceList);
  return (salidas || []).map((salida) => ({
    ...salida,
    picks: (salida.picks || []).map((pick) => {
      const available = pick.source_caliber_id ? (left.get(pick.source_caliber_id) || 0) : 0;
      const plan = describePick(pick, available);
      if (pick.source_caliber_id) left.set(pick.source_caliber_id, Math.max(0, available - plan.reserved));
      return { ...pick, plan };
    }),
  }));
}

function withFound(salidas, sourceList) {
  const left = caliberStock(sourceList);
  return (salidas || []).map((salida) => syncSalida({
    ...salida,
    picks: (salida.picks || []).map((pick) => {
      const available = pick.source_caliber_id ? (left.get(pick.source_caliber_id) || 0) : 0;
      const stored = toCents(pick.short_kg);
      const next = pick.short && stored != null && stored >= 0 && stored <= available
        ? { ...pick, found_kg: ((available - stored) / 100).toFixed(2), short_kg: '' }
        : pick;
      const plan = describePick(next, available);
      if (pick.source_caliber_id) left.set(pick.source_caliber_id, Math.max(0, available - plan.reserved));
      return next;
    }),
  }));
}

function salidasFromDetail(detail) {
  if (!detail || detail.status === 'ready' || detail.status === 'voided') return [emptySalida()];
  const lines = detail.lines || [];
  const packs = detail.packs || [];
  if (packs.length) {
    const linked = lines.some((line) => line.pack_id);
    const built = packs.map((pack) => {
      const takes = (linked
        ? lines.filter((line) => line.pack_id === pack.id)
        : lines.filter((line) => line.caliber_id === pack.caliber_id && Number(line.box_count) === 0)
      ).map(takeFromLine);
      return {
        key: pack.id,
        caliber_id: pack.customer_caliber_id ? '' : (pack.caliber_id || ''),
        customer_caliber_id: pack.customer_caliber_id || '',
        caliber_name: pack.caliber_name,
        orderedNet: pack.ordered_net_kg ? String(pack.ordered_net_kg) : '',
        boxes: Number(pack.box_count) > 0 ? String(pack.box_count) : '',
        gross: Number(pack.box_count) > 0 ? String(pack.gross_kg) : '',
        takes: takes.length ? takes : [],
      };
    }).map(attachSourcePick);
    return withFound(built.length ? built : [emptySalida()], detail.sources || []);
  }
  if (!lines.length) return [emptySalida()];
  const groups = new Map();
  lines.forEach((line) => {
    const key = line.caliber_id || fold(line.caliber_name);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        caliber_id: line.caliber_id,
        customer_caliber_id: '',
        caliber_name: line.caliber_name,
        orderedNet: '',
        boxes: 0,
        gross: 0,
        takes: [],
      });
    }
    const group = groups.get(key);
    group.takes.push(takeFromLine(line));
    group.boxes += Number(line.box_count) || 0;
    group.gross += toCents(line.gross_kg) || 0;
  });
  return withFound([...groups.values()].map((group) => ({
    key: group.key,
    caliber_id: group.caliber_id,
    customer_caliber_id: '',
    caliber_name: group.caliber_name,
    orderedNet: '',
    boxes: group.boxes > 0 ? String(group.boxes) : '',
    gross: group.gross > 0 ? (group.gross / 100).toFixed(2) : '',
    takes: group.takes,
  })).map(attachSourcePick), detail.sources || []);
}

function salidaViews(pick) {
  const lines = pick?.lines || [];
  const packs = pick?.packs || [];
  const linked = lines.some((line) => line.pack_id);
  return packs.map((pack, index) => ({
    key: pack.id || `pack-${index}`,
    caliber_name: pack.caliber_name,
    ordered_net_kg: pack.ordered_net_kg,
    box_count: pack.box_count,
    gross_kg: pack.gross_kg,
    tare_kg: pack.tare_kg,
    customer_shrink_kg: pack.customer_shrink_kg,
    net_kg: pack.net_kg,
    book_kg: pack.book_kg,
    shrink_kg: pack.shrink_kg,
    takes: linked
      ? lines.filter((line) => line.pack_id === pack.id)
      : lines.filter((line) => line.caliber_id === pack.caliber_id && Number(line.box_count) === 0),
  }));
}

function readBoxNet(value) {
  const amount = Number(value);
  return amount === 10 || amount === 15 ? amount : null;
}

function suggestedGross(boxes, boxNet) {
  const count = Number(String(boxes ?? '').trim());
  if (!Number.isInteger(count) || count < 1 || (boxNet !== 10 && boxNet !== 15)) return '';
  return ((((boxNet * 100) + 150) * count) / 100).toFixed(2);
}

function orderGap(netCents, orderedText) {
  const ordered = toCents(orderedText);
  if (netCents == null || ordered == null) return null;
  return netCents - ordered;
}

function orderGapView(netCents, orderedText) {
  const gap = orderGap(netCents, orderedText);
  if (gap == null) return { text: '—', tone: 'text-slate-800' };
  if (gap < 0) return { text: `Faltan ${formatKg(-gap)}`, tone: 'text-amber-800' };
  if (gap > 0) return { text: `Sobran ${formatKg(gap)}`, tone: 'text-lime-800' };
  return { text: 'Alcanza', tone: 'text-lime-800' };
}

function packMath(pack) {
  const boxes = Number(String(pack?.boxes ?? '').trim());
  const gross = toCents(pack?.gross);
  if (!Number.isInteger(boxes) || boxes < 1 || gross == null) return null;
  const tare = boxes * 150;
  const fruit = gross - tare;
  const net = fruit;
  if (net <= 0) return null;
  return { boxes, gross, tare, fruit, net };
}

function salidaPicked(salida) {
  return (salida?.picks || []).reduce((sum, pick) => (
    pick.plan?.error ? sum : sum + (Number(pick.plan?.picked) || 0)
  ), 0);
}

function salidaShort(salida) {
  return (salida?.picks || []).reduce((sum, pick) => (
    pick.plan?.error ? sum : sum + (Number(pick.plan?.short) || 0)
  ), 0);
}

function summarizeSalidas(salidas) {
  const totals = { boxes: 0, book: 0, gross: 0, net: 0, shrink: 0 };
  (salidas || []).forEach((salida) => {
    const picked = salidaPicked(salida);
    totals.book += picked;
    const math = packMath(salida);
    if (!math || picked <= 0) return;
    totals.boxes += math.boxes;
    totals.gross += math.gross;
    totals.net += math.net;
    totals.shrink += salidaShort(salida);
  });
  return totals;
}

function shrinkLabel(shrink) {
  if (shrink == null) return '—';
  if (shrink > 0) return `Merma ${formatKg(shrink)}`;
  if (shrink < 0) return `Ganancia ${formatKg(-shrink)}`;
  return formatKg(0);
}

function summarizeReady(pick) {
  const packs = pick?.packs || [];
  if (packs.length) {
    return packs.reduce((totals, pack) => {
      totals.boxes += Number(pack.box_count || 0);
      totals.book += toCents(pack.book_kg) || 0;
      totals.gross += toCents(pack.gross_kg) || 0;
      totals.net += toCents(pack.net_kg) || 0;
      totals.shrink += signedCents(pack.shrink_kg) || 0;
      return totals;
    }, { boxes: 0, book: 0, gross: 0, net: 0, shrink: 0 });
  }
  return (pick?.lines || []).reduce((totals, line) => {
    totals.boxes += Number(line.box_count || 0);
    totals.book += toCents(line.book_kg) || 0;
    totals.gross += toCents(line.gross_kg) || 0;
    totals.net += toCents(line.net_kg) || 0;
    totals.shrink += signedCents(line.shrink_kg) || 0;
    return totals;
  }, { boxes: 0, book: 0, gross: 0, net: 0, shrink: 0 });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function ticketRow(label, value) {
  return `<div style="display:flex;justify-content:space-between;gap:8px"><span>${escapeHtml(label)}</span><strong style="text-align:right;max-width:42mm;font-weight:700">${escapeHtml(value)}</strong></div>`;
}

function printTicketHtml(tickets, title) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  doc.open();
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { font: 11px/1.35 Arial, sans-serif; }
    .ticket { width: 80mm; margin: 0; padding: 4mm; background: #fff; color: #000; font-size: 11px; line-height: 1.35; break-after: page; page-break-after: always; }
    .ticket:last-child { break-after: auto; page-break-after: auto; }
  </style></head><body>${tickets}</body></html>`);
  doc.close();
  const win = iframe.contentWindow;
  const finish = () => {
    win.removeEventListener('afterprint', finish);
    setTimeout(() => iframe.remove(), 400);
  };
  win.addEventListener('afterprint', finish);
  win.focus();
  win.print();
  return true;
}

function printGeneralLabel(pick) {
  const totals = summarizeReady(pick);
  if (!pick?.pick_number || totals.boxes < 1 || !(totals.gross > 0)) return false;
  const rows = [ticketRow('Cliente', pick.customer_name)];
  if (pick.responsible_name) rows.push(ticketRow('Responsable', pick.responsible_name));
  if (pick.purchase_order_on) rows.push(ticketRow('Fecha de la orden', formatDate(pick.purchase_order_on)));
  if (pick.purchase_order_number) rows.push(ticketRow('Consecutivo', pick.purchase_order_number));
  rows.push(ticketRow('Cajas', String(totals.boxes)));
  rows.push(ticketRow('Peso bruto', `${formatKg(totals.gross)} kg`));
  rows.push(ticketRow('Peso neto', `${formatKg(totals.net)} kg`));
  const packs = pick.packs || [];
  if (packs.length > 1) {
    packs.forEach((pack, index) => {
      const gross = toCents(pack.gross_kg);
      const net = toCents(pack.net_kg);
      if (Number(pack.box_count) < 1 || !(gross > 0)) return;
      const title = `Salida ${index + 1}${pack.caliber_name ? ` · ${pack.caliber_name}` : ''}`;
      rows.push('<div style="border-top:1px dashed #000;margin:4px 0"></div>');
      rows.push(`<p style="margin:0;font-weight:700">${escapeHtml(title)}</p>`);
      rows.push(ticketRow('Cajas', String(pack.box_count)));
      rows.push(ticketRow('Peso bruto', `${formatKg(gross)} kg`));
      rows.push(ticketRow('Peso neto', `${formatKg(net)} kg`));
    });
  }
  const ticket = `
    <article class="ticket">
      <p style="margin:0;text-align:center;font-size:11px;line-height:1.35">Alistado ${escapeHtml(pick.pick_number)}</p>
      <p style="margin:0;text-align:center;font-size:11px;line-height:1.35;font-weight:700">Etiqueta general</p>
      <div style="border-top:1px dashed #000;margin:4px 0"></div>
      ${rows.join('')}
    </article>
  `;
  return printTicketHtml(ticket, `Etiqueta ${pick.pick_number}`);
}

function statusBadge(status) {
  const label = STATUS_LABEL[status] || 'Avance';
  const tone = status === 'ready'
    ? 'bg-lime-50 text-lime-800'
    : status === 'pending_approval'
      ? 'bg-amber-50 text-amber-800'
      : status === 'voided'
        ? 'bg-rose-50 text-rose-800'
        : 'bg-slate-100 text-slate-700';
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

function SummaryBar({ totals, approved }) {
  const items = [
    { label: 'Cajas del alistado', value: String(totals.boxes) },
    { label: 'Kg a alistar', value: `${formatKg(totals.book)} kg` },
    { label: 'Peso bruto', value: `${formatKg(totals.gross)} kg` },
    { label: 'Peso neto', value: `${formatKg(totals.net)} kg` },
    {
      label: totals.shrink < 0 ? 'Ganancia del inventario' : (approved ? 'Merma del inventario' : 'Merma del inventario por aprobar'),
      value: `${formatKg(totals.shrink < 0 ? -totals.shrink : totals.shrink)} kg`,
      alert: totals.shrink > 0,
      gain: totals.shrink < 0,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {items.map((item) => (
        <div key={item.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="text-xs text-slate-500">{item.label}</p>
          <p className={`text-sm font-semibold tabular-nums ${item.alert ? 'text-amber-800' : item.gain ? 'text-lime-800' : 'text-slate-800'}`}>{item.value}</p>
        </div>
      ))}
    </div>
  );
}

function SearchField({ value, disabled, placeholder, options, onPick, ariaLabel }) {
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value || '');
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState(0);
  const query = editing ? text : '';
  const shown = useMemo(() => {
    const needle = fold(query.trim());
    return needle
      ? options.filter((option) => fold(`${option.label} ${option.hint || ''}`).includes(needle))
      : options;
  }, [options, query]);

  useEffect(() => {
    if (!editing) setText(value || '');
  }, [value, editing]);

  useEffect(() => {
    setActive(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return undefined;
    function insideMenu(event) {
      const menu = menuRef.current;
      if (!menu) return false;
      if (event.target === menu || menu.contains(event.target)) return true;
      if (event.clientX == null) return false;
      const rect = menu.getBoundingClientRect();
      return event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom;
    }
    function onPointerDown(event) {
      if (rootRef.current?.contains(event.target) || insideMenu(event)) return;
      setOpen(false);
      setEditing(false);
    }
    function onScroll(event) {
      const menu = menuRef.current;
      if (menu && (event.target === menu || menu.contains(event.target))) return;
      setOpen(false);
      setEditing(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  function choose(option) {
    setEditing(false);
    setText(option.label);
    setOpen(false);
    onPick(option);
  }

  let menuStyle = null;
  if (open && rootRef.current) {
    const rect = rootRef.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    const width = Math.max(rect.width, 240);
    menuStyle = below < 180 && rect.top > below
      ? { left: rect.left, width, bottom: window.innerHeight - rect.top + 4 }
      : { left: rect.left, width, top: rect.bottom + 4 };
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-expanded={open}
        onFocus={() => {
          if (disabled) return;
          setEditing(false);
          setOpen(true);
        }}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          setEditing(true);
          setOpen(true);
          if (fold(next) !== fold(value)) onPick(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
            setActive((current) => Math.min(current + 1, Math.max(shown.length - 1, 0)));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((current) => Math.max(current - 1, 0));
          } else if (event.key === 'Enter' && open && shown[active]) {
            event.preventDefault();
            choose(shown[active]);
          } else if (event.key === 'Escape') {
            setOpen(false);
            setEditing(false);
          }
        }}
        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-800 disabled:bg-slate-50"
      />
      {open && menuStyle ? (
        <ul
          ref={menuRef}
          className="fixed z-50 max-h-60 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
          style={menuStyle}
          onWheel={(event) => event.stopPropagation()}
        >
          {shown.length === 0 ? (
            <li className="px-3 py-2 text-sm text-slate-500">No hay coincidencias.</li>
          ) : shown.map((option, index) => (
            <li key={option.id}>
              <button
                type="button"
                className={`block w-full px-3 py-2 text-left text-sm ${index === active ? 'bg-lime-50' : 'hover:bg-lime-50'}`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(option);
                }}
              >
                <span className="block text-slate-800">{option.label}</span>
                {option.hint ? <span className="block text-xs text-slate-500">{option.hint}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SidePanel({ title, status, onClose, children, footer }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <button type="button" className="h-full min-w-8 flex-1 cursor-default" aria-label="Cerrar panel" onClick={onClose} />
      <aside className="flex h-full w-full max-w-[92rem] flex-col border-l border-slate-200 bg-white text-slate-800">
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-800">{title}</h3>
            {statusBadge(status)}
          </div>
          <button type="button" onClick={onClose} className="shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm">Cerrar</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="border-t border-slate-200 bg-white px-5 py-4">{footer}</footer> : null}
      </aside>
    </div>
  );
}

export default function FruitPickListPage({ user }) {
  const plant = isPlantRole(user);
  const canApprove = isTenantAdmin(user);
  const readOnly = !canApprove && !plant;
  const [rows, setRows] = useState([]);
  const [pickTotal, setPickTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sources, setSources] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [responsibleWorkerId, setResponsibleWorkerId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [panelError, setPanelError] = useState('');
  const [panelNotice, setPanelNotice] = useState('');
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(null);
  const [customerId, setCustomerId] = useState('');
  const [requiresInvoice, setRequiresInvoice] = useState(true);
  const [customerQuery, setCustomerQuery] = useState('');
  const [orderOn, setOrderOn] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [customerOpen, setCustomerOpen] = useState(false);
  const [salidas, setSalidas] = useState(() => [emptySalida()]);
  const [salesCalibers, setSalesCalibers] = useState([]);
  const [boxNet, setBoxNet] = useState(null);
  const customerBoxRef = useRef(null);

  function rememberSalesCalibers(detail) {
    setSalesCalibers(Array.isArray(detail?.calibers) ? detail.calibers : []);
  }

  function loadSalesCalibers(id) {
    if (!id) {
      setSalesCalibers([]);
      return;
    }
    getCustomer(id)
      .then((detail) => rememberSalesCalibers(detail))
      .catch(() => setSalesCalibers([]));
  }

  async function refresh() {
    const data = await listFruitPickLists({
      limit: 50,
      offset: page * 50,
      number: filters.number.trim(),
      from: filters.from,
      to: filters.to,
      customer_id: filters.customer,
      status: filters.status,
      responsible: filters.responsible.trim(),
    });
    setRows(Array.isArray(data?.rows) ? data.rows : []);
    setSources(Array.isArray(data?.sources) ? data.sources : []);
    setPickTotal(Number(data?.total || 0));
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      refresh()
        .catch((err) => setError(err?.message || 'No se pudieron cargar los alistados.'))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [filters, page]);

  useEffect(() => {
    listAllCustomers({ status: 'active' })
      .then((data) => setCustomers(Array.isArray(data) ? data : []))
      .catch(() => setCustomers([]));
    listAllWorkers({ active: 'true' })
      .then((data) => setWorkers(Array.isArray(data) ? data : []))
      .catch(() => setWorkers([]));
  }, []);

  useEffect(() => {
    function onPointerDown(event) {
      if (!customerBoxRef.current?.contains(event.target)) setCustomerOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const filtersActive = Object.values(filters).some(Boolean);

  function setFilter(field, value) {
    setPage(0);
    setFilters((current) => ({ ...current, [field]: value }));
  }

  const customerMatches = useMemo(() => {
    const query = fold(customerQuery);
    return customers.filter((row) => !query || fold(`${row.name} ${row.identification || ''} ${row.code || ''}`).includes(query)).slice(0, 8);
  }, [customers, customerQuery]);

  function startNew() {
    setPick(null);
    setResponsibleWorkerId('');
    setCustomerId('');
    setCustomerQuery('');
    setOrderOn('');
    setOrderNumber('');
    setBoxNet(null);
    setSalesCalibers([]);
    setSalidas([emptySalida()]);
    setPanelError('');
    setPanelNotice('');
    setOpen(true);
    listAllCustomers({ status: 'active' })
      .then((data) => setCustomers(Array.isArray(data) ? data : []))
      .catch(() => setCustomers([]));
  }

  function chooseCustomer(row) {
    const net = readBoxNet(row.box_net_kg);
    setCustomerId(row.id);
    setCustomerQuery(row.name);
    setRequiresInvoice(row.requires_electronic_invoice !== false);
    setBoxNet(net);
    setCustomerOpen(false);
    loadSalesCalibers(row.id);
    if (!net) return;
    setSalidas((current) => current.map((salida) => {
      const suggested = suggestedGross(salida.boxes, net);
      return suggested ? { ...salida, gross: suggested } : salida;
    }));
  }

  async function openPick(row) {
    setSaving(true);
    setError('');
    try {
      const list = await listAllCustomers({ status: 'active' }).catch(() => []);
      const customerList = Array.isArray(list) ? list : [];
      setCustomers(customerList);
      const detail = await getFruitPickList(row.id);
      applyOpened(detail, customerList);
    } catch (err) {
      setError(err?.message || 'No se pudo abrir el alistado.');
    } finally {
      setSaving(false);
    }
  }

  function updateSalida(index, patch) {
    setSalidas((current) => current.map((salida, salidaIndex) => (
      salidaIndex === index ? { ...salida, ...patch } : salida
    )));
  }

  function updateBoxes(index, boxes) {
    setSalidas((current) => current.map((salida, salidaIndex) => {
      if (salidaIndex !== index) return salida;
      const next = { ...salida, boxes };
      const suggested = suggestedGross(boxes, boxNet);
      if (suggested) next.gross = suggested;
      return next;
    }));
  }

  function payload(progress) {
    return {
      customerId,
      responsibleWorkerId,
      purchaseOrderOn: orderOn,
      purchaseOrderNumber: orderNumber,
      progress: progress === true,
      salidas: planned
        .filter((salida) => salida.customer_caliber_id || salida.caliber_id || (salida.picks || []).some((pick) => pick.source_caliber_id || pick.short || String(pick.pick_kg).trim() || String(pick.found_kg).trim()) || String(salida.boxes).trim() || String(salida.gross).trim() || String(salida.orderedNet).trim())
        .map((salida) => ({
          caliberId: salida.customer_caliber_id ? '' : salida.caliber_id,
          customerCaliberId: salida.customer_caliber_id,
          orderedNetKg: salida.orderedNet,
          boxCount: salida.boxes,
          grossKg: salida.gross,
          picks: (salida.picks || [])
            .filter((pick) => pick.source_caliber_id)
            .map((pick) => ({
              caliberId: pick.source_caliber_id,
              pickKg: pick.plan && !pick.plan.error && pick.plan.picked > 0
                ? (pick.plan.picked / 100).toFixed(2)
                : (pick.pick_all ? '' : pick.pick_kg),
              short: pick.short === true,
              foundKg: pick.short ? pick.found_kg : '',
            })),
        })),
    };
  }

  async function handleSave() {
    if (!responsibleWorkerId) {
      setPanelError('Seleccione el responsable.');
      return;
    }
    setSaving(true);
    setPanelError('');
    setPanelNotice('');
    try {
      await saveFruitPickList(payload(true), pick?.id);
      setOpen(false);
      await refresh();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo guardar el avance.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClose(approve) {
    if (!responsibleWorkerId) {
      setPanelError('Seleccione el responsable.');
      return;
    }
    setSaving(true);
    setPanelError('');
    setPanelNotice('');
    try {
      const saved = await saveFruitPickList(payload(false), pick?.id);
      const closed = await closeFruitPickList(saved.id, approve);
      applyOpened(closed, customers);
      printGeneralLabel(closed);
      await refresh();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo cerrar el alistado.');
    } finally {
      setSaving(false);
    }
  }

  function applyOpened(detail, customerList = customers) {
    const customer = customerList.find((row) => row.id === detail.customer_id);
    setPick(detail);
    setResponsibleWorkerId(detail.responsible_worker_id || '');
    setCustomerId(detail.customer_id);
    setCustomerQuery(detail.customer_name);
    setRequiresInvoice(detail.requires_electronic_invoice !== false);
    loadSalesCalibers(detail.customer_id);
    setOrderOn(detail.purchase_order_on || '');
    setOrderNumber(detail.purchase_order_number || '');
    setBoxNet(readBoxNet(customer?.box_net_kg) || readBoxNet(detail.box_net_kg));
    setSalidas(salidasFromDetail(detail));
    setPanelError('');
    setPanelNotice('');
    setOpen(true);
  }

  async function handleGeneralLabel(row) {
    const current = row?.id ? row : pick;
    if (!current?.id) return;
    setSaving(true);
    setPanelError('');
    setError('');
    try {
      const detail = current.packs ? current : await getFruitPickList(current.id);
      if (!printGeneralLabel(detail)) {
        const message = 'Este alistado todavía no tiene cajas ni peso bruto para la etiqueta.';
        if (pick?.id === current.id) setPanelError(message);
        else setError(message);
      }
    } catch (err) {
      const message = err?.message || 'No se pudo imprimir la etiqueta.';
      if (pick?.id === current.id) setPanelError(message);
      else setError(message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row) {
    const current = row?.id ? row : pick;
    if (!current?.id) {
      setOpen(false);
      return;
    }
    const progress = current.status !== 'ready';
    const message = progress
      ? 'Se anula este avance. La fruta sigue en bodega.'
      : 'Se anula el alistado. Si ya estaba listo, los kilos vuelven al inventario en cajas fuera de cámara.';
    if (!window.confirm(message)) return;
    setSaving(true);
    setPanelError('');
    setError('');
    try {
      await voidFruitPickList(current.id);
      if (!pick || pick.id === current.id) {
        setOpen(false);
        setPick(null);
      }
      await refresh();
    } catch (err) {
      const text = err?.message || 'No se pudo anular el alistado.';
      if (pick?.id === current.id) setPanelError(text);
      else setError(text);
    } finally {
      setSaving(false);
    }
  }

  async function handleReopen(row) {
    if (!window.confirm('Los kilos vuelven al inventario, en cajas fuera de cámara, para corregir el alistado.')) return;
    setSaving(true);
    setError('');
    try {
      const opened = await reopenFruitPickList(row.id);
      const list = await listAllCustomers({ status: 'active' }).catch(() => customers);
      const customerList = Array.isArray(list) ? list : customers;
      setCustomers(customerList);
      applyOpened(opened, customerList);
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo editar el alistado.');
    } finally {
      setSaving(false);
    }
  }

  const voided = pick?.status === 'voided';
  const ready = pick?.status === 'ready';
  const generalTotals = pick ? summarizeReady(pick) : null;
  const canPrintGeneral = Boolean(!voided && generalTotals && generalTotals.boxes >= 1 && generalTotals.gross > 0);
  const editable = !readOnly && (!pick || (pick.status !== 'ready' && pick.status !== 'voided'));
  const sourceList = pick?.sources || sources;
  const deliveryOptions = useMemo(() => {
    const map = new Map();
    salesCalibers.forEach((row) => {
      const key = fold(row.name);
      if (!key || map.has(key)) return;
      map.set(key, { id: row.id, label: row.name, name: row.name, legacy: false });
    });
    salidas.forEach((salida) => {
      const key = fold(salida.caliber_name);
      if (!key || map.has(key)) return;
      if (salida.customer_caliber_id) {
        map.set(key, { id: salida.customer_caliber_id, label: salida.caliber_name, name: salida.caliber_name, legacy: false });
      } else if (salida.caliber_id) {
        map.set(key, { id: salida.caliber_id, label: salida.caliber_name, name: salida.caliber_name, legacy: true });
      }
    });
    return [...map.values()].sort((a, b) => caliberRank(a.name) - caliberRank(b.name) || a.name.localeCompare(b.name, 'es'));
  }, [salesCalibers, salidas]);
  const planned = useMemo(() => planSalidas(salidas, sourceList), [salidas, sourceList]);

  function patchPick(salidaIndex, pickIndex, recipe) {
    setSalidas((current) => current.map((salida, index) => {
      if (index !== salidaIndex) return salida;
      const picks = (salida.picks || [emptyPick()]).map((pick, i) => (i === pickIndex ? recipe(pick) : pick));
      return syncSalida({ ...salida, picks });
    }));
  }

  function inventoryOptions(salidaIndex, pickIndex) {
    const salida = planned[salidaIndex];
    const used = new Set((salida?.picks || []).filter((_, index) => index !== pickIndex).map((pick) => pick.source_caliber_id).filter(Boolean));
    const totals = caliberStock(sourceList);
    const reserved = new Map();
    planned.forEach((row, sIndex) => {
      (row.picks || []).forEach((item, pIndex) => {
        if ((sIndex === salidaIndex && pIndex === pickIndex) || !item.source_caliber_id) return;
        reserved.set(item.source_caliber_id, (reserved.get(item.source_caliber_id) || 0) + (item.plan?.reserved || 0));
      });
    });
    const map = new Map();
    sourceList.forEach((row) => {
      if (!row.caliber_id || used.has(row.caliber_id) || map.has(row.caliber_id)) return;
      const total = Math.max(0, (totals.get(row.caliber_id) || 0) - (reserved.get(row.caliber_id) || 0));
      if (total <= 0) return;
      map.set(row.caliber_id, {
        id: row.caliber_id,
        name: row.caliber_name,
        label: row.caliber_name,
        total,
      });
    });
    const pick = salida?.picks?.[pickIndex];
    if (pick?.source_caliber_id && !map.has(pick.source_caliber_id)) {
      map.set(pick.source_caliber_id, {
        id: pick.source_caliber_id,
        name: pick.source_caliber_name,
        label: pick.source_caliber_name,
        total: 0,
      });
    }
    return [...map.values()]
      .map((row) => ({ ...row, hint: `${formatKg(row.total)} kg` }))
      .sort((a, b) => caliberRank(a.name) - caliberRank(b.name) || a.name.localeCompare(b.name, 'es'));
  }

  function selectInventoryCaliber(salidaIndex, pickIndex, option) {
    patchPick(salidaIndex, pickIndex, (pick) => ({
      ...pick,
      source_caliber_id: option?.id || '',
      source_caliber_name: option?.name || '',
      pick_all: false,
      pick_kg: '',
      short: false,
      found_kg: '',
      short_kg: '',
      takes: [],
    }));
  }

  function applyPickAll(salidaIndex, pickIndex, checked) {
    patchPick(salidaIndex, pickIndex, (pick) => ({
      ...pick,
      pick_all: checked,
      pick_kg: '',
    }));
  }

  function addInventoryCaliber(salidaIndex) {
    setSalidas((current) => current.map((salida, index) => (
      index === salidaIndex ? syncSalida({ ...salida, picks: [...(salida.picks || []), emptyPick()] }) : salida
    )));
  }

  function removeInventoryCaliber(salidaIndex, pickIndex) {
    setSalidas((current) => current.map((salida, index) => {
      if (index !== salidaIndex) return salida;
      const picks = (salida.picks || []).filter((_, i) => i !== pickIndex);
      return syncSalida({ ...salida, picks: picks.length ? picks : [emptyPick()] });
    }));
  }
  function selectDelivery(index, option) {
    updateSalida(index, {
      caliber_id: option?.legacy ? (option.id || '') : '',
      customer_caliber_id: option?.legacy ? '' : (option?.id || ''),
      caliber_name: option?.name || '',
    });
  }

  const legacyView = (ready || voided) && !(pick?.packs || []).length;
  const activeSalidas = planned.filter((salida) => (
    salida.customer_caliber_id || salida.caliber_id || (salida.picks || []).some((pick) => pick.source_caliber_id)
  ));
  const salidasMatch = activeSalidas.length > 0 && activeSalidas.every((salida) => {
    const math = packMath(salida);
    return math && salidaPicked(salida) === math.fruit;
  });
  const previewShrink = editable && salidasMatch
    && activeSalidas.some((salida) => salidaShort(salida) > 0);
  const totals = ready || voided ? summarizeReady(pick) : summarizeSalidas(planned);

  async function exportExcel() {
    const listed = await fetchAllPaginatedRows((pageInfo) => listFruitPickLists({
      ...pageInfo,
      number: filters.number.trim(),
      from: filters.from,
      to: filters.to,
      customer_id: filters.customer,
      status: filters.status,
      responsible: filters.responsible.trim(),
    }));
    if (!listed.length) throw new Error('No hay alistados con los filtros actuales.');
    return exportTableToExcel({
      filename: 'alistados',
      sheets: [{
        name: 'Alistados',
        columns: [
          { header: 'Alistado', value: (row) => row.pick_number || '' },
          { header: 'Fecha', value: (row) => row.prepared_on || '' },
          { header: 'Cliente', value: (row) => row.customer_name || '' },
          { header: 'Orden', value: (row) => row.purchase_order_number || '' },
          { header: 'Fecha de la orden', value: (row) => row.purchase_order_on || '' },
          { header: 'Responsable', value: (row) => row.responsible_name || '' },
          { header: 'Estado', value: (row) => `${STATUS_LABEL[row.status] || row.status || ''}${row.invoiced ? ' · Facturado' : ''}` },
        ],
        rows: listed,
      }],
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Alistado de fruta</h3>
          <p className="text-sm text-slate-600">
            Los kilos que se sacan del inventario tienen que sumar el peso bruto menos el peso de las cajas. La fruta sale del lote que entró primero. Si en cámara hay menos, esa merma se reparte entre los lotes del calibre según los kilos de cada uno.
            {plant ? ' Usted envía el alistado a aprobación. El administrador lo deja listo.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canApprove ? <ExportExcelButton onExport={exportExcel} disabled={loading} /> : null}
          {readOnly ? null : (
            <button type="button" onClick={startNew} className={PRIMARY_BUTTON_CLASS}>Nuevo alistado</button>
          )}
        </div>
      </header>
      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
      <div className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <h4 className="text-sm font-semibold text-slate-800">Alistados</h4>
          {filtersActive ? (
            <button type="button" onClick={() => { setPage(0); setFilters(EMPTY_FILTERS); }} className="text-sm font-medium text-lime-800">
              Limpiar filtros
            </button>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Número</span>
            <input value={filters.number} onChange={(e) => setFilter('number', e.target.value)} placeholder="Escriba el número" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Desde</span>
            <input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Hasta</span>
            <input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Cliente</span>
            <select value={filters.customer} onChange={(e) => setFilter('customer', e.target.value)} className={INPUT_CLASS}>
              <option value="">Todos</option>
              {customers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Responsable</span>
            <input value={filters.responsible} onChange={(e) => setFilter('responsible', e.target.value)} placeholder="Escriba el responsable" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Estado</span>
            <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)} className={INPUT_CLASS}>
              <option value="">Todos</option>
              {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Alistado</th>
              <th className="px-3 py-2 font-medium">Fecha</th>
              <th className="px-3 py-2 font-medium">Cliente</th>
              <th className="px-3 py-2 font-medium">Responsable</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="px-3 py-4 text-slate-500">Cargando...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={6} className="px-3 py-4 text-slate-500">{filtersActive ? 'Ningún alistado coincide con los filtros.' : 'Todavía no hay alistados.'}</td></tr>
            ) : rows.map((row) => {
              const orderLabel = [row.purchase_order_number, row.purchase_order_on ? formatDate(row.purchase_order_on) : ''].filter(Boolean).join(' · ');
              return (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="px-3 py-2 font-medium">{row.pick_number}</td>
                <td className="px-3 py-2">{formatDate(row.prepared_on)}</td>
                <td className="px-3 py-2">
                  <div>{row.customer_name}</div>
                  {orderLabel ? <div className="text-xs text-slate-500">Orden {orderLabel}</div> : null}
                </td>
                <td className="px-3 py-2">{row.responsible_name || '—'}</td>
                <td className="px-3 py-2">{STATUS_LABEL[row.status] || row.status}{row.invoiced ? ' · Facturado' : ''}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => openPick(row)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Ver</button>
                    {row.status !== 'voided' && !readOnly ? (
                      <button type="button" onClick={() => handleGeneralLabel(row)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Etiqueta</button>
                    ) : null}
                    {canApprove && (row.status === 'draft' || row.status === 'pending_approval') ? (
                      <button type="button" onClick={() => handleDelete(row)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Anular avance</button>
                    ) : null}
                    {canApprove && row.status === 'ready' && !row.invoiced ? (
                      <button type="button" onClick={() => handleReopen(row)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Editar</button>
                    ) : null}
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ListPager page={page} pageSize={50} total={pickTotal} onPage={setPage} />

      {open ? (
        <SidePanel
          title={pick ? `Alistado ${pick.pick_number}` : 'Nuevo alistado'}
          status={pick?.status || 'draft'}
          onClose={() => setOpen(false)}
          footer={(
            <div className="space-y-3">
              <SummaryBar totals={totals} approved={ready} />
              {pick?.invoiced ? <p className="text-sm text-slate-600">Este alistado ya está facturado.</p> : null}
              {panelNotice ? <p className="text-sm text-lime-800">{panelNotice}</p> : null}
              {panelError ? <p className="text-sm text-rose-800">{panelError}</p> : null}
              <div className="flex flex-wrap gap-2">
                {editable ? (
                  <button type="button" onClick={handleSave} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Guardar avance</button>
                ) : null}
                {plant && editable ? (
                  <button type="button" onClick={() => handleClose(false)} disabled={saving || !salidasMatch} className={PRIMARY_BUTTON_CLASS}>
                    Enviar a aprobación
                  </button>
                ) : null}
                {!plant && editable && previewShrink ? (
                  <button type="button" onClick={() => handleClose(true)} disabled={saving || readOnly || !salidasMatch} className={PRIMARY_BUTTON_CLASS}>
                    Aprobar merma y cerrar
                  </button>
                ) : null}
                {!plant && editable && !previewShrink ? (
                  <button type="button" onClick={() => handleClose(false)} disabled={saving || readOnly || !salidasMatch} className={PRIMARY_BUTTON_CLASS}>
                    Finalizar alistado
                  </button>
                ) : null}
                {canPrintGeneral && !readOnly ? (
                  <button type="button" onClick={() => handleGeneralLabel(pick)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>
                    Imprimir etiqueta
                  </button>
                ) : null}
                {ready && canApprove && !pick.invoiced ? (
                  <button type="button" onClick={() => handleReopen(pick)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Editar</button>
                ) : null}
                {pick && !voided && canApprove && !pick.invoiced ? (
                  <button type="button" onClick={() => handleDelete(pick)} disabled={saving} className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm text-rose-800">
                    {ready ? 'Anular' : 'Anular avance'}
                  </button>
                ) : null}
              </div>
            </div>
          )}
        >
          <div className="space-y-4">
            <label className="block max-w-md text-sm font-semibold text-slate-800">
              Responsable *
              <select
                value={responsibleWorkerId}
                disabled={!editable}
                onChange={(event) => setResponsibleWorkerId(event.target.value)}
                className={`${INPUT_CLASS} mt-1 font-normal`}
              >
                <option value="">Seleccione</option>
                {workers.filter((worker) => hasJobPosition(worker, 'Alistado de Fruta')).map((worker) => (
                  <option key={worker.id} value={worker.id}>{workerName(worker)}</option>
                ))}
                {responsibleWorkerId && !workers.some((worker) => worker.id === responsibleWorkerId && hasJobPosition(worker, 'Alistado de Fruta')) ? (
                  <option value={responsibleWorkerId}>{pick?.responsible_name || 'Responsable guardado'}</option>
                ) : null}
              </select>
              <span className="mt-1 block text-xs font-normal text-slate-500">Solo trabajadores con el puesto Alistado de Fruta.</span>
            </label>
            <div className="grid gap-3 md:grid-cols-[minmax(16rem,24rem)_11rem_12rem] md:items-end">
              <div ref={customerBoxRef} className="relative">
                <label className="block text-sm font-semibold text-slate-800">
                  Cliente
                  <input
                    value={customerQuery}
                    disabled={!editable}
                    onChange={(event) => {
                      setCustomerQuery(event.target.value);
                      setCustomerId('');
                      setRequiresInvoice(true);
                      setSalesCalibers([]);
                      setBoxNet(null);
                      setCustomerOpen(true);
                    }}
                    onFocus={() => {
                      setCustomerOpen(true);
                      listAllCustomers({ status: 'active' })
                        .then((data) => setCustomers(Array.isArray(data) ? data : []))
                        .catch(() => {});
                    }}
                    className={`${INPUT_CLASS} mt-1 font-normal`}
                    placeholder="Busque por nombre"
                  />
                </label>
                {customerOpen && editable ? (
                  <ul className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow">
                    {customerMatches.length === 0 ? (
                      <li className="px-3 py-2 text-sm text-slate-500">No hay clientes.</li>
                    ) : customerMatches.map((row) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-lime-50"
                          onClick={() => chooseCustomer(row)}
                        >
                          {row.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <label className="block text-sm font-semibold text-slate-800">
                Fecha de la orden
                <input
                  type="date"
                  value={orderOn}
                  disabled={!editable}
                  onChange={(event) => setOrderOn(event.target.value)}
                  className={`${INPUT_CLASS} mt-1 font-normal`}
                />
              </label>
              <label className="block text-sm font-semibold text-slate-800">
                Consecutivo
                <input
                  value={orderNumber}
                  disabled={!editable}
                  maxLength={40}
                  onChange={(event) => setOrderNumber(event.target.value)}
                  className={`${INPUT_CLASS} mt-1 font-normal`}
                  placeholder="Opcional"
                />
              </label>
            </div>
            <p className="text-sm text-slate-600">La fecha y el consecutivo son de la orden de compra del cliente. Puede dejarlos en blanco.</p>
            {customerId && requiresInvoice === false ? (
              <p className="text-sm text-slate-700">
                Este cliente no requiere factura electrónica. El alistado y la venta no llevan IVA. Solo se emite el tiquete.
              </p>
            ) : null}
            {customerId && boxNet ? (
              <p className="text-sm text-slate-600">
                Cajas de {boxNet} kg netos. Cada caja se llena con {boxNet === 10 ? '11,50' : '16,50'} kg: {boxNet} kg de fruta y 1,50 kg de la caja.
              </p>
            ) : null}
            {customerId && !boxNet ? (
              <p className="text-sm text-slate-600">
                Venta a granel. Indique las cajas y el peso bruto de cada salida. No se asume un llenado de 11,5 kg ni de 16,5 kg.
              </p>
            ) : null}

            {legacyView ? (
              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-800">Detalle de frutas</h4>
                <div className="rounded-xl border border-slate-200">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-100 text-left text-slate-700">
                      <tr>
                        <th className="px-3 py-2 font-medium">Calibre</th>
                        <th className="px-2 py-2 font-medium">Asociado</th>
                        <th className="px-2 py-2 font-medium">Lote</th>
                        <th className="px-2 py-2 font-medium">Kg a alistar</th>
                        <th className="px-2 py-2 font-medium">Cajas</th>
                        <th className="px-2 py-2 font-medium">Peso bruto</th>
                        <th className="px-3 py-2 text-right font-medium">Peso neto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pick.lines.map((line) => (
                        <tr key={line.id} className="border-t border-slate-200 bg-white">
                          <td className="px-3 py-2 font-medium">{line.caliber_name}</td>
                          <td className="px-2 py-2">{line.associate_name}</td>
                          <td className="px-2 py-2">{line.lot_number}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{formatKg(toCents(line.book_kg))}</td>
                          <td className="px-2 py-2 tabular-nums">{line.box_count}</td>
                          <td className="px-2 py-2 tabular-nums">{formatKg(toCents(line.gross_kg))}</td>
                          <td className="px-3 py-2 text-right font-medium tabular-nums">{formatKg(toCents(line.net_kg))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : editable ? (
              <div className="space-y-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-800">Salidas</h4>
                  <p className="text-sm text-slate-600">Elija el calibre del inventario e indique cuántos kilos se alistan. La suma de esos kilos tiene que ser igual al bruto menos el peso de las cajas. Si en cámara hay menos, lo que falta se reparte entre los lotes de ese calibre según los kilos de cada uno.</p>
                </div>
                {planned.map((salida, salidaIndex) => {
                  const math = packMath(salida);
                  const boxCount = Number(String(salida.boxes ?? '').trim());
                  const tare = Number.isInteger(boxCount) && boxCount >= 1 ? boxCount * 150 : null;
                  const gapView = orderGapView(math?.net, salida.orderedNet);
                  const suggested = suggestedGross(salida.boxes, boxNet);
                  const cellInput = 'h-8 w-full rounded border border-slate-300 bg-white px-2 text-right text-sm tabular-nums text-slate-800 disabled:bg-slate-50';
                  return (
                    <section key={salida.key} className="space-y-3 rounded-xl border border-slate-200 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <h5 className="text-sm font-semibold text-slate-800">Salida {salidaIndex + 1}</h5>
                        {salidas.length > 1 ? (
                          <button type="button" onClick={() => setSalidas((current) => current.filter((_, index) => index !== salidaIndex))} className="text-sm font-medium text-rose-700 hover:underline">Quitar salida</button>
                        ) : null}
                      </div>
                      <div className="overflow-x-auto rounded-lg border border-slate-200">
                        <table className="w-full min-w-[64rem] border-collapse text-sm">
                          <thead className="bg-slate-100 text-slate-600">
                            <tr>
                              <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-medium">Calibre que se entrega</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Neto solicitado</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Cajas</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Peso bruto</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Peso de las cajas</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Peso neto</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Contra el pedido</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr className="bg-white">
                              <td className="min-w-52 px-2 py-2 align-middle">
                                <SearchField
                                  value={salida.caliber_name}
                                  placeholder={customerId ? 'Busque el calibre del cliente' : 'Primero elija el cliente'}
                                  ariaLabel={`Calibre de la salida ${salidaIndex + 1}`}
                                  options={deliveryOptions}
                                  onPick={(option) => selectDelivery(salidaIndex, option)}
                                />
                                {customerId && salesCalibers.length === 0 ? (
                                  <p className="mt-1 text-xs text-amber-800">
                                    {plant
                                      ? 'Este cliente no tiene calibres de venta.'
                                      : 'Este cliente no tiene calibres de venta. Defínalos en su ficha.'}
                                  </p>
                                ) : null}
                              </td>
                              <td className="w-36 px-2 py-2 align-middle">
                                <input id={`salida-${salida.key}-ordered`} value={salida.orderedNet} aria-label={`Neto solicitado de la salida ${salidaIndex + 1}`} onChange={(event) => updateSalida(salidaIndex, { orderedNet: event.target.value })} className={cellInput} inputMode="decimal" />
                              </td>
                              <td className="w-24 px-2 py-2 align-middle">
                                <input id={`salida-${salida.key}-boxes`} value={salida.boxes} aria-label={`Cajas de la salida ${salidaIndex + 1}`} onChange={(event) => updateBoxes(salidaIndex, event.target.value)} className={cellInput} inputMode="numeric" />
                              </td>
                              <td className="w-36 px-2 py-2 align-middle">
                                <input id={`salida-${salida.key}-gross`} value={salida.gross} aria-label={`Peso bruto de la salida ${salidaIndex + 1}`} onChange={(event) => updateSalida(salidaIndex, { gross: event.target.value })} className={cellInput} inputMode="decimal" />
                                {suggested ? <p className="mt-1 text-right text-xs font-normal text-slate-500">Llenado {suggested}</p> : null}
                              </td>
                              <td className="whitespace-nowrap px-2 py-2 text-right align-middle text-sm font-semibold tabular-nums">{tare == null ? '—' : formatKg(tare)}</td>
                              <td className="whitespace-nowrap px-2 py-2 text-right align-middle text-sm font-semibold tabular-nums">{math?.net > 0 ? formatKg(math.net) : '—'}</td>
                              <td className={`whitespace-nowrap px-2 py-2 text-right align-middle text-sm font-semibold tabular-nums ${gapView.tone}`}>{gapView.text}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      {(() => {
                        const pickedTotal = salidaPicked(salida);
                        const fruit = math?.fruit ?? null;
                        const fruitGap = fruit == null ? null : pickedTotal - fruit;
                        const fruitText = fruit == null
                          ? 'Indique las cajas y el peso bruto. Los kilos a alistar deben sumar el bruto menos el peso de las cajas.'
                          : fruitGap === 0
                            ? `Coincide con la salida: ${formatKg(fruit)} kg.`
                            : fruitGap < 0
                              ? `Deben salir ${formatKg(fruit)} kg. Faltan ${formatKg(-fruitGap)}.`
                              : `Deben salir ${formatKg(fruit)} kg. Sobran ${formatKg(fruitGap)}.`;
                        return (
                      <div className="overflow-x-auto rounded-lg border border-slate-200">
                        <table className="w-full min-w-[64rem] border-collapse text-sm">
                          <thead className="bg-slate-100 text-slate-600">
                            <tr>
                              <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-medium">Calibre en inventario</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Disponible</th>
                              <th className="whitespace-nowrap px-2 py-2 text-center text-xs font-medium">Hay menos</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Kilos que hay</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">A alistar</th>
                              <th className="w-24 whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Acción</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(salida.picks || [emptyPick()]).map((pick, pickIndex) => {
                              const plan = pick.plan || { available: 0, ceiling: 0, short: 0, picked: 0, error: '' };
                              const caliberOptions = inventoryOptions(salidaIndex, pickIndex);
                              const pickReady = Boolean(pick.source_caliber_id) && plan.available > 0 && !(pick.short && plan.error);
                              const rowNote = plan.error === 'missing'
                                ? 'Indique los kilos que hay. Puede ser cero.'
                                : plan.error === 'range'
                                  ? 'Supera lo registrado.'
                                  : plan.error === 'over'
                                    ? `Puede alistar hasta ${formatKg(plan.ceiling)}.`
                                    : plan.error === 'pick'
                                      ? 'Los kilos no son válidos.'
                                      : plan.short > 0
                                        ? `Faltan ${formatKg(plan.short)}. Quedan como merma.`
                                        : '';
                              return (
                                <tr key={pick.key} className="border-t border-slate-200 bg-white">
                                  <td className="min-w-56 px-2 py-2 align-middle">
                                    <SearchField
                                      value={pick.source_caliber_name}
                                      placeholder="Busque el calibre"
                                      ariaLabel={`Calibre en inventario ${pickIndex + 1} de la salida ${salidaIndex + 1}`}
                                      options={caliberOptions}
                                      onPick={(option) => selectInventoryCaliber(salidaIndex, pickIndex, option)}
                                    />
                                    {rowNote ? <p className={`mt-1 text-xs ${plan.error ? 'text-rose-700' : 'text-slate-500'}`}>{rowNote}</p> : null}
                                  </td>
                                  <td className="whitespace-nowrap px-2 py-2 text-right align-middle font-semibold tabular-nums">
                                    {pick.source_caliber_id ? formatKg(plan.available) : '—'}
                                  </td>
                                  <td className="px-2 py-2 text-center align-middle">
                                    <input
                                      type="checkbox"
                                      checked={pick.short === true}
                                      disabled={!pick.source_caliber_id}
                                      aria-label={`Hay menos del calibre ${pickIndex + 1}`}
                                      onChange={(event) => patchPick(salidaIndex, pickIndex, (current) => ({
                                        ...current,
                                        short: event.target.checked,
                                        found_kg: '',
                                        short_kg: '',
                                      }))}
                                    />
                                  </td>
                                  <td className="w-36 px-2 py-2 align-middle">
                                    <input
                                      value={pick.short ? pick.found_kg : (pick.source_caliber_id ? formatKg(plan.available) : '')}
                                      disabled={!pick.source_caliber_id || !pick.short}
                                      aria-label={`Kilos que hay del calibre ${pickIndex + 1}`}
                                      placeholder="0,00"
                                      onChange={(event) => patchPick(salidaIndex, pickIndex, (current) => ({
                                        ...current,
                                        short: true,
                                        found_kg: event.target.value,
                                        short_kg: '',
                                      }))}
                                      className={cellInput}
                                      inputMode="decimal"
                                    />
                                  </td>
                                  <td className="w-52 px-2 py-2 align-middle">
                                    <div className="flex items-center justify-end gap-3">
                                      <label className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                                        <input
                                          type="checkbox"
                                          checked={pick.pick_all === true}
                                          disabled={!pickReady}
                                          onChange={(event) => applyPickAll(salidaIndex, pickIndex, event.target.checked)}
                                        />
                                        Todo
                                      </label>
                                      <input
                                        value={pick.pick_all && pickReady ? formatKg(plan.ceiling) : pick.pick_kg}
                                        disabled={!pick.source_caliber_id || pick.pick_all || (pick.short && Boolean(plan.error))}
                                        aria-label={`Kilos a alistar del calibre ${pickIndex + 1}`}
                                        onChange={(event) => patchPick(salidaIndex, pickIndex, (current) => ({ ...current, pick_all: false, pick_kg: event.target.value }))}
                                        className={`${cellInput} max-w-32`}
                                        inputMode="decimal"
                                      />
                                    </div>
                                  </td>
                                  <td className="px-2 py-2 text-right align-middle">
                                    {(salida.picks || []).length > 1 ? (
                                      <button type="button" onClick={() => removeInventoryCaliber(salidaIndex, pickIndex)} className="text-sm font-medium text-rose-700 hover:underline">Quitar</button>
                                    ) : null}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="border-t border-slate-300 bg-slate-50">
                              <td className="px-2 py-2 text-left text-xs font-medium text-slate-600" colSpan={4}>Suma a alistar · bruto menos peso de las cajas</td>
                              <td className={`px-2 py-2 text-right text-sm font-semibold tabular-nums ${fruitGap === 0 ? 'text-lime-800' : 'text-amber-800'}`} colSpan={2}>
                                {formatKg(pickedTotal)} · {fruitText}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                        );
                      })()}
                      <button type="button" onClick={() => addInventoryCaliber(salidaIndex)} className={OUTLINE_BUTTON_CLASS}>
                        Agregar calibre
                      </button>
                    </section>
                  );
                })}
                <button type="button" onClick={() => setSalidas((current) => [...current, emptySalida()])} className={OUTLINE_BUTTON_CLASS}>
                  Agregar salida
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-slate-800">Salidas</h4>
                {salidaViews(pick).length === 0 ? (
                  <p className="text-sm text-slate-500">Este alistado todavía no tiene salidas.</p>
                ) : salidaViews(pick).map((view, salidaIndex) => {
                  const gapView = orderGapView(toCents(view.net_kg), view.ordered_net_kg);
                  const tare = toCents(view.tare_kg);
                  return (
                  <section key={view.key} className="space-y-3 rounded-xl border border-slate-200 p-3">
                    <h5 className="text-sm font-semibold text-slate-800">Salida {salidaIndex + 1} · {view.caliber_name}</h5>
                    {Number(view.box_count) > 0 ? (
                      <div className="overflow-x-auto rounded-lg border border-slate-200">
                        <table className="w-full min-w-[64rem] border-collapse text-sm">
                          <thead className="bg-slate-100 text-slate-600">
                            <tr>
                              <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-medium">Calibre que se entrega</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Neto solicitado</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Cajas</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Peso bruto</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Peso de las cajas</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Peso neto</th>
                              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">Contra el pedido</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr className="bg-white">
                              <td className="whitespace-nowrap px-2 py-2 text-left font-medium">{view.caliber_name}</td>
                              <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">{view.ordered_net_kg ? formatKg(toCents(view.ordered_net_kg)) : '—'}</td>
                              <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">{view.box_count}</td>
                              <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">{formatKg(toCents(view.gross_kg))}</td>
                              <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">{tare == null ? '—' : formatKg(tare)}</td>
                              <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">{formatKg(toCents(view.net_kg))}</td>
                              <td className={`whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums ${gapView.tone}`}>{gapView.text}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-600">Falta indicar las cajas y el peso bruto.</p>
                    )}
                    <div className="space-y-1">
                      <p className="text-xs text-slate-500">La fruta salió del lote más antiguo. La merma por menos existencia se repartió entre los lotes del calibre según sus kilos.</p>
                      <div className="rounded-xl border border-slate-200">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-100 text-slate-600">
                          <tr>
                            <th className="px-3 py-2 text-left text-xs font-medium">Lote</th>
                            <th className="px-2 py-2 text-left text-xs font-medium">Calibre en inventario</th>
                            <th className="px-3 py-2 text-right text-xs font-medium">Kg apartados</th>
                          </tr>
                        </thead>
                        <tbody>
                          {view.takes.map((take) => {
                            const count = toCents(take.count_shrink_kg) || 0;
                            return (
                            <tr key={take.id} className="border-t border-slate-200 bg-white">
                              <td className="px-3 py-2">{take.lot_number}</td>
                              <td className="px-2 py-2">{take.caliber_name}</td>
                              <td className="px-3 py-2 text-right tabular-nums">
                                {formatKg(toCents(take.book_kg))}
                                {count > 0 ? <div className="text-xs text-amber-800">{formatKg(count)} de merma</div> : null}
                              </td>
                            </tr>
                            );
                          })}
                          <tr className="border-t border-slate-300 bg-slate-50">
                            <td className="px-3 py-2 text-xs font-medium text-slate-600" colSpan={2}>Suma de los lotes</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatKg(view.takes.reduce((sum, take) => sum + (toCents(take.book_kg) || 0), 0))}</td>
                          </tr>
                        </tbody>
                      </table>
                      </div>
                    </div>
                  </section>
                  );
                })}
              </div>
            )}
          </div>
        </SidePanel>
      ) : null}
    </section>
  );
}
