import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import FruitInventoryCount from './FruitInventoryCount.jsx';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import { OFFLINE_UNAVAILABLE_MESSAGE } from '../offline/offlineConfig.js';
import { listAllAssociates } from '../services/associates.js';
import {
  classifyFruitLot,
  deleteFruitLot,
  getFruitLotDistribution,
  getFruitStock,
  getFruitSummary,
  moveFruitLot,
  reclassifyInventory,
  reclassifyOptions,
  unclassifyFruitLot,
  updateFruitLot,
} from '../services/fruitInventory.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { exportTableToExcel } from '../utils/tableExport.js';

const PRIMARY_BUTTON_CLASS =
  'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS =
  'rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-xs font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-40';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';

function formatKg(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('es-CR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

function quantityCopy(mode) {
  if (mode === 'units') {
    return {
      received: 'Unidades recibidas',
      total: 'Total unidades',
      detail: 'Unidades',
      summary: 'Unidades y lugar. Abra la fila para ver los lotes.',
      suffix: ' unidades',
      field: 'Unidades',
      delete: 'Esas unidades salen del inventario.',
      editSplit: 'Las unidades se corrigen mientras el lote está en un solo lugar.',
      editClosed: 'La fecha y las unidades se corrigen mientras el lote sigue sin clasificar y en un solo lugar.',
    };
  }
  if (mode === 'boxes') {
    return {
      received: 'Cajas recibidas',
      total: 'Total cajas',
      detail: 'Cajas',
      summary: 'Cajas y lugar. Abra la fila para ver los lotes.',
      suffix: ' cajas',
      field: 'Cajas',
      delete: 'Esas cajas salen del inventario.',
      editSplit: 'Las cajas se corrigen mientras el lote está en un solo lugar.',
      editClosed: 'La fecha y las cajas se corrigen mientras el lote sigue sin clasificar y en un solo lugar.',
    };
  }
  return {
    received: 'Kilos recibidos',
    total: 'Total kg',
    detail: 'Kilos',
    summary: mode === 'calibers'
      ? 'Kilos por calibre y lugar. Abra una fila para ver los lotes.'
      : 'Total y lugar. Abra la fila para ver los lotes.',
    suffix: ' kg',
    field: 'Kilos',
    delete: 'Esos kilos salen del inventario.',
    editSplit: 'Los kilos se corrigen mientras el lote está en un solo lugar.',
    editClosed: 'La fecha y los kilos se corrigen mientras el lote sigue sin clasificar y en un solo lugar.',
  };
}

function formatKgCell(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return '—';
  return formatKg(amount);
}

function formatDate(iso) {
  const [year, month, day] = String(iso || '').split('-');
  if (!year || !month || !day) return iso || '';
  return `${day}/${month}/${year}`;
}

function placeValue(kind, roomId) {
  return kind === 'chamber' && roomId ? `chamber:${roomId}` : 'boxes';
}

function parsePlaceValue(value) {
  if (value === 'boxes') return { locationKind: 'boxes', coldRoomId: null };
  if (String(value || '').startsWith('chamber:')) {
    return { locationKind: 'chamber', coldRoomId: String(value).slice('chamber:'.length) };
  }
  return null;
}

function placeFields(prefix, value) {
  const place = parsePlaceValue(value);
  if (!place) return null;
  const kindKey = prefix ? `${prefix}LocationKind` : 'locationKind';
  const roomKey = prefix ? `${prefix}ColdRoomId` : 'coldRoomId';
  return { [kindKey]: place.locationKind, [roomKey]: place.coldRoomId };
}

function otherPlace(from, chambers) {
  if (from !== 'boxes') return 'boxes';
  const active = (chambers || []).find((room) => room.is_active);
  return active ? placeValue('chamber', active.id) : 'boxes';
}

const EMPTY_FILTERS = { caliber: '', place: '', associate: '' };

function fold(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function isDiscardCaliberName(name) {
  return fold(name).trim() === 'desecho';
}

function periodRange(starts, ends) {
  if (!starts) return '';
  return `${formatDate(starts)} – ${ends ? formatDate(ends) : 'Actual'}`;
}

function caliberLabels(lines, fields = {}) {
  const idField = fields.id || 'caliber_id';
  const nameField = fields.name || 'caliber_name';
  const idsByName = new Map();
  const firstById = new Map();
  (lines || []).forEach((line) => {
    const id = line?.[idField] || 'unclassified';
    if (firstById.has(id)) return;
    const base = line?.[idField] ? (line[nameField] || 'Calibre') : 'Sin clasificar';
    firstById.set(id, { base, period: periodRange(line?.period_starts_on, line?.period_ends_on) });
    if (!line?.[idField]) return;
    const key = fold(base);
    if (!idsByName.has(key)) idsByName.set(key, new Set());
    idsByName.get(key).add(id);
  });
  const labels = new Map();
  firstById.forEach((item, id) => {
    const repeated = id !== 'unclassified' && (idsByName.get(fold(item.base))?.size || 0) > 1;
    labels.set(id, repeated && item.period ? `${item.base} · ${item.period}` : item.base);
  });
  return labels;
}

function toCents(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  const negative = raw.startsWith('-');
  const [whole, frac = ''] = raw.replace('-', '').split('.');
  const amount = Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
  return negative ? -amount : amount;
}

function fromCents(amount) {
  const abs = Math.abs(amount);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${amount < 0 ? '-' : ''}${whole}.${frac}`;
}

function lineKey(line) {
  return line?.caliber_id || 'unclassified';
}

function matchesAssociate(name, notAssociate, number, term) {
  const folded = fold(String(term || '').trim());
  if (!folded) return true;
  return fold(`${name || ''} ${number || ''} ${notAssociate ? 'no asociado' : ''}`).includes(folded);
}

function lotPlaceCents(lot, place) {
  if (!place) return toCents(lot?.total_kg);
  return (lot?.places || []).reduce((sum, item) => (
    placeValue(item.location_kind, item.cold_room_id) === place ? sum + toCents(item.kilos) : sum
  ), 0);
}

function rowsFromLines(lines, quantityOnly, labels) {
  if (quantityOnly) {
    let total = 0;
    let boxes = 0;
    const byChamber = {};
    lines.forEach((line) => {
      const amount = toCents(line.kilos);
      total += amount;
      if (line.location_kind === 'boxes') boxes += amount;
      else if (line.cold_room_id) byChamber[line.cold_room_id] = (byChamber[line.cold_room_id] || 0) + amount;
    });
    if (total <= 0) return [];
    return [{
      key: 'quantity',
      name: 'Total',
      total_kg: fromCents(total),
      boxes_kg: fromCents(boxes),
      by_chamber: Object.fromEntries(Object.entries(byChamber).map(([id, amount]) => [id, fromCents(amount)])),
    }];
  }
  const map = new Map();
  lines.forEach((line) => {
    if (isDiscardCaliberName(line.caliber_name)) return;
    const key = lineKey(line);
    if (!map.has(key)) {
      map.set(key, {
        key,
        name: labels?.get(line.caliber_id || 'unclassified')
          || (line.caliber_id ? (line.caliber_name || 'Calibre') : 'Sin clasificar'),
        total: 0,
        boxes: 0,
        by_chamber: {},
      });
    }
    const item = map.get(key);
    const amount = toCents(line.kilos);
    item.total += amount;
    if (line.location_kind === 'boxes') item.boxes += amount;
    else if (line.cold_room_id) item.by_chamber[line.cold_room_id] = (item.by_chamber[line.cold_room_id] || 0) + amount;
  });
  return [...map.values()]
    .map((item) => ({
      key: item.key,
      name: item.name,
      total_kg: fromCents(item.total),
      boxes_kg: fromCents(item.boxes),
      by_chamber: Object.fromEntries(Object.entries(item.by_chamber).map(([id, amount]) => [id, fromCents(amount)])),
    }))
    .sort((a, b) => {
      if (a.key === 'unclassified') return 1;
      if (b.key === 'unclassified') return -1;
      return a.name.localeCompare(b.name, 'es', { numeric: true });
    });
}

function placeLabel(place) {
  if (!place || place.location_kind === 'boxes' || place.locationKind === 'boxes') {
    return 'Cajas fuera de cámara';
  }
  return place.cold_room_name || place.name || 'Cámara';
}

function errorText(error, fallback) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return OFFLINE_UNAVAILABLE_MESSAGE;
  return error?.message || fallback;
}

function associateLabel(associate) {
  const name = associate.display_name || associate.full_name || associate.legal_name || 'Asociado';
  const code = associate.associate_number ? `${associate.associate_number} · ` : '';
  const label = `${code}${name}`;
  return associate.not_associate ? `${label} (No asociado)` : label;
}

function Field({ label, children }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function PlaceSelect({ value, onChange, chambers, className = INPUT_CLASS }) {
  const active = (chambers || []).filter((room) => room.is_active);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="boxes">Cajas fuera de cámara</option>
      {active.map((room) => (
        <option key={room.id} value={placeValue('chamber', room.id)}>{room.name}</option>
      ))}
    </select>
  );
}

function EditForm({ lot, associates, storageMode, saving, onCancel, onSubmit }) {
  const canFixWeight = lot.fully_unclassified && lot.places.length === 1 && !lot.selection_in_progress;
  const [form, setForm] = useState({
    lotNumber: lot.lot_number || '',
    associateId: lot.associate_id || '',
    receivedOn: lot.received_on || '',
    receivedKg: lot.received_kg || '',
  });
  const knownAssociate = associates.some((associate) => associate.id === lot.associate_id);
  const quantity = quantityCopy(storageMode);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const payload = { lotNumber: form.lotNumber, associateId: form.associateId };
        if (lot.fully_unclassified && !lot.selection_in_progress) payload.receivedOn = form.receivedOn;
        if (canFixWeight) payload.receivedKg = form.receivedKg;
        onSubmit(payload);
      }}
      className="grid grid-cols-1 gap-4"
    >
      <Field label="Número de lote">
        <input value={form.lotNumber} onChange={(e) => setForm((p) => ({ ...p, lotNumber: e.target.value }))} className={INPUT_CLASS} maxLength={40} />
      </Field>
      <Field label="Asociado">
        <select value={form.associateId} onChange={(e) => setForm((p) => ({ ...p, associateId: e.target.value }))} className={INPUT_CLASS}>
          {!knownAssociate ? <option value={lot.associate_id}>{lot.associate_name}</option> : null}
          {associates.map((associate) => (
            <option key={associate.id} value={associate.id}>{associateLabel(associate)}</option>
          ))}
        </select>
      </Field>
      {lot.fully_unclassified && !lot.selection_in_progress ? (
        <Field label="Fecha de recepción">
          <input type="date" value={form.receivedOn} onChange={(e) => setForm((p) => ({ ...p, receivedOn: e.target.value }))} className={INPUT_CLASS} />
        </Field>
      ) : null}
      {lot.selection_in_progress ? (
        <p className="text-xs text-slate-500">Este lote está en selección. En inventario sigue sin clasificar hasta emitir el recibo.</p>
      ) : null}
      {canFixWeight ? (
        <Field label={quantity.received}>
          <input value={form.receivedKg} onChange={(e) => setForm((p) => ({ ...p, receivedKg: e.target.value }))} inputMode="decimal" className={INPUT_CLASS} />
        </Field>
      ) : (
        <p className="text-xs text-slate-500">
          {lot.fully_unclassified ? quantity.editSplit : quantity.editClosed}
        </p>
      )}
      <div className="flex items-end gap-2">
        <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>{saving ? 'Guardando...' : 'Guardar'}</button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">Cancelar</button>
      </div>
    </form>
  );
}

function TransferForm({ type, lot, classification, storageMode, chambers, saving, onCancel, onSubmit }) {
  const initialFrom = placeValue(lot.places[0]?.location_kind, lot.places[0]?.cold_room_id);
  const [fromPlace, setFromPlace] = useState(initialFrom);
  const [toPlace, setToPlace] = useState(type === 'move' ? otherPlace(initialFrom, chambers) : initialFrom);
  const [kilos, setKilos] = useState('');
  const [caliberId, setCaliberId] = useState(lot.calibers?.[0]?.id || '');
  const source = lot.places.find((place) => placeValue(place.location_kind, place.cold_room_id) === fromPlace) || lot.places[0];
  const available = source?.kilos || '0';
  const quantity = quantityCopy(storageMode);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const payload = {
          kilos,
          ...placeFields('from', fromPlace),
          ...placeFields('to', type === 'classify' ? toPlace : toPlace),
        };
        if (type === 'classify') payload.caliberId = caliberId;
        else if (classification && classification !== 'unclassified') payload.caliberId = classification;
        onSubmit(payload);
      }}
      className="space-y-5"
    >
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-800">1. Origen</h4>
        <Field label="Ubicación actual">
          <select value={fromPlace} onChange={(e) => setFromPlace(e.target.value)} className={INPUT_CLASS}>
            {lot.places.map((place) => {
              const value = placeValue(place.location_kind, place.cold_room_id);
              return (
                <option key={value} value={value}>
                  {placeLabel(place)} · {formatKg(place.kilos)}{quantity.suffix}
                </option>
              );
            })}
          </select>
        </Field>
      </section>
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-800">2. Cantidad</h4>
        <p className="text-sm text-slate-600">Disponible: {formatKg(available)}{quantity.suffix}</p>
        <Field label={`${quantity.field} ${type === 'classify' ? 'a clasificar' : type === 'unclassify' ? 'a devolver' : 'a mover'}`}>
          <input value={kilos} onChange={(e) => setKilos(e.target.value)} inputMode="decimal" className={INPUT_CLASS} />
        </Field>
      </section>
      {type === 'classify' ? (
        <section className="space-y-2">
          <h4 className="text-sm font-semibold text-slate-800">3. Calibre</h4>
          <Field label="Calibre">
            <select value={caliberId} onChange={(e) => setCaliberId(e.target.value)} className={INPUT_CLASS}>
              <option value="">Seleccione</option>
              {(lot.calibers || []).map((caliber) => (
                <option key={caliber.id} value={caliber.id}>{caliber.name}</option>
              ))}
            </select>
          </Field>
          {(lot.calibers || []).length === 0 ? (
            <p className="text-xs text-slate-500">No hay calibres vigentes para la fecha de recepción de este lote.</p>
          ) : null}
        </section>
      ) : null}
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-800">{type === 'classify' ? '4. Destino' : '3. Destino'}</h4>
        <Field label={type === 'classify' ? 'Guardar en' : 'Hacia'}>
          <PlaceSelect value={toPlace} onChange={setToPlace} chambers={chambers} />
        </Field>
      </section>
      <section className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-700">
        <h4 className="font-semibold text-slate-800">Revisión</h4>
        <p>Origen: {placeLabel(source)}</p>
        <p>Destino: {selectedPlaceLabel(type === 'classify' ? toPlace : toPlace, chambers)}</p>
        <p>Cantidad: {kilos ? `${kilos}${quantity.suffix}` : '—'}</p>
      </section>
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm">Cancelar</button>
        <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>
          {saving ? 'Guardando...' : type === 'classify' ? 'Clasificar' : type === 'move' ? 'Confirmar movimiento' : 'Devolver'}
        </button>
      </div>
    </form>
  );
}

function selectedPlaceLabel(value, chambers) {
  if (value === 'boxes') return 'Cajas fuera de cámara';
  const id = String(value || '').slice('chamber:'.length);
  return (chambers || []).find((room) => room.id === id)?.name || 'Cámara';
}

function LotDistribution({ detail, loading, labels }) {
  const quantity = quantityCopy(detail?.storage_mode);
  const showClassification = detail?.storage_mode === 'calibers';
  const columnCount = showClassification ? 3 : 2;
  return (
    <div className="space-y-3">
      {loading ? <p className="text-sm text-slate-500">Cargando distribución...</p> : null}
      {detail && !loading ? (
        <>
          <p className="text-sm text-slate-600">
            {detail.fruit_name} · {detail.associate_name} · {formatDate(detail.received_on)}
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-left text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Ubicación</th>
                  {showClassification ? <th className="px-3 py-2 font-medium">Clasificación</th> : null}
                  <th className="px-3 py-2 text-right font-medium">{quantity.detail}</th>
                </tr>
              </thead>
              <tbody>
                {(detail.places || []).length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className="px-3 py-4 text-center text-slate-500">Este lote no tiene existencias.</td>
                  </tr>
                ) : (detail.places || []).map((place) => {
                  const lines = place.lines?.length ? place.lines : [{ caliber_name: null, kilos: null }];
                  return lines.map((line, index) => (
                    <tr key={`${placeValue(place.location_kind, place.cold_room_id)}-${line.caliber_id || 'none'}-${index}`} className="border-t border-slate-100">
                      <td className="px-3 py-2">{index === 0 ? placeLabel(place) : ''}</td>
                      {showClassification ? <td className="px-3 py-2">{line.kilos ? (labels?.get(line.caliber_id) || line.caliber_name || 'Sin clasificar') : '—'}</td> : null}
                      <td className="px-3 py-2 text-right tabular-nums">{line.kilos ? formatKg(line.kilos) : '—'}</td>
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Chevron({ open }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={`h-4 w-4 shrink-0 text-slate-500 transition ${open ? 'rotate-180' : ''}`}>
      <path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SummaryCards({ rows, chambers, suffix }) {
  const total = rows.reduce((sum, row) => sum + (Number(row.total_kg) || 0), 0);
  const outside = rows.reduce((sum, row) => sum + (Number(row.boxes_kg) || 0), 0);
  const cards = [
    { key: 'total', label: 'Total', value: total },
    ...chambers.map((room) => ({
      key: room.id,
      label: `${room.name}${room.is_active ? '' : ' (inactiva)'}`,
      value: rows.reduce((sum, row) => sum + (Number(row.by_chamber?.[room.id]) || 0), 0),
    })),
    { key: 'outside', label: 'Fuera de cámara', value: outside },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {cards.map((card) => (
        <article key={card.key} className="rounded-xl border border-slate-200 bg-white px-3 py-3">
          <p className="text-xs text-slate-500">{card.label}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-800">{formatKg(card.value)}{suffix}</p>
        </article>
      ))}
    </div>
  );
}

function SidePanel({ title, subtitle, onClose, wide = false, children }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <button type="button" className="h-full flex-1 cursor-default" aria-label="Cerrar panel" onClick={onClose} />
      <aside className={`flex h-full w-full flex-col border-l border-slate-200 bg-white ${wide ? 'max-w-5xl' : 'max-w-lg'}`}>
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

function LotAction({ panel, lot, classification, storageMode, chambers, associates, saving, onCancel, onEdit, onTransfer }) {
  if (!lot) return null;
  return (
    <div>
      {panel.type === 'edit' ? (
        <EditForm
          lot={lot}
          associates={associates}
          storageMode={storageMode}
          saving={saving}
          onCancel={onCancel}
          onSubmit={(payload) => onEdit(lot, payload)}
        />
      ) : (
        <TransferForm
          key={`${lot.id}-${panel.type}`}
          type={panel.type}
          lot={lot}
          classification={classification}
          storageMode={storageMode}
          chambers={chambers}
          saving={saving}
          onCancel={onCancel}
          onSubmit={(payload) => onTransfer(lot, panel.type, payload)}
        />
      )}
    </div>
  );
}

function ReclassifyForm({ fruitId, saving, onCancel, onSubmit }) {
  const [options, setOptions] = useState(null);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [kilos, setKilos] = useState('');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    reclassifyOptions(fruitId)
      .then((data) => {
        if (!cancelled) setOptions(data);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err?.message || 'No se pudieron cargar los calibres.');
      });
    return () => {
      cancelled = true;
    };
  }, [fruitId]);

  const source = (options?.sources || []).find((row) => row.id === fromId);
  const sourceLabels = caliberLabels(options?.sources || [], { id: 'id', name: 'name' });
  const destinations = (options?.destinations || []).filter((row) => row.name !== source?.name);

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ fruitTypeId: fruitId, fromCaliberId: fromId, toCaliberId: toId, kilos });
      }}
    >
      <p className="text-sm text-slate-600">
        Los kilos salen del lote más antiguo que ya tiene recibo de selección y quedan en el calibre nuevo, en el mismo lote. En el lote sale primero la fruta que está en cámara. Lo apartado en un avance no se mueve. Si el destino es Desecho, esos kilos salen del inventario y ya no se pueden alistar ni vender.
      </p>
      {loadError ? <p className="text-sm text-rose-800">{loadError}</p> : null}
      <label className="block text-sm">Calibre que se revisa
        <select className={INPUT_CLASS} value={fromId} onChange={(event) => { setFromId(event.target.value); setToId(''); }}>
          <option value="">Seleccione</option>
          {(options?.sources || []).map((row) => (
            <option key={row.id} value={row.id}>{sourceLabels.get(row.id) || row.name} · {row.available_kg} kg</option>
          ))}
        </select>
      </label>
      {source ? <p className="text-sm text-slate-600">Disponible {source.available_kg} kg</p> : null}
      <label className="block text-sm">Kilos que pasan
        <input className={INPUT_CLASS} value={kilos} onChange={(event) => setKilos(event.target.value)} />
      </label>
      <label className="block text-sm">Calibre al que pasan
        <select className={INPUT_CLASS} value={toId} onChange={(event) => setToId(event.target.value)}>
          <option value="">Seleccione</option>
          {destinations.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      {isDiscardCaliberName(destinations.find((row) => row.id === toId)?.name) ? (
        <p className="text-sm text-slate-600">Esos kilos se restan del inventario.</p>
      ) : null}
      <div className="flex gap-2">
        <button type="submit" className={PRIMARY_BUTTON_CLASS} disabled={saving || !fromId || !toId || !kilos}>Pasar kilos</button>
        <button type="button" className="text-sm" onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

export default function FruitInventoryTab({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [summary, setSummary] = useState({ chambers: [], fruits: [] });
  const [fruitId, setFruitId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedKey, setSelectedKey] = useState(null);
  const [stock, setStock] = useState(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [panel, setPanel] = useState(null);
  const [distribution, setDistribution] = useState(null);
  const [distributionLoading, setDistributionLoading] = useState(false);
  const [menuLotId, setMenuLotId] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const menuRef = useRef(null);
  const [associates, setAssociates] = useState([]);
  const [saving, setSaving] = useState(false);

  async function loadSummary() {
    const data = await getFruitSummary();
    setSummary(data || { chambers: [], fruits: [] });
    return data;
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    loadSummary()
      .catch((e) => {
        if (!cancelled) setError(errorText(e, 'No se pudo cargar la fruta.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.clientId]);

  async function ensureAssociates() {
    if (associates.length > 0) return associates;
    const rows = await listAllAssociates();
    const active = (rows || []).filter((row) => row.is_active !== false);
    setAssociates(active);
    return active;
  }

  function closePanel() {
    setPanel(null);
    setDistribution(null);
    setMenuLotId(null);
  }

  function chooseFruit(id) {
    setFruitId(id);
    setFilters((prev) => ({ ...prev, caliber: '' }));
    setSelectedKey(null);
    setStock(null);
    closePanel();
  }

  function setFilter(field, value) {
    setMenuLotId(null);
    setFilters((prev) => ({ ...prev, [field]: value }));
  }

  async function openRow(key, nextFruitId = activeFruitId) {
    if (!nextFruitId) return;
    if (selectedKey === key) {
      setSelectedKey(null);
      setStock(null);
      closePanel();
      return;
    }
    setSelectedKey(key);
    closePanel();
    setStock(null);
    setStockLoading(true);
    setError('');
    try {
      setStock(await getFruitStock(key, nextFruitId));
    } catch (e) {
      setError(errorText(e, 'No se pudo cargar el detalle.'));
    } finally {
      setStockLoading(false);
    }
  }

  async function refreshInventory() {
    const data = await loadSummary();
    const currentFruitId = fruitId || data?.fruits?.[0]?.id;
    const fruit = (data?.fruits || []).find((item) => item.id === currentFruitId);
    const stillThere = selectedKey && (fruit?.rows || []).some((row) => row.key === selectedKey);
    if (stillThere) setStock(await getFruitStock(selectedKey, currentFruitId));
    else if (selectedKey) {
      setSelectedKey(null);
      setStock(null);
    }
    return data;
  }

  async function afterChange() {
    setSaving(true);
    setError('');
    try {
      await refreshInventory();
      closePanel();
    } catch (e) {
      setError(errorText(e, 'No se pudo actualizar el inventario.'));
    } finally {
      setSaving(false);
    }
  }

  async function openDistribution(lot) {
    setPanel({ type: 'view', lotId: lot.id });
    setDistribution(null);
    setDistributionLoading(true);
    setError('');
    try {
      setDistribution(await getFruitLotDistribution(lot.id));
    } catch (e) {
      setError(errorText(e, 'No se pudo cargar la distribución del lote.'));
      setPanel(null);
    } finally {
      setDistributionLoading(false);
    }
  }

  useEffect(() => {
    if (!menuLotId) return undefined;
    function onPointerDown(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuLotId(null);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuLotId]);

  async function openLotAction(type, lot) {
    setMenuLotId(null);
    if (type === 'view') {
      await openDistribution(lot);
      return;
    }
    if (type === 'delete') {
      await removeLot(lot);
      return;
    }
    if (type === 'edit') {
      try {
        await ensureAssociates();
        setPanel({ type: 'edit', lotId: lot.id });
      } catch (e) {
        setError(errorText(e, 'No se pudieron cargar los asociados.'));
      }
      return;
    }
    setPanel({ type, lotId: lot.id });
  }

  function openCount() {
    setError('');
    setPanel('count');
  }

  function openReclassify() {
    setError('');
    setPanel('reclassify');
  }

  async function submitReclassify(payload) {
    setSaving(true);
    setError('');
    try {
      await reclassifyInventory(payload);
      await afterChange();
    } catch (e) {
      setError(errorText(e, 'No se pudo recalificar el inventario.'));
      setSaving(false);
    }
  }

  async function submitEdit(lot, payload) {
    setSaving(true);
    setError('');
    try {
      await updateFruitLot(lot.id, payload);
      await afterChange();
    } catch (e) {
      setError(errorText(e, 'No se pudo corregir el lote.'));
      setSaving(false);
    }
  }

  async function submitTransfer(lot, type, payload) {
    setSaving(true);
    setError('');
    try {
      if (type === 'classify') await classifyFruitLot(lot.id, payload);
      else if (type === 'move') await moveFruitLot(lot.id, payload);
      else await unclassifyFruitLot(lot.id, payload);
      await afterChange();
    } catch (e) {
      setError(errorText(e, 'No se pudo guardar el movimiento.'));
      setSaving(false);
    }
  }

  async function removeLot(lot) {
    if (!window.confirm(`¿Eliminar el lote ${lot.lot_number}? ${quantityCopy(selectedFruit?.storage_mode).delete}`)) return;
    setSaving(true);
    setError('');
    try {
      await deleteFruitLot(lot.id);
      await afterChange();
    } catch (e) {
      setError(errorText(e, 'No se pudo eliminar el lote.'));
      setSaving(false);
    }
  }

  const chambers = summary.chambers || [];
  const fruits = summary.fruits || [];
  const activeFruitId = fruitId && fruits.some((fruit) => fruit.id === fruitId) ? fruitId : (fruits[0]?.id || null);
  const selectedFruit = fruits.find((fruit) => fruit.id === activeFruitId) || null;
  const quantityOnly = selectedFruit?.storage_mode && selectedFruit.storage_mode !== 'calibers';
  const fruitLines = selectedFruit?.lines || [];
  const filtersActive = Boolean(filters.place || filters.associate || (!quantityOnly && filters.caliber));
  const labels = useMemo(() => caliberLabels(fruitLines), [fruitLines]);
  const caliberOptions = useMemo(() => {
    const names = new Map();
    fruitLines.forEach((line) => {
      if (isDiscardCaliberName(line.caliber_name)) return;
      const key = lineKey(line);
      if (!names.has(key)) names.set(key, labels.get(key) || (line.caliber_id ? (line.caliber_name || 'Calibre') : 'Sin clasificar'));
    });
    return [...names.entries()]
      .map(([key, name]) => ({ key, name }))
      .sort((a, b) => {
        if (a.key === 'unclassified') return 1;
        if (b.key === 'unclassified') return -1;
        return a.name.localeCompare(b.name, 'es', { numeric: true });
      });
  }, [fruitLines, labels]);
  const rows = useMemo(() => {
    const source = fruitLines.length > 0 ? fruitLines : null;
    if (!source) return (selectedFruit?.rows || []).filter((row) => !isDiscardCaliberName(row.name));
    const matched = source.filter((line) => {
      if (isDiscardCaliberName(line.caliber_name)) return false;
      if (!quantityOnly && filters.caliber && lineKey(line) !== filters.caliber) return false;
      if (filters.place && placeValue(line.location_kind, line.cold_room_id) !== filters.place) return false;
      if (!matchesAssociate(line.associate_name, line.not_associate, line.associate_number, filters.associate)) return false;
      return true;
    });
    return rowsFromLines(matched, quantityOnly, labels);
  }, [fruitLines, filters, quantityOnly, selectedFruit, labels]);

  useEffect(() => {
    if (!selectedKey || rows.some((row) => row.key === selectedKey)) return;
    setSelectedKey(null);
    setStock(null);
    setPanel(null);
    setDistribution(null);
    setMenuLotId(null);
  }, [rows, selectedKey]);

  const quantity = quantityCopy(selectedFruit?.storage_mode);
  const visibleLots = (stock?.lots || []).filter((lot) => (
    matchesAssociate(lot.associate_name, lot.not_associate, lot.associate_number, filters.associate)
    && (!filters.place || lotPlaceCents(lot, filters.place) > 0)
  ));
  const columnCount = 3 + chambers.length;
  const panelLot = panel?.lotId ? (stock?.lots || []).find((lot) => lot.id === panel.lotId) : null;
  const panelTitle = panel === 'count'
    ? 'Hacer inventario'
    : panel === 'reclassify'
    ? 'Recalificación de inventario'
    : panel?.type === 'view'
      ? `Distribución del lote ${distribution?.lot_number || panelLot?.lot_number || ''}`
      : panel?.type === 'move'
        ? 'Mover fruta'
        : panel?.type === 'classify'
          ? 'Clasificar'
          : panel?.type === 'unclassify'
            ? 'Devolver a sin clasificar'
            : panel?.type === 'edit'
              ? 'Corregir registro'
              : '';
  const panelSubtitle = panelLot ? `${panelLot.lot_number} · ${panelLot.associate_name}` : '';

  function exportExcel() {
    const matched = fruitLines.filter((line) => {
      if (isDiscardCaliberName(line.caliber_name)) return false;
      if (!quantityOnly && filters.caliber && lineKey(line) !== filters.caliber) return false;
      if (filters.place && placeValue(line.location_kind, line.cold_room_id) !== filters.place) return false;
      if (!matchesAssociate(line.associate_name, line.not_associate, line.associate_number, filters.associate)) return false;
      return true;
    });
    if (!rows.length && !matched.length) throw new Error('No hay inventario con los filtros actuales.');
    const summaryColumns = [
      { header: quantityOnly ? 'Existencia' : 'Calibre', value: (row) => row.name },
      { header: quantity.total, value: (row) => row.total_kg ?? '' },
      ...chambers.map((room) => ({
        header: room.name,
        value: (row) => row.by_chamber?.[room.id] ?? 0,
      })),
      { header: 'Cajas fuera de cámara', value: (row) => row.boxes_kg ?? 0 },
    ];
    return exportTableToExcel({
      filename: `inventario-${selectedFruit?.name || 'fruta'}`,
      sheets: [
        { name: 'Resumen', columns: summaryColumns, rows },
        {
          name: 'Detalle',
          columns: [
            { header: 'Fruta', value: () => selectedFruit?.name || '' },
            { header: quantityOnly ? 'Existencia' : 'Calibre', value: (line) => (quantityOnly ? 'Total' : (labels.get(lineKey(line)) || line.caliber_name || 'Sin clasificar')) },
            { header: 'Asociado', value: (line) => line.associate_name || '' },
            { header: 'Código de asociado', value: (line) => line.associate_number || '' },
            { header: 'Ubicación', value: (line) => (line.location_kind === 'boxes' ? 'Cajas fuera de cámara' : (chambers.find((room) => room.id === line.cold_room_id)?.name || 'Cámara')) },
            { header: 'Kilos', value: (line) => line.kilos || '' },
          ],
          rows: matched,
        },
      ],
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {fruits.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {fruits.map((fruit) => {
              const selected = fruit.id === activeFruitId;
              return (
                <button
                  key={fruit.id}
                  type="button"
                  onClick={() => chooseFruit(fruit.id)}
                  className={selected
                    ? 'rounded-lg bg-lime-700 px-3 py-1.5 text-sm font-semibold text-white'
                    : 'rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-sm font-medium text-lime-800 hover:bg-lime-50'}
                >
                  {fruit.name}{fruit.is_active ? '' : ' (inactiva)'}
                </button>
              );
            })}
          </div>
        ) : <div />}
        <div className="flex flex-wrap gap-2">
          {!readOnly ? <ExportExcelButton onExport={exportExcel} disabled={loading} /> : null}
          {!readOnly ? (
            <>
              <button type="button" onClick={openCount} className={PRIMARY_BUTTON_CLASS}>
                Hacer inventario
              </button>
              {quantityOnly ? null : (
                <button type="button" onClick={openReclassify} className="rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-semibold text-lime-800 hover:bg-lime-50">
                  Recalificación de inventario
                </button>
              )}
            </>
          ) : null}
        </div>
      </div>

      <SummaryCards rows={rows} chambers={chambers} suffix={quantity.suffix} />

      {error && !panel ? <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      <section className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <h4 className="text-sm font-semibold text-slate-800">{quantityOnly ? 'Inventario' : 'Inventario por calibre'}</h4>
          {filtersActive ? (
            <button type="button" onClick={() => setFilters(EMPTY_FILTERS)} className="text-sm font-medium text-lime-800">
              Limpiar filtros
            </button>
          ) : null}
        </div>
        <div className={`grid grid-cols-1 gap-3 ${quantityOnly ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
          {quantityOnly ? null : (
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-slate-500">Calibre</span>
              <select value={filters.caliber} onChange={(e) => setFilter('caliber', e.target.value)} className={INPUT_CLASS}>
                <option value="">Todos</option>
                {caliberOptions.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
              </select>
            </label>
          )}
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Ubicación</span>
            <select value={filters.place} onChange={(e) => setFilter('place', e.target.value)} className={INPUT_CLASS}>
              <option value="">Todas</option>
              <option value="boxes">Cajas fuera de cámara</option>
              {chambers.map((room) => (
                <option key={room.id} value={placeValue('chamber', room.id)}>
                  {room.name}{room.is_active ? '' : ' (inactiva)'}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">Asociado</span>
            <input value={filters.associate} onChange={(e) => setFilter('associate', e.target.value)} placeholder="Nombre o código" className={INPUT_CLASS} />
          </label>
        </div>
      <div className={`${selectedKey ? 'overflow-visible' : 'overflow-x-auto'} rounded-xl border border-slate-200 bg-white`}>
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">{quantityOnly ? 'Existencia' : 'Calibre'}</th>
              <th className="px-3 py-2 text-right font-medium">{quantity.total}</th>
              {chambers.map((room) => (
                <th key={room.id} className="px-3 py-2 text-right font-medium">
                  {room.name}{room.is_active ? '' : ' (inactiva)'}
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium">Cajas fuera de cámara</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={columnCount} className="px-3 py-6 text-center text-slate-500">Cargando...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={columnCount} className="px-3 py-6 text-center text-slate-500">{filtersActive ? 'Ninguna existencia coincide con los filtros.' : 'Todavía no hay fruta registrada.'}</td></tr>
            ) : rows.map((row) => {
              const selected = selectedKey === row.key;
              return (
                <Fragment key={row.key}>
                  <tr
                    onClick={() => openRow(row.key)}
                    className={`cursor-pointer border-t border-slate-100 ${selected ? 'border-l-2 border-l-lime-600 bg-[#f0f9f0]' : 'hover:bg-slate-50'}`}
                  >
                    <td className="px-3 py-2 font-medium text-slate-800">
                      <span className="inline-flex items-center gap-2">
                        <Chevron open={selected} />
                        {row.name}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatKg(row.total_kg)}</td>
                    {chambers.map((room) => (
                      <td key={room.id} className="px-3 py-2 text-right tabular-nums text-slate-700">
                        {formatKgCell(row.by_chamber?.[room.id])}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right tabular-nums text-slate-700">{formatKgCell(row.boxes_kg)}</td>
                  </tr>
                  {selected ? (
                    <tr className="border-t border-slate-100 bg-[#f0f9f0]">
                      <td colSpan={columnCount} className="px-3 py-3">
                        <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                          <header className="flex items-baseline justify-between gap-3">
                            <h5 className="text-sm font-semibold text-slate-800">
                              Lotes · {row.name}
                            </h5>
                            <span className="text-sm tabular-nums text-slate-600">{formatKg(row.total_kg)}{quantity.suffix}</span>
                          </header>
                          {stockLoading ? <p className="text-sm text-slate-500">Cargando lotes...</p> : null}
                          {stock && !stockLoading ? (
                            <table className="min-w-full text-sm">
                              <thead className="text-left text-slate-500">
                                <tr>
                                  <th className="px-2 py-1.5 font-medium">Lote</th>
                                  <th className="px-2 py-1.5 font-medium">Asociado</th>
                                  <th className="px-2 py-1.5 font-medium">Recepción</th>
                                  <th className="px-2 py-1.5 text-right font-medium">{quantity.total}</th>
                                  {chambers.map((room) => (
                                    <th key={room.id} className="px-2 py-1.5 text-right font-medium">{room.name}</th>
                                  ))}
                                  <th className="px-2 py-1.5 text-right font-medium">Cajas fuera de cámara</th>
                                  <th className="px-2 py-1.5 text-right font-medium">Acciones</th>
                                </tr>
                              </thead>
                              <tbody>
                                {visibleLots.length === 0 ? (
                                  <tr><td colSpan={5 + chambers.length} className="px-2 py-4 text-center text-slate-500">{filters.place || filters.associate ? 'Ningún lote coincide con los filtros.' : 'No hay lotes en esta fila.'}</td></tr>
                                ) : visibleLots.map((lot) => {
                                  const menuOpen = menuLotId === lot.id;
                                  const canClassify = !readOnly && !lot.selection_in_progress && stock.storage_mode === 'calibers' && stock.classification === 'unclassified';
                                  const canUnclassify = !readOnly && !lot.selection_in_progress && stock.storage_mode === 'calibers' && stock.classification !== 'unclassified' && stock.classification !== 'quantity';
                                  const canDelete = !readOnly && !lot.selection_in_progress && (stock.classification === 'unclassified' || stock.classification === 'quantity') && lot.fully_unclassified;
                                  return (
                                    <tr key={lot.id} className={`border-t border-slate-100 align-top ${panel?.lotId === lot.id ? 'bg-[#f0f9f0]' : ''}`}>
                                      <td className="px-2 py-2 font-medium">
                                        {lot.lot_number}
                                        {lot.selection_in_progress ? <span className="mt-0.5 block text-xs font-normal text-slate-500">En selección</span> : null}
                                      </td>
                                      <td className="px-2 py-2">
                                        {lot.associate_name}
                                        {lot.not_associate ? <span className="mt-0.5 block text-xs text-slate-500">No asociado</span> : null}
                                      </td>
                                      <td className="px-2 py-2">{formatDate(lot.received_on)}</td>
                                      <td className="px-2 py-2 text-right tabular-nums">{formatKg(lot.total_kg)}{quantity.suffix}</td>
                                      {chambers.map((room) => (
                                        <td key={room.id} className="px-2 py-2 text-right tabular-nums text-slate-700">
                                          {formatKgCell(lot.by_chamber?.[room.id])}
                                        </td>
                                      ))}
                                      <td className="px-2 py-2 text-right tabular-nums text-slate-700">{formatKgCell(lot.boxes_kg)}</td>
                                      <td className="px-2 py-2 text-right">
                                        <div className="relative inline-block" ref={menuOpen ? menuRef : null}>
                                          <button
                                            type="button"
                                            aria-label={`Acciones del lote ${lot.lot_number}`}
                                            aria-expanded={menuOpen}
                                            onClick={() => setMenuLotId(menuOpen ? null : lot.id)}
                                            className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 hover:bg-slate-50"
                                          >
                                            ⋯
                                          </button>
                                          {menuOpen ? (
                                            <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-slate-200 bg-white py-1 text-left text-sm">
                                              <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => openLotAction('view', lot)}>Ver distribución</button>
                                              {canClassify ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => openLotAction('classify', lot)}>Clasificar</button> : null}
                                              {!readOnly ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => openLotAction('move', lot)}>Mover</button> : null}
                                              {canUnclassify ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => openLotAction('unclassify', lot)}>Devolver a sin clasificar</button> : null}
                                              {!readOnly ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => openLotAction('edit', lot)}>Corregir registro</button> : null}
                                              {canDelete ? <button type="button" className="block w-full px-3 py-2 text-left text-rose-700 hover:bg-rose-50" onClick={() => openLotAction('delete', lot)}>Eliminar lote</button> : null}
                                            </div>
                                          ) : null}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      </section>

      {panel ? (
        <SidePanel title={panelTitle} subtitle={panelSubtitle} onClose={closePanel} wide={panel === 'count'}>
          {error ? <p className="mb-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
          {panel === 'count' ? (
            <FruitInventoryCount
              key={activeFruitId || 'count'}
              fruitId={activeFruitId}
              onClose={closePanel}
              onApplied={refreshInventory}
            />
          ) : null}
          {panel === 'reclassify' ? (
            <ReclassifyForm
              key={activeFruitId || 'reclass'}
              fruitId={activeFruitId}
              saving={saving}
              onCancel={closePanel}
              onSubmit={submitReclassify}
            />
          ) : null}
          {panel?.type === 'view' ? (
            <LotDistribution detail={distribution} loading={distributionLoading} labels={labels} />
          ) : null}
          {panelLot && panel.type !== 'view' ? (
            <LotAction
              panel={panel}
              lot={panelLot}
              classification={stock.classification}
              storageMode={stock.storage_mode}
              chambers={chambers}
              associates={associates}
              saving={saving}
              onCancel={closePanel}
              onEdit={(lot, payload) => submitEdit(lot, payload)}
              onTransfer={(lot, type, payload) => submitTransfer(lot, type, payload)}
            />
          ) : null}
        </SidePanel>
      ) : null}
    </div>
  );
}
