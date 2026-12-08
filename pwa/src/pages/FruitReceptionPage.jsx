import { useEffect, useMemo, useRef, useState } from 'react';
import { listFruitTypes } from '../services/fruitTypes.js';
import { createAssociate, listAllAssociates } from '../services/associates.js';
import { listAllWorkers } from '../services/workers.js';
import { createFruitReception, listFruitReceptions, updateFruitReception, voidFruitReception } from '../services/fruitReceptions.js';
import { isNetworkFailure } from '../services/api.js';
import { listReceptionDrafts, removeReceptionDraft, saveReceptionDraft } from '../offline/receptionDraftStore.js';
import { isBoardMember, isPlantRole, isTenantAdmin } from '../layouts/dashboardMenuData.js';
import ListPager from '../components/ListPager.jsx';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { exportTableToExcel, fetchAllPaginatedRows } from '../utils/tableExport.js';
import { useOnlineStatus } from '../hooks/useOnlineStatus.js';

const STATUS_LABEL = {
  sin_clasificar: 'Sin clasificar',
  clasificado: 'Clasificado',
  anulado: 'Anulado',
  pendiente: 'Pendiente de enviar',
};

function costaRicaStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Costa_Rica',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${hour}:${get('minute')}`,
  };
}

function cents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function money(centsValue) {
  const whole = Math.floor(Math.abs(centsValue) / 100);
  const frac = String(Math.abs(centsValue) % 100).padStart(2, '0');
  return `${centsValue < 0 ? '-' : ''}${whole}.${frac}`;
}

function isWeightMode(mode) {
  return mode === 'calibers' || mode === 'kilos';
}

const RECEPTION_POSITION_NAME = 'recepción de fruta';

function workerPositions(worker) {
  const raw = worker?.positions;
  if (Array.isArray(raw)) return raw;
  return [];
}

function isReceptionWorker(worker) {
  return workerPositions(worker).some(
    (position) => String(position?.name || '').trim().toLowerCase() === RECEPTION_POSITION_NAME
  );
}

function unitWord(mode) {
  if (mode === 'units') return 'unidades';
  if (mode === 'boxes') return 'cajas';
  return 'kg';
}

function boxOwnerLabel(value) {
  if (value === 'asociacion') return 'Asociación';
  if (value === 'asociado') return 'Asociado';
  return '—';
}

function quantityText(row) {
  const unit = unitWord(row.storage_mode);
  return `${row.received_kg} ${unit}`;
}

const LOGO_SRC = '/images/FONDO%20BLANCO%201.png';
const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-40';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const EMPTY_FILTERS = {
  date: '',
  code: '',
  fruit: '',
  associate: '',
  responsible: '',
  status: '',
};

