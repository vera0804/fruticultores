import { useEffect, useMemo, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  createLaborEntriesBulk,
  createLaborEntry,
  getLaborEntriesMeta,
  getLaborSummaryByWorker,
  listLaborEntries,
  setLaborEntryActive,
  updateLaborEntry,
} from '../services/laborEntries.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { activeLabel, exportTableToExcel, isoDate } from '../utils/tableExport.js';

const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';

const EMPTY_FORM = {
  worker_id: '',
  work_date: '',
  from_date: '',
  to_date: '',
  is_bulk: false,
  qty: '',
  rate_applied: '',
  notes: '',
};

function dateToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

function workerName(row) {
  return [row?.first_name, row?.last_name_1, row?.last_name_2].filter(Boolean).join(' ');
}

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function hoursLabel(row) {
  const qty = Number(row?.qty);
  const shown = Number.isFinite(qty) ? qty.toLocaleString('es-CR', { maximumFractionDigits: 3 }) : '—';
  if (String(row?.unit || '').toLowerCase() === 'hora') return shown;
  const unit = String(row?.unit || '').trim();
  return unit ? `${shown} ${unit}` : shown;
}

function laborPayKindLabel(kind) {
  if (kind === 'extra') return 'Extra 1,5';
  if (kind === 'feriado') return 'Feriado 2';
  if (kind === 'extra_feriado') return 'Extra en feriado 3';
  if (kind === 'ordinaria') return 'Ordinaria';
  return '';
}

function historyNote(row) {
  const parts = [];
  if (row?.labor_type_name) parts.push(row.labor_type_name);
  if (row?.lot_name) parts.push(row.lot_name);
  else if (row?.farm_name) parts.push(row.farm_name);
  return parts.join(' · ');
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];

function holidayLabel(row) {
  const date = `${row.day} de ${MONTHS[row.month - 1] || ''}`;
  return row.year ? `${date} de ${row.year}` : date;
}

function payKindLabel(kind) {
  return kind === 'obligatorio' ? 'Pago obligatorio' : 'Pago no obligatorio';
}

function holidayOnDate(holidays, iso) {
  if (!iso) return null;
  const [year, month, day] = String(iso).split('-').map(Number);
  if (!year || !month || !day) return null;
  return holidays.find((row) => row.year === year && row.month === month && row.day === day)
    || holidays.find((row) => row.year == null && row.month === month && row.day === day)
    || null;
}

function buildDates(fromDate, toDate) {
  if (!fromDate || !toDate || fromDate > toDate) return [];
  const out = [];
  const current = new Date(`${fromDate}T12:00:00`);
  const end = new Date(`${toDate}T12:00:00`);
  while (current <= end) {
    out.push(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(current));
    current.setDate(current.getDate() + 1);
  }
  return out;
}

export default function LaborEntriesPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [summary, setSummary] = useState([]);
  const [filters, setFilters] = useState({ fromDate: '', toDate: '', workerId: '', active: 'true' });
  const [form, setForm] = useState({ ...EMPTY_FORM, work_date: dateToday() });
  const [editing, setEditing] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');

  const bulkDates = useMemo(
    () => (form.is_bulk ? buildDates(form.from_date, form.to_date) : []),
    [form.is_bulk, form.from_date, form.to_date]
  );
  const selectedHoliday = holidayOnDate(holidays, form.is_bulk ? '' : form.work_date);
  const bulkHolidays = bulkDates
    .map((iso) => ({ iso, holiday: holidayOnDate(holidays, iso) }))
    .filter((row) => row.holiday);

  async function refresh() {
    const query = {
      from_date: filters.fromDate,
      to_date: filters.toDate,
      worker_id: filters.workerId,
      active: filters.active === '' ? undefined : filters.active,
    };
    const [list, byWorker] = await Promise.all([
      listLaborEntries(query),
      getLaborSummaryByWorker(query),
    ]);
    setRows(Array.isArray(list) ? list : list?.rows || []);
    setSummary(Array.isArray(byWorker) ? byWorker : byWorker?.rows || []);
  }

  useEffect(() => {
    let cancelled = false;
    getLaborEntriesMeta()
      .then((meta) => {
        if (!cancelled) {
          setWorkers(meta?.workers || []);
          setHolidays(Array.isArray(meta?.holidays) ? meta.holidays : []);
        }
      })
      .catch(() => {
        if (!cancelled) setWorkers([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError('');
    refresh()
      .catch((e) => {
        if (!cancelled) setError(e?.message || 'No se pudo cargar el registro de labores.');
      });
    return () => {
      cancelled = true;
    };
  }, [filters.fromDate, filters.toDate, filters.workerId, filters.active]);

  function openNew() {
    setEditing(null);
    setForm({ ...EMPTY_FORM, work_date: dateToday() });
    setModalError('');
    setShowModal(true);
  }

  function openEdit(row) {
    setEditing(row);
    setForm({
      worker_id: row.worker_id || '',
      work_date: isoDate(row.work_date),
      from_date: '',
      to_date: '',
      is_bulk: false,
      qty: row.qty ?? '',
      rate_applied: row.rate_applied ?? '',
      notes: row.notes || '',
    });
    setModalError('');
    setShowModal(true);
  }

  function validate() {
    if (!form.worker_id) return 'El trabajador ocasional es obligatorio.';
    const hours = Number(form.qty);
    if (!Number.isFinite(hours) || hours <= 0) return 'Las horas deben ser mayores que 0.';
    const rate = Number(form.rate_applied);
    if (form.rate_applied === '' || !Number.isFinite(rate) || rate < 0) {
      return 'La tarifa por hora debe ser mayor o igual a 0.';
    }
    if (form.is_bulk && !editing) {
      if (!form.from_date || !form.to_date) return 'Indica el rango de fechas.';
      if (form.from_date > form.to_date) return 'El rango de fechas no es válido.';
      if (!bulkDates.length) return 'El rango no tiene días.';
    } else if (!form.work_date) {
      return 'La fecha es obligatoria.';
    }
    return '';
  }

  async function submit(event) {
    event.preventDefault();
    if (readOnly) return;
    const message = validate();
    if (message) {
      setModalError(message);
      return;
    }
    const base = {
      worker_id: form.worker_id,
      qty: Number(form.qty),
      rate_applied: Number(form.rate_applied),
      notes: form.notes.trim() || null,
      unit: 'hora',
    };
    setSaving(true);
    setModalError('');
    try {
      if (editing) {
        await updateLaborEntry(editing.id, { ...base, work_date: form.work_date });
      } else if (form.is_bulk) {
        await createLaborEntriesBulk({
          ...base,
          from_date: form.from_date,
          to_date: form.to_date,
          daily_items: bulkDates.map((work_date) => ({ work_date, qty: Number(form.qty) })),
        });
      } else {
        await createLaborEntry({ ...base, work_date: form.work_date });
      }
      setShowModal(false);
      await refresh();
    } catch (e) {
      setModalError(e?.message || 'No se pudo guardar el registro.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(row) {
    if (readOnly) return;
    const action = row.is_active ? 'inactivar' : 'activar';
    if (!window.confirm(`¿Deseas ${action} este registro?`)) return;
    setSaving(true);
    setError('');
    try {
      await setLaborEntryActive(row.id, !row.is_active);
      await refresh();
    } catch (e) {
      setError(e?.message || 'No se pudo actualizar el estado.');
    } finally {
      setSaving(false);
    }
  }

  function exportExcel() {
    return exportTableToExcel({
      filename: 'registro-labores',
      sheets: [
        {
          name: 'Labores',
          columns: [
            { header: 'Fecha', value: (r) => isoDate(r.work_date) },
            { header: 'Trabajador', value: workerName },
            { header: 'Horas', value: (r) => hoursLabel(r) },
            { header: 'Tarifa', value: (r) => money(r.rate_applied) },
            { header: 'Monto', value: (r) => money(r.amount) },
            { header: 'Notas', value: (r) => r.notes || '' },
            { header: 'Estado', value: (r) => activeLabel(r.is_active) },
          ],
          rows,
        },
      ],
    });
  }

  const legacyEdit = editing && (editing.cost_scope !== 'association' || String(editing.unit || '').toLowerCase() !== 'hora');

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Registro de labores</h3>
          <p className="text-sm text-slate-600">
            Horas de trabajadores ocasionales. De lunes a jueves las primeras 10 son ordinarias y el resto va a 1,5. El viernes el tope es 8. El feriado obligatorio se paga a 2 y las extras de ese día a 3. El trabajador fijo se paga con el salario de la planilla.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!readOnly ? <ExportExcelButton onExport={exportExcel} disabled={!rows.length} /> : null}
          {!readOnly ? (
            <button type="button" onClick={openNew} className={PRIMARY_BUTTON_CLASS}>
              Nueva labor
            </button>
          ) : null}
        </div>
      </header>

      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-3 py-2">
          <h4 className="text-sm font-semibold text-slate-800">Calendario de feriados</h4>
          <p className="mt-0.5 text-xs text-slate-500">
            Jueves Santo y Viernes Santo son del 2027. Las demás fechas se repiten cada año.
          </p>
        </div>
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">Fecha</th>
              <th className="px-3 py-2 font-medium">Celebración</th>
              <th className="px-3 py-2 font-medium">Tipo de pago</th>
            </tr>
          </thead>
          <tbody>
            {holidays.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-3 py-3 text-slate-500">No hay feriados cargados.</td>
              </tr>
            ) : holidays.map((row) => (
              <tr key={`${row.year || 'cada'}-${row.month}-${row.day}`} className="border-t border-slate-100">
                <td className="px-3 py-2">{holidayLabel(row)}</td>
                <td className="px-3 py-2">{row.name}</td>
                <td className="px-3 py-2">{payKindLabel(row.pay_kind)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <label className="text-sm">
          <span className="mb-1 block font-medium">Desde</span>
          <input type="date" value={filters.fromDate} onChange={(e) => setFilters((f) => ({ ...f, fromDate: e.target.value }))} className={INPUT_CLASS} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Hasta</span>
          <input type="date" value={filters.toDate} onChange={(e) => setFilters((f) => ({ ...f, toDate: e.target.value }))} className={INPUT_CLASS} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Trabajador</span>
          <select value={filters.workerId} onChange={(e) => setFilters((f) => ({ ...f, workerId: e.target.value }))} className={INPUT_CLASS}>
            <option value="">Todos los ocasionales</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>{w.display_name}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Estado</span>
          <select value={filters.active} onChange={(e) => setFilters((f) => ({ ...f, active: e.target.value }))} className={INPUT_CLASS}>
            <option value="true">Activos</option>
            <option value="false">Inactivos</option>
            <option value="">Todos</option>
          </select>
        </label>
      </div>

      {error ? <p className="text-sm text-red-700">{error}</p> : null}

      {summary.length ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <h4 className="mb-2 text-sm font-semibold text-slate-800">Resumen por trabajador</h4>
          <ul className="space-y-1 text-sm text-slate-700">
            {summary.map((row) => (
              <li key={row.worker_id} className="flex justify-between gap-3">
                <span>{row.worker_name}</span>
                <span>{money(row.total_amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Trabajador</th>
              <th className="px-3 py-2">Horas</th>
              <th className="px-3 py-2">Tarifa</th>
              <th className="px-3 py-2">Monto</th>
              <th className="px-3 py-2">Notas</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">No hay labores en este filtro.</td>
              </tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="px-3 py-2">{isoDate(row.work_date)}</td>
                <td className="px-3 py-2">
                  {workerName(row)}
                  {historyNote(row) ? <p className="text-xs text-slate-500">{historyNote(row)}</p> : null}
                </td>
                <td className="px-3 py-2">
                  {hoursLabel(row)}
                  {laborPayKindLabel(row.pay_kind) ? (
                    <p className="text-xs text-slate-500">{laborPayKindLabel(row.pay_kind)}</p>
                  ) : null}
                </td>
                <td className="px-3 py-2">{money(row.rate_applied)}</td>
                <td className="px-3 py-2">{money(row.amount)}</td>
                <td className="px-3 py-2">{row.notes || '—'}</td>
                <td className="px-3 py-2 text-right">
                  {!readOnly ? (
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => openEdit(row)} disabled={saving} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">Editar</button>
                      <button type="button" onClick={() => toggleActive(row)} disabled={saving} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">
                        {row.is_active ? 'Inactivar' : 'Activar'}
                      </button>
                    </div>
                  ) : activeLabel(row.is_active)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <div className="w-full max-w-xl rounded-xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-base font-semibold text-slate-800">{editing ? 'Editar labor' : 'Nueva labor'}</h4>
              <button type="button" onClick={() => setShowModal(false)} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">Cerrar</button>
            </div>
            {legacyEdit ? (
              <p className="mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Este registro es anterior. Al guardarlo queda por horas, sin finca y sin tipo de labor.
              </p>
            ) : null}
            <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm sm:col-span-2">
                <span className="mb-1 block font-medium">Trabajador ocasional</span>
                <select value={form.worker_id} onChange={(e) => setForm((f) => ({ ...f, worker_id: e.target.value }))} className={INPUT_CLASS} disabled={saving}>
                  <option value="">Selecciona</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>{w.display_name}</option>
                  ))}
                </select>
              </label>
              {!editing ? (
                <label className="inline-flex items-center gap-2 text-sm sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={form.is_bulk}
                    onChange={(e) => setForm((f) => ({ ...f, is_bulk: e.target.checked }))}
                    disabled={saving}
                  />
                  Varios días, con las mismas horas y la misma tarifa
                </label>
              ) : null}
              {form.is_bulk && !editing ? (
                <>
                  <label className="text-sm">
                    <span className="mb-1 block font-medium">Desde</span>
                    <input type="date" value={form.from_date} onChange={(e) => setForm((f) => ({ ...f, from_date: e.target.value }))} className={INPUT_CLASS} disabled={saving} />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block font-medium">Hasta</span>
                    <input type="date" value={form.to_date} onChange={(e) => setForm((f) => ({ ...f, to_date: e.target.value }))} className={INPUT_CLASS} disabled={saving} />
                  </label>
                </>
              ) : (
                <label className="text-sm sm:col-span-2">
                  <span className="mb-1 block font-medium">Fecha</span>
                  <input type="date" value={form.work_date} onChange={(e) => setForm((f) => ({ ...f, work_date: e.target.value }))} className={INPUT_CLASS} disabled={saving} />
                  {selectedHoliday ? (
                    <span className="mt-1 block text-xs text-slate-600">
                      {selectedHoliday.name}. {payKindLabel(selectedHoliday.pay_kind)}.
                    </span>
                  ) : null}
                </label>
              )}
              {bulkHolidays.length ? (
                <p className="text-xs text-slate-600 sm:col-span-2">
                  En ese rango hay feriados: {bulkHolidays.map((row) => `${row.iso} ${row.holiday.name} (${payKindLabel(row.holiday.pay_kind)})`).join('; ')}.
                </p>
              ) : null}
              <label className="text-sm">
                <span className="mb-1 block font-medium">Horas</span>
                <input type="number" min="0" step="0.001" value={form.qty} onChange={(e) => setForm((f) => ({ ...f, qty: e.target.value }))} className={INPUT_CLASS} disabled={saving} />
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Tarifa por hora</span>
                <input type="number" min="0" step="0.01" value={form.rate_applied} onChange={(e) => setForm((f) => ({ ...f, rate_applied: e.target.value }))} className={INPUT_CLASS} disabled={saving} />
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="mb-1 block font-medium">Notas</span>
                <textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} className={INPUT_CLASS} rows={2} disabled={saving} />
              </label>
              {modalError ? <p className="text-sm text-red-700 sm:col-span-2">{modalError}</p> : null}
              <div className="flex justify-end gap-2 sm:col-span-2">
                <button type="button" onClick={() => setShowModal(false)} className={OUTLINE_BUTTON_CLASS}>Cancelar</button>
                <button type="submit" disabled={saving || readOnly} className={PRIMARY_BUTTON_CLASS}>
                  {saving ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