function fold(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function associateName(associate) {
  return associate?.display_name || associate?.full_name || associate?.legal_name || '';
}

function associateIdNumber(associate) {
  return associate?.national_id || associate?.legal_id || '';
}

function nextLocalNumber(drafts, date, time) {
  const base = `TMP${String(date || '').replace(/-/g, '')}${String(time || '').replace(':', '')}`;
  const used = new Set(drafts.map((draft) => draft.row?.lot_number));
  if (base && !used.has(base)) return base;
  for (let n = 1; n < 50; n += 1) {
    const code = `${base}-${n}`;
    if (!used.has(code)) return code;
  }
  return `${base}-${Date.now()}`;
}

function draftMatches(row, filters) {
  if (filters.date && row.received_date !== filters.date) return false;
  if (filters.code && !fold(row.lot_number).includes(fold(filters.code))) return false;
  if (filters.fruit && String(row.fruit_type_id) !== filters.fruit) return false;
  if (filters.associate && !fold(`${row.associate_name || ''} ${row.associate_number || ''} ${row.associate_id_number || ''}`).includes(fold(filters.associate))) return false;
  if (filters.responsible && !fold(row.responsible_name).includes(fold(filters.responsible))) return false;
  if (filters.status && filters.status !== 'pendiente') return false;
  return true;
}

function buildPendingReception({ id, localNumber, form, fruit, associate, worker, organizationName, syncError }) {
  const boxRaw = String(form.box_count || '').trim();
  if (!/^\d+$/.test(boxRaw) || Number(boxRaw) < 1 || Number(boxRaw) > 10000) {
    return { error: 'El número de cajas debe ser un entero entre 1 y 10000.' };
  }
  if (form.box_owner !== 'asociacion' && form.box_owner !== 'asociado') {
    return { error: 'Indique si las cajas son de la Asociación o del asociado.' };
  }
  const boxCount = Number(boxRaw);
  const mode = fruit?.storage_mode || '';
  const weightMode = isWeightMode(mode);
  let gross = null;
  let tare = null;
  let waste = null;
  let received = null;
  if (weightMode) {
    const grossCents = cents(form.gross_kg);
    if (grossCents == null || grossCents <= 0) {
      return { error: 'El peso bruto debe ser un número mayor que 0, con hasta 2 decimales.' };
    }
    const tareCents = boxCount * 150;
    const wasteCents = boxCount * 50;
    const net = grossCents - tareCents - wasteCents;
    if (net <= 0) {
      return { error: 'El peso neto debe ser mayor que 0. Revise el peso bruto y el número de cajas.' };
    }
    gross = money(grossCents);
    tare = money(tareCents);
    waste = money(wasteCents);
    received = money(net);
  } else if (mode === 'boxes') {
    received = money(boxCount * 100);
  } else {
    const quantity = cents(form.quantity);
    if (quantity == null || quantity <= 0) {
      return { error: 'Las unidades deben ser un número mayor que 0, con hasta 2 decimales.' };
    }
    received = money(quantity);
  }
  const payload = {
    client_request_id: id,
    fruit_type_id: form.fruit_type_id,
    associate_id: form.associate_id,
    responsible_worker_id: form.responsible_worker_id,
    received_at: `${form.received_date}T${form.received_time}`,
    box_count: form.box_count,
    box_owner: form.box_owner,
  };
  if (weightMode) payload.gross_kg = form.gross_kg;
  if (mode === 'units') payload.quantity = form.quantity;
  const row = {
    id,
    pending: true,
    can_change: true,
    lot_number: localNumber,
    received_date: form.received_date,
    received_time: form.received_time,
    fruit_type_id: fruit.id,
    fruit_name: fruit.name,
    storage_mode: mode,
    weight_mode: weightMode,
    associate_id: associate.id,
    associate_name: associateName(associate),
    associate_number: associate.associate_number || '',
    associate_id_number: associateIdNumber(associate),
    responsible_worker_id: worker.id,
    responsible_name: [worker.first_name, worker.last_name_1, worker.last_name_2].filter(Boolean).join(' '),
    organization_name: organizationName || '',
    box_count: boxCount,
    box_owner: form.box_owner,
    gross_kg: gross,
    tare_kg: tare,
    waste_kg: waste,
    received_kg: received,
    stock_status: 'pendiente',
    sync_error: syncError || '',
  };
  return { row, payload };
}

function SidePanel({ title, subtitle, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <button type="button" className="h-full flex-1 cursor-default" aria-label="Cerrar panel" onClick={onClose} />
      <aside className="flex h-full w-full max-w-lg flex-col border-l border-slate-200 bg-white">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-800">{title}</h3>
            {subtitle ? <p className="mt-1 text-sm text-slate-600">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm">Cerrar</button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </aside>
    </div>
  );
}

function formatTicketDate(value) {
  const [year, month, day] = String(value || '').split('-');
  if (!year || !month || !day) return value || '';
  return `${day}/${month}/${year}`;
}

function printReceptionElement(element, title, layout = 'ticket') {
  return new Promise((resolve) => {
    if (!element || !element.childElementCount) {
      resolve();
      return;
    }
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    doc.open();
    const base = window.location.origin;
    const safeTitle = String(title || 'Recepción de fruta').replace(/[<>]/g, '');
    const style = layout === 'label'
      ? `@page { size: 100mm 150mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { font: 16px/1.4 Arial, sans-serif; }
    .general-label {
      width: 100mm;
      min-height: 150mm;
      margin: 0;
      padding: 6mm;
      background: #fff;
      color: #000;
    }`
      : `* { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { font: 11px/1.35 Arial, sans-serif; }
    .ticket {
      width: 80mm;
      margin: 0;
      padding: 4mm;
      background: #fff;
      color: #000;
      font-size: 11px;
      line-height: 1.35;
      break-after: page;
      page-break-after: always;
    }
    .ticket:last-child { break-after: auto; page-break-after: auto; }`;
    doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><base href="${base}/"><title>${safeTitle}</title><style>
    ${style}
  </style></head><body>${element.innerHTML}</body></html>`);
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
      resolve();
    };
    win.addEventListener('afterprint', finish);
    ready.then(() => {
      win.focus();
      win.print();
    });
  });
}

function TicketLogo() {
  return (
    <img
      src={LOGO_SRC}
      alt="Asociación de Fruticultores de Llano Bonito de León Cortés"
      style={{ display: 'block', width: '100%', height: 'auto', maxHeight: '24mm', margin: '0 0 4px', objectFit: 'contain' }}
    />
  );
}

function TicketRule() {
  return <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />;
}

function TicketRow({ label, value, wide = false }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', marginTop: wide ? '1.5mm' : 0 }}>
      <span>{label}</span>
      <strong style={{ textAlign: 'right', maxWidth: wide ? '58mm' : '42mm', fontWeight: 700 }}>{value}</strong>
    </div>
  );
}

function emptyForm() {
  const now = costaRicaStamp();
  return {
    fruit_type_id: '',
    associate_id: '',
    received_date: now.date,
    received_time: now.time,
    gross_kg: '',
    quantity: '',
    box_count: '',
    box_owner: '',
    responsible_worker_id: '',
  };
}

function ReceptionDocument({ reception, printRequest, labelsOnly = false }) {
  const receiptsRef = useRef(null);
  const labelsRef = useRef(null);

  useEffect(() => {
    if (!reception || !printRequest?.kind) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const kind = printRequest.kind;
      if (cancelled) return;
      if (kind === 'receipts' || kind === 'both') {
        await printReceptionElement(receiptsRef.current, 'Recibos de recepción');
      }
      if (cancelled) return;
      if (kind === 'labels' || kind === 'both') {
        await printReceptionElement(labelsRef.current, 'Etiqueta de recepción', 'label');
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [printRequest, reception]);

  if (!reception) return null;
  const when = `${formatTicketDate(reception.received_date)} ${reception.received_time}`;
  const associate = reception.associate_id_number
    ? `${reception.associate_name} · ${reception.associate_id_number}`
    : reception.associate_name;
  const ticketStyle = {
    width: '80mm',
    boxSizing: 'border-box',
    padding: '4mm',
    background: '#fff',
    color: '#000',
    fontFamily: 'Arial, sans-serif',
    fontSize: '11px',
    lineHeight: 1.35,
  };
  const centerStyle = { margin: 0, textAlign: 'center', fontSize: '11px', lineHeight: 1.35, fontWeight: 700 };
  const labelStyle = {
    width: '100mm',
    minHeight: '150mm',
    boxSizing: 'border-box',
    padding: '6mm',
    background: '#fff',
    color: '#000',
    fontFamily: 'Arial, sans-serif',
    fontSize: '16px',
    lineHeight: 1.4,
  };

  function copy(title, signature) {
    return (
      <article className="ticket" style={ticketStyle}>
        <TicketLogo />
        <p style={{ margin: 0, textAlign: 'center', fontSize: '11px', lineHeight: 1.35 }}>{reception.organization_name}</p>
        <h2 style={centerStyle}>{title}</h2>
        <TicketRule />
        <p style={centerStyle}>{reception.lot_number}</p>
        {reception.pending ? <p style={{ margin: 0, textAlign: 'center' }}>Número temporal</p> : null}
        <TicketRow label="Fecha y hora" value={when} />
        <TicketRow label="Fruta" value={reception.fruit_name} />
        <TicketRow label="Asociado" value={associate} />
        {reception.associate_number ? <TicketRow label="Código" value={reception.associate_number} /> : null}
        <TicketRow label="Responsable" value={reception.responsible_name} />
        <TicketRow label="Cajas" value={reception.box_count} />
        <TicketRow label="Cajas de" value={boxOwnerLabel(reception.box_owner)} />
        <TicketRule />
        {reception.weight_mode ? (
          <>
            <TicketRow label="Peso bruto" value={`${reception.gross_kg} kg`} />
            <TicketRow label="Peso de las cajas" value={`${reception.tare_kg} kg`} />
            <TicketRow label="Merma" value={`${reception.waste_kg} kg`} />
            <TicketRow label="Peso neto" value={`${reception.received_kg} kg`} />
          </>
        ) : (
          <TicketRow label="Cantidad recibida" value={quantityText(reception)} />
        )}
        {signature ? (
          <div style={{ marginTop: '22px' }}>
            <div style={{ height: '28px', borderBottom: '1px solid #000' }} />
            <p style={{ margin: '4px 0 0', textAlign: 'center' }}>Firma del asociado</p>
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <div className="reception-preview overflow-x-auto rounded-xl bg-slate-100 p-3">
      <style>{`
        .reception-preview .ticket { margin: 0 0 12px; }
        .reception-preview .ticket:last-child { margin-bottom: 0; }
      `}</style>
      {labelsOnly ? null : (
        <>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Recibos</p>
          <div ref={receiptsRef}>
            {copy('Comprobante de recepción', false)}
            {copy('Copia de respaldo de la asociación', true)}
          </div>
        </>
      )}
      <p className={`mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 ${labelsOnly ? '' : 'mt-4'}`}>Etiqueta general</p>
      <div ref={labelsRef}>
        <article className="general-label" style={labelStyle}>
          <p style={{ margin: 0, textAlign: 'center', fontSize: '14px' }}>{reception.organization_name}</p>
          <p style={{ margin: '2mm 0 0', textAlign: 'center', fontSize: '18px', fontWeight: 700 }}>Etiqueta de recepción</p>
          <p style={{ margin: '4mm 0 1mm', textAlign: 'center', fontSize: '28px', fontWeight: 700, lineHeight: 1.1 }}>{reception.lot_number}</p>
          {reception.pending ? <p style={{ margin: 0, textAlign: 'center', fontSize: '14px' }}>Número temporal</p> : null}
          <div style={{ borderTop: '2px solid #000', margin: '4mm 0' }} />
          <TicketRow wide label="Fecha y hora" value={when} />
          <TicketRow wide label="Asociado" value={associate} />
          <TicketRow wide label="Fruta" value={reception.fruit_name} />
          <TicketRow wide label="Responsable" value={reception.responsible_name} />
          <TicketRow wide label="Cajas" value={reception.box_count} />
          <TicketRow wide label="Cajas de" value={boxOwnerLabel(reception.box_owner)} />
          <div style={{ borderTop: '2px solid #000', margin: '4mm 0' }} />
          {reception.weight_mode ? (
            <>
              <TicketRow wide label="Peso bruto" value={`${reception.gross_kg} kg`} />
              <TicketRow wide label="Peso de las cajas" value={`${reception.tare_kg} kg`} />
              <TicketRow wide label="Merma" value={`${reception.waste_kg} kg`} />
              <TicketRow wide label="Peso neto" value={`${reception.received_kg} kg`} />
            </>
          ) : (
            <TicketRow wide label="Cantidad recibida" value={quantityText(reception)} />
          )}
        </article>
      </div>
    </div>
  );
}

export default function FruitReceptionPage({ user }) {
  const plant = isPlantRole(user);
  const canPrint = !isBoardMember(user);
  const readOnly = !isTenantAdmin(user) && !plant;
  const canVoid = isTenantAdmin(user);
  const online = useOnlineStatus();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [fruits, setFruits] = useState([]);
  const [associates, setAssociates] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [editingDraftId, setEditingDraftId] = useState('');
  const [drafts, setDrafts] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [newAssociate, setNewAssociate] = useState(false);
  const [associateDraft, setAssociateDraft] = useState({ full_name: '', national_id: '' });
  const [associateQuery, setAssociateQuery] = useState('');
  const [associateOpen, setAssociateOpen] = useState(false);
  const associateBoxRef = useRef(null);
  const [printRow, setPrintRow] = useState(null);
  const [printRequest, setPrintRequest] = useState(null);
  const [menuRowId, setMenuRowId] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const menuRef = useRef(null);

  const fruit = fruits.find((item) => item.id === form.fruit_type_id);
  const mode = fruit?.storage_mode || '';
  const weight = isWeightMode(mode);
  const netCents = weight ? (() => {
    const gross = cents(form.gross_kg);
    const boxes = Number(form.box_count);
    if (gross == null || !Number.isInteger(boxes) || boxes < 1) return null;
    return gross - boxes * 150 - boxes * 50;
  })() : null;

  async function load() {
    setLoading(true);
    setError('');
    const stored = await listReceptionDrafts().catch(() => []);
    setDrafts(stored);
    const visibleDrafts = page === 0
      ? stored.filter((draft) => draftMatches(draft.row, filters)).map((draft) => draft.row)
      : [];
    try {
      const [receptions, fruitRows, associateRows, workerRows] = await Promise.all([
        listFruitReceptions({
          limit: 50,
          offset: page * 50,
          date: filters.date,
          code: filters.code.trim(),
          fruit_id: filters.fruit,
          associate: filters.associate.trim(),
          responsible: filters.responsible.trim(),
          status: filters.status,
        }),
        listFruitTypes({ active: 'true' }),
        listAllAssociates(),
        listAllWorkers({ active: 'true' }),
      ]);
      const serverRows = Array.isArray(receptions?.rows) ? receptions.rows : [];
      setRows([...visibleDrafts, ...serverRows]);
      setTotal(Number(receptions?.total || 0));
      setFruits(fruitRows || []);
      setAssociates(associateRows || []);
      setWorkers((workerRows || []).filter(isReceptionWorker));
    } catch (e) {
      setRows(visibleDrafts);
      if (e?.code === 'OFFLINE_NO_CACHE' && visibleDrafts.length) {
        setError('Sin conexión. Se muestran las recepciones guardadas en esta computadora. Para anotar otra, abra este módulo al menos una vez con internet.');
      } else {
        setError(e?.message || 'No se pudieron cargar las recepciones.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(0);
  }, [filters]);

  useEffect(() => {
    const timer = setTimeout(() => {
      load();
    }, 250);
    return () => clearTimeout(timer);
  }, [filters, page]);

  useEffect(() => {
    function onSyncEnd() {
      load();
    }
    window.addEventListener('wardi-offline-sync-end', onSyncEnd);
    return () => window.removeEventListener('wardi-offline-sync-end', onSyncEnd);
  }, [filters, page]);

  const associateMatches = useMemo(() => {
    const query = fold(associateQuery.trim());
    return associates.filter((associate) => {
      if (!query) return true;
      return fold(`${associateName(associate)} ${associate.associate_number || ''} ${associateIdNumber(associate)} ${associate.not_associate ? 'no asociado' : ''}`).includes(query);
    });
  }, [associates, associateQuery]);

  useEffect(() => {
    if (!associateOpen) return undefined;
    function onPointerDown(event) {
      if (associateBoxRef.current && !associateBoxRef.current.contains(event.target)) setAssociateOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [associateOpen]);

  useEffect(() => {
    if (!menuRowId) return undefined;
    function onPointerDown(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuRowId(null);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuRowId]);

  function closePanel() {
    setShowForm(false);
    setEditingId('');
    setEditingDraftId('');
    setPrintRow(null);
    setMenuRowId(null);
  }

  function requestPrint(row, kind) {
    setShowForm(false);
    setMenuRowId(null);
    setPrintRow(row);
    setPrintRequest({ kind: canPrint ? kind : 'view', id: Date.now() });
  }

  function openForm() {
    setForm(emptyForm());
    setNewAssociate(false);
    setAssociateDraft({ full_name: '', national_id: '' });
    setAssociateQuery('');
    setAssociateOpen(false);
    setFormError('');
    setPrintRow(null);
    setEditingId('');
    setEditingDraftId('');
    setShowForm(true);
  }

  function startEdit(row) {
    setMenuRowId(null);
    setPrintRow(null);
    if (!row.pending && typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('Para cambiar una recepción ya enviada hace falta conexión.');
      return;
    }
    setEditingId(row.pending ? '' : row.id);
    setEditingDraftId(row.pending ? row.id : '');
    setForm({
      fruit_type_id: row.fruit_type_id,
      associate_id: row.associate_id,
      received_date: row.received_date,
      received_time: row.received_time,
      gross_kg: row.gross_kg || '',
      quantity: row.weight_mode ? '' : String(row.received_kg || ''),
      box_count: String(row.box_count || ''),
      box_owner: row.box_owner || '',
      responsible_worker_id: row.responsible_worker_id,
    });
    setAssociateQuery(row.associate_name || '');
    setAssociateOpen(false);
    setNewAssociate(false);
    setFormError('');
    setShowForm(true);
  }

  async function handleVoid(row) {
    setMenuRowId(null);
    if (row.pending) {
      if (!window.confirm(`Se quita ${row.lot_number} de esta computadora y no se envía al servidor.`)) return;
      setSaving(true);
      try {
        await removeReceptionDraft(row.id);
        await load();
      } catch (e) {
        setError(e?.message || 'No se pudo quitar la recepción.');
      } finally {
        setSaving(false);
      }
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('Para anular una recepción ya enviada hace falta conexión.');
      return;
    }
    if (!window.confirm(`Se anula la recepción ${row.lot_number} y la fruta sale del inventario. El número se conserva.`)) return;
    setSaving(true);
    setError('');
    try {
      await voidFruitReception(row.id);
      await load();
    } catch (e) {
      setError(e?.message || 'No se pudo anular la recepción.');
    } finally {
      setSaving(false);
    }
  }

  function setField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleCreateAssociate() {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setFormError('Para crear un asociado hace falta conexión. Elija uno de la lista.');
      return;
    }
    const fullName = associateDraft.full_name.trim();
    const nationalId = associateDraft.national_id.trim();
    if (!fullName || !nationalId) {
      setFormError('Para crear el asociado indique el nombre y la identificación.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const created = await createAssociate({
        person_type: 'fisico',
        full_name: fullName,
        national_id: nationalId,
      });
      setAssociates((prev) => [...prev, created].sort((a, b) => (
        String(a.display_name || a.full_name).localeCompare(String(b.display_name || b.full_name), 'es')
      )));
      setField('associate_id', created.id);
      setAssociateQuery(associateName(created) || fullName);
      setAssociateOpen(false);
      setNewAssociate(false);
      setAssociateDraft({ full_name: '', national_id: '' });
    } catch (e) {
      setFormError(e?.message || 'No se pudo crear el asociado.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (readOnly) return;
    setFormError('');
    if (!form.fruit_type_id) {
      setFormError('Seleccione la fruta.');
      return;
    }
    if (!form.associate_id) {
      setFormError('Seleccione el asociado.');
      return;
    }
    if (!form.responsible_worker_id) {
      setFormError('Seleccione el responsable.');
      return;
    }
    if (form.box_owner !== 'asociacion' && form.box_owner !== 'asociado') {
      setFormError('Indique si las cajas son de la Asociación o del asociado.');
      return;
    }
    const payload = {
      fruit_type_id: form.fruit_type_id,
      associate_id: form.associate_id,
      responsible_worker_id: form.responsible_worker_id,
      received_at: `${form.received_date}T${form.received_time}`,
      box_count: form.box_count,
      box_owner: form.box_owner,
    };
    if (weight) payload.gross_kg = form.gross_kg;
    if (mode === 'units') payload.quantity = form.quantity;

    async function keepLocally(requestId, localNumber) {
      const fruitItem = fruits.find((item) => item.id === form.fruit_type_id);
      const associate = associates.find((item) => item.id === form.associate_id);
      const worker = workers.find((item) => item.id === form.responsible_worker_id);
      if (!fruitItem || !associate || !worker) {
        setFormError('Sin conexión y sin la lista de frutas, asociados o responsables. Abra este módulo con internet al menos una vez.');
        return;
      }
      const built = buildPendingReception({
        id: requestId,
        localNumber,
        form,
        fruit: fruitItem,
        associate,
        worker,
        organizationName: user?.clientName,
      });
      if (built.error) {
        setFormError(built.error);
        return;
      }
      const previous = drafts.find((item) => item.id === requestId);
      await saveReceptionDraft({
        id: requestId,
        localNumber,
        payload: built.payload,
        row: built.row,
        createdAt: previous?.createdAt || Date.now(),
      });
      setShowForm(false);
      setEditingId('');
      setEditingDraftId('');
      requestPrint(built.row, 'both');
      await load();
    }

    if (editingId) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setFormError('Para cambiar una recepción ya enviada hace falta conexión.');
        return;
      }
      setSaving(true);
      try {
        await updateFruitReception(editingId, payload);
        setShowForm(false);
        setEditingId('');
        setEditingDraftId('');
        await load();
      } catch (e) {
        setFormError(e?.message || 'No se pudo guardar la recepción.');
      } finally {
        setSaving(false);
      }
      return;
    }

    const requestId = editingDraftId || crypto.randomUUID();
    const localNumber = drafts.find((item) => item.id === requestId)?.row?.lot_number
      || nextLocalNumber(drafts, form.received_date, form.received_time);
    payload.client_request_id = requestId;
    setSaving(true);
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await keepLocally(requestId, localNumber);
        return;
      }
      const saved = await createFruitReception(payload);
      if (editingDraftId) await removeReceptionDraft(editingDraftId);
      setShowForm(false);
      setEditingId('');
      setEditingDraftId('');
      requestPrint(saved, 'both');
      await load();
    } catch (e) {
      if (isNetworkFailure(e)) {
        await keepLocally(requestId, localNumber);
        return;
      }
      setFormError(e?.message || 'No se pudo guardar la recepción.');
    } finally {
      setSaving(false);
    }
  }

  const filtersActive = Object.values(filters).some(Boolean);
  const fruitOptions = useMemo(() => {
    const names = new Map();
    for (const item of fruits) names.set(String(item.id), item.name);
    for (const row of rows) {
      if (row.fruit_type_id) names.set(String(row.fruit_type_id), row.fruit_name);
    }
    return [...names.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
  }, [fruits, rows]);

  function setFilter(field, value) {
    setMenuRowId(null);
    setPage(0);
    setFilters((prev) => ({ ...prev, [field]: value }));
  }

  async function exportExcel() {
    const stored = await listReceptionDrafts().catch(() => []);
    const drafts = filters.status === '' || filters.status === 'pendiente'
      ? stored.filter((draft) => draftMatches(draft.row, filters)).map((draft) => draft.row)
      : [];
    const server = await fetchAllPaginatedRows((pageInfo) => listFruitReceptions({
      ...pageInfo,
      date: filters.date,
      code: filters.code.trim(),
      fruit_id: filters.fruit,
      associate: filters.associate.trim(),
      responsible: filters.responsible.trim(),
      status: filters.status,
    }));
    const listed = [...drafts, ...server];
    if (!listed.length) throw new Error('No hay recepciones con los filtros actuales.');
    return exportTableToExcel({
      filename: 'recepciones',
      sheets: [{
        name: 'Recepciones',
        columns: [
          { header: 'Fecha', value: (row) => row.received_date || '' },
          { header: 'Hora', value: (row) => row.received_time || '' },
          { header: 'Código', value: (row) => row.lot_number || '' },
          { header: 'Fruta', value: (row) => row.fruit_name || '' },
          { header: 'Asociado', value: (row) => row.associate_name || '' },
          { header: 'Código de asociado', value: (row) => row.associate_number || '' },
          { header: 'Cantidad', value: (row) => quantityText(row) },
          { header: 'Cajas', value: (row) => row.box_count ?? '' },
          { header: 'Cajas de', value: (row) => boxOwnerLabel(row.box_owner) },
          { header: 'Responsable', value: (row) => row.responsible_name || '' },
          { header: 'Estado', value: (row) => STATUS_LABEL[row.stock_status] || '' },
        ],
        rows: listed,
      }],
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-lime-800">Recepción de fruta</h3>
          <p className="text-sm text-slate-600">Ingreso de fruta, recibo y una etiqueta general.</p>
        </div>
        {readOnly ? null : (
          <button type="button" onClick={openForm} className={PRIMARY_BUTTON_CLASS}>
            Recibir fruta
          </button>
        )}
      </header>

      {error ? <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      <section className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <h4 className="text-sm font-semibold text-slate-800">Recepciones</h4>
          <div className="flex flex-wrap items-center gap-3">
            {filtersActive ? (
              <button type="button" onClick={() => setFilters(EMPTY_FILTERS)} className="text-sm font-medium text-lime-800">
                Limpiar filtros
              </button>
            ) : null}
            {canVoid ? <ExportExcelButton onExport={exportExcel} disabled={loading} /> : null}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Fecha</span>
            <input type="date" value={filters.date} onChange={(e) => setFilter('date', e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Código</span>
            <input value={filters.code} onChange={(e) => setFilter('code', e.target.value)} placeholder="Escriba el código" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Fruta</span>
            <select value={filters.fruit} onChange={(e) => setFilter('fruit', e.target.value)} className={INPUT_CLASS}>
              <option value="">Todas</option>
              {fruitOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Asociado</span>
            <input value={filters.associate} onChange={(e) => setFilter('associate', e.target.value)} placeholder="Nombre o código" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Responsable</span>
            <input value={filters.responsible} onChange={(e) => setFilter('responsible', e.target.value)} placeholder="Escriba el responsable" className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Estado</span>
            <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)} className={INPUT_CLASS}>
              <option value="">Todos</option>
              {Object.entries(STATUS_LABEL).filter(([value]) => value !== 'pendiente').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {drafts.length ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            Hay {drafts.length} recepción{drafts.length === 1 ? '' : 'es'} en esta computadora.
            Se envían al reconectar. El número de la etiqueta es temporal; reimprima cuando quede el oficial.
          </p>
        ) : null}
        <div className="rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-left text-slate-500">
              <tr>
                <th className="px-2 py-1.5 font-medium">Fecha y hora</th>
                <th className="px-2 py-1.5 font-medium">Código</th>
                <th className="px-2 py-1.5 font-medium">Fruta</th>
                <th className="px-2 py-1.5 font-medium">Asociado</th>
                <th className="px-2 py-1.5 font-medium">Cantidad</th>
                <th className="px-2 py-1.5 font-medium">Cajas</th>
                <th className="px-2 py-1.5 font-medium">Cajas de</th>
                <th className="px-2 py-1.5 font-medium">Responsable</th>
                <th className="px-2 py-1.5 font-medium">Estado</th>
                <th className="px-2 py-1.5 text-right font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={10} className="px-2 py-4 text-center text-slate-500">Cargando recepciones...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={10} className="px-2 py-4 text-center text-slate-500">{filtersActive ? 'Ninguna recepción coincide con los filtros.' : 'Todavía no hay recepciones.'}</td></tr>
              ) : rows.map((row) => {
                const menuOpen = menuRowId === row.id;
                return (
                  <tr key={row.id} className={`border-t border-slate-100 align-top ${printRow?.id === row.id ? 'border-l-2 border-l-lime-600 bg-[#f0f9f0]' : ''}`}>
                    <td className="px-2 py-2">{formatTicketDate(row.received_date)} {row.received_time}</td>
                    <td className="px-2 py-2 font-medium">{row.lot_number}</td>
                    <td className="px-2 py-2">{row.fruit_name}</td>
                    <td className="px-2 py-2">{row.associate_name}</td>
                    <td className="px-2 py-2">{quantityText(row)}</td>
                    <td className="px-2 py-2">{row.box_count}</td>
                    <td className="px-2 py-2">{boxOwnerLabel(row.box_owner)}</td>
                    <td className="px-2 py-2">{row.responsible_name}</td>
                    <td className="px-2 py-2">
                      <div>{STATUS_LABEL[row.stock_status] || '—'}</div>
                      {row.sync_error ? <p className="mt-1 max-w-xs text-xs text-rose-800">{row.sync_error}</p> : null}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <div className="relative inline-block" ref={menuOpen ? menuRef : null}>
                        <button
                          type="button"
                          aria-label={`Acciones de la recepción ${row.lot_number}`}
                          aria-expanded={menuOpen}
                          onClick={() => setMenuRowId(menuOpen ? null : row.id)}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 hover:bg-slate-50"
                        >
                          ⋯
                        </button>
                        {menuOpen ? (
                          <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-slate-200 bg-white py-1 text-left text-sm">
                            <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => requestPrint(row, 'view')}>{canPrint ? 'Ver recibos y etiqueta' : 'Ver etiqueta'}</button>
                            {canPrint ? (
                              <>
                                <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => requestPrint(row, 'receipts')}>Imprimir recibos</button>
                                <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => requestPrint(row, 'labels')}>Imprimir etiqueta</button>
                              </>
                            ) : null}
                            {readOnly || !row.can_change ? null : (
                              <>
                                <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => startEdit(row)}>Editar</button>
                                {canVoid ? (
                                  <button type="button" className="block w-full px-3 py-2 text-left text-rose-800 hover:bg-rose-50" onClick={() => handleVoid(row)}>{row.pending ? 'Quitar' : 'Anular'}</button>
                                ) : null}
                              </>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ListPager page={page} pageSize={50} total={total} onPage={setPage} />
      </section>

      {showForm ? (
        <SidePanel
          title={editingId ? 'Editar recepción' : editingDraftId ? 'Recepción pendiente' : 'Recibir fruta'}
          subtitle={editingId
            ? 'Al guardar, las cajas vuelven a quedar fuera de cámara. Imprima de nuevo la etiqueta si cambia el número o los datos.'
            : editingDraftId
              ? 'El número es temporal. Al reconectar se asigna el oficial y conviene reimprimir la etiqueta.'
              : online
                ? 'Entra a inventario en cajas fuera de cámara, sin clasificar.'
                : 'Sin conexión queda en esta computadora, con un número temporal, y se envía al reconectar.'}
          onClose={closePanel}
        >
        <form onSubmit={handleSubmit} className="space-y-5">
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Fruta *</span>
            <select value={form.fruit_type_id} onChange={(e) => setField('fruit_type_id', e.target.value)} className={INPUT_CLASS}>
              <option value="">Seleccione</option>
              {fruits.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Responsable *</span>
            <select value={form.responsible_worker_id} onChange={(e) => setField('responsible_worker_id', e.target.value)} className={INPUT_CLASS}>
              <option value="">Seleccione</option>
              {workers.map((worker) => (
                <option key={worker.id} value={worker.id}>
                  {[worker.first_name, worker.last_name_1, worker.last_name_2].filter(Boolean).join(' ')}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-slate-600">Solo trabajadores con el puesto Recepción de Fruta.</span>
          </label>
          <div className="relative text-sm" ref={associateBoxRef}>
            <span className="mb-1 block text-slate-600">Asociado *</span>
            <input
              value={associateQuery}
              onChange={(e) => {
                setAssociateQuery(e.target.value);
                setField('associate_id', '');
                setAssociateOpen(true);
              }}
              onFocus={() => setAssociateOpen(true)}
              placeholder="Nombre o código"
              autoComplete="off"
              className={INPUT_CLASS}
            />
            {associateOpen ? (
              <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow">
                {associateMatches.length === 0 ? (
                  <li className="px-3 py-2 text-sm text-slate-500">Ningún asociado coincide.</li>
                ) : associateMatches.map((associate) => (
                  <li key={associate.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setField('associate_id', associate.id);
                        setAssociateQuery(associateName(associate));
                        setAssociateOpen(false);
                      }}
                      className="block w-full px-3 py-2 text-left hover:bg-lime-50"
                    >
                      <span className="font-medium text-slate-800">{associateName(associate) || 'Sin nombre'}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">
                        {[associate.not_associate ? 'No asociado' : (associate.associate_number || 'Asociado'), associateIdNumber(associate)].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {readOnly ? null : (
            <div>
              <button type="button" onClick={() => setNewAssociate((value) => !value)} className="text-sm font-medium text-lime-800">
                {newAssociate ? 'Cerrar creación de asociado' : 'Crear asociado'}
              </button>
              {newAssociate ? (
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input value={associateDraft.full_name} onChange={(e) => setAssociateDraft((prev) => ({ ...prev, full_name: e.target.value.toLocaleUpperCase('es-CR') }))} placeholder="Nombre" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
                  <input value={associateDraft.national_id} onChange={(e) => setAssociateDraft((prev) => ({ ...prev, national_id: e.target.value }))} placeholder="Identificación" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
                  <button type="button" onClick={handleCreateAssociate} disabled={saving} className={`${OUTLINE_BUTTON_CLASS} sm:col-span-2`}>
                    Guardar asociado y seleccionarlo
                  </button>
                </div>
              ) : null}
            </div>
          )}
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Fecha *</span>
            <input type="date" value={form.received_date} onChange={(e) => setField('received_date', e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Hora *</span>
            <input type="time" value={form.received_time} onChange={(e) => setField('received_time', e.target.value)} className={INPUT_CLASS} />
          </label>
          {weight ? (
            <label className="block text-sm">
              <span className="mb-1 block text-slate-600">Peso bruto (kg) *</span>
              <input inputMode="decimal" value={form.gross_kg} onChange={(e) => setField('gross_kg', e.target.value)} className={INPUT_CLASS} />
            </label>
          ) : null}
          {mode === 'units' ? (
            <label className="block text-sm">
              <span className="mb-1 block text-slate-600">Unidades *</span>
              <input inputMode="decimal" value={form.quantity} onChange={(e) => setField('quantity', e.target.value)} className={INPUT_CLASS} />
            </label>
          ) : null}
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Número de cajas *</span>
            <input inputMode="numeric" value={form.box_count} onChange={(e) => setField('box_count', e.target.value)} className={INPUT_CLASS} />
          </label>
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 text-slate-600">Las cajas son *</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="box_owner"
                checked={form.box_owner === 'asociacion'}
                onChange={() => setField('box_owner', 'asociacion')}
              />
              De la Asociación
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="box_owner"
                checked={form.box_owner === 'asociado'}
                onChange={() => setField('box_owner', 'asociado')}
              />
              Del asociado
            </label>
          </fieldset>
          {weight ? (
            <p className="text-sm text-slate-700">
              Peso neto del pago: {netCents == null ? '—' : `${money(netCents)} kg`}. Por cada caja se rebajan 1,5 kg de la caja y 0,5 kg de merma.{plant ? null : <> En inventario entra el peso sin esa merma{netCents == null ? '' : `: ${money(netCents + Number(form.box_count) * 50)} kg`}.</>}
            </p>
          ) : mode === 'boxes' ? (
            <p className="text-sm text-slate-700">Las cajas son la cantidad que entra al inventario.</p>
          ) : mode === 'units' ? (
            <p className="text-sm text-slate-700">Las unidades entran al inventario.</p>
          ) : null}
          {formError ? <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{formError}</p> : null}
          <div className="flex gap-2">
            <button type="button" onClick={closePanel} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm">Cancelar</button>
            <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>
              {editingId ? 'Guardar recepción' : 'Confirmar recepción'}
            </button>
          </div>
        </form>
        </SidePanel>
      ) : null}

      {printRow ? (
        <SidePanel
          title={canPrint ? 'Recibos y etiqueta' : 'Etiqueta'}
          subtitle={canPrint && printRow.pending
            ? `${printRow.lot_number}. Número temporal: reimprima cuando se envíe y reciba el número oficial.`
            : canPrint
              ? `${printRow.lot_number}. Primero los recibos y después la etiqueta general.`
              : `${printRow.lot_number}.`}
          onClose={closePanel}
        >
          {canPrint ? (
            <>
              <div className="mb-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => requestPrint(printRow, 'receipts')} className={PRIMARY_BUTTON_CLASS}>Imprimir recibos</button>
                <button type="button" onClick={() => requestPrint(printRow, 'labels')} className={OUTLINE_BUTTON_CLASS}>Imprimir etiqueta</button>
              </div>
              <p className="mb-3 text-xs text-slate-500">Los recibos salen en rollo de 80 mm. La etiqueta general mide 100 × 150 mm. Márgenes ninguno, escala 100 % y sin encabezados.</p>
            </>
          ) : null}
          <ReceptionDocument reception={printRow} printRequest={printRequest} labelsOnly={!canPrint} />
        </SidePanel>
      ) : null}

    </section>
  );
}
