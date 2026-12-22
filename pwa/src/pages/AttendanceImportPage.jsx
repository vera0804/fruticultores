import { useEffect, useMemo, useRef, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import { listJobPositions } from '../services/jobPositions.js';
import {
  addAttendancePunch,
  closeAttendanceImport,
  createAttendanceWorker,
  getAttendanceImport,
  getAttendanceMeta,
  getAttendanceSummary,
  ignoreAttendancePunch,
  listAttendanceImports,
  mapAttendancePerson,
  resolveAttendanceDay,
  uploadAttendanceXml,
} from '../services/attendanceImports.js';

const PRIMARY = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 disabled:opacity-60';

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function hours(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function statusLabel(status) {
  if (status === 'completa') return 'Completa';
  if (status === 'revision') return 'En revisión';
  if (status === 'permiso') return 'Permiso';
  if (status === 'ausencia') return 'Ausencia';
  if (status === 'sin_marca') return 'Sin marca';
  return status;
}

function timeLabel(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('es-CR', {
    timeZone: 'America/Costa_Rica',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

const EMPTY_WORKER = {
  worker_type: 'ocasional',
  first_name: '',
  last_name_1: '',
  id_type: 'nacional',
  id_number: '',
  pay_rate: '',
  salary_valid_from: '',
  hourly_rate: '',
  position_ids: [],
};

export default function AttendanceImportPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [imports, setImports] = useState([]);
  const [detail, setDetail] = useState(null);
  const [positions, setPositions] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [creatingFor, setCreatingFor] = useState(null);
  const [workerForm, setWorkerForm] = useState(EMPTY_WORKER);
  const [formError, setFormError] = useState('');
  const [closeError, setCloseError] = useState('');
  const [manual, setManual] = useState({});
  const [holidays, setHolidays] = useState([]);
  const [showHolidays, setShowHolidays] = useState(false);
  const fileInputRef = useRef(null);
  const [workers, setWorkers] = useState([]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [workerFilter, setWorkerFilter] = useState('');
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState('');

  async function refreshList() {
    const rows = await listAttendanceImports();
    setImports(Array.isArray(rows) ? rows : []);
  }

  useEffect(() => {
    refreshList().catch((err) => setError(err?.message || 'No se pudieron cargar las jornadas.'));
    listJobPositions({ active: 'true' })
      .then((rows) => setPositions(Array.isArray(rows) ? rows : []))
      .catch(() => setPositions([]));
    getAttendanceMeta()
      .then((meta) => {
        setHolidays(Array.isArray(meta?.holidays) ? meta.holidays : []);
        setWorkers(Array.isArray(meta?.workers) ? meta.workers : []);
      })
      .catch(() => {
        setHolidays([]);
        setWorkers([]);
      });
  }, []);

  async function loadSummary(event) {
    event?.preventDefault();
    setSummaryError('');
    if (!fromDate || !toDate) {
      setSummaryError('Indique el periodo desde y hasta.');
      return;
    }
    try {
      const data = await getAttendanceSummary({
        from_date: fromDate,
        to_date: toDate,
        worker_id: workerFilter,
      });
      setSummary(data);
    } catch (err) {
      setSummary(null);
      setSummaryError(err?.message || 'No se pudo armar el consolidado.');
    }
  }

  async function openImport(id) {
    setError('');
    setCloseError('');
    try {
      const row = await getAttendanceImport(id);
      setDetail(row);
    } catch (err) {
      setError(err?.message || 'No se pudo abrir el informe.');
    }
  }

  async function onFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || readOnly) return;
    setSaving(true);
    setError('');
    try {
      const xml = await file.text();
      const row = await uploadAttendanceXml({ file_name: file.name, xml });
      setDetail(row);
      await refreshList();
    } catch (err) {
      setError(err?.message || 'No se pudo leer el XML.');
    } finally {
      setSaving(false);
    }
  }

  async function savePerson(person, patch) {
    if (readOnly || !detail) return;
    setSaving(true);
    setError('');
    try {
      const row = await mapAttendancePerson(detail.id, person.device_user_id, {
        worker_id: patch.worker_id !== undefined ? patch.worker_id : person.worker_id,
        hourly_rate: patch.hourly_rate !== undefined ? patch.hourly_rate : person.hourly_rate,
      });
      setDetail(row);
      setCloseError('');
    } catch (err) {
      setError(err?.message || 'No se pudo unir el trabajador.');
    } finally {
      setSaving(false);
    }
  }

  async function saveManual(day, punchStatus) {
    const key = `${day.device_user_id}|${day.work_date}|${punchStatus}`;
    const time = manual[key];
    if (!time) {
      setError('Indique la hora de la marca manual.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const row = await addAttendancePunch(detail.id, {
        device_user_id: day.device_user_id,
        work_date: day.work_date,
        time,
        punch_status: punchStatus,
      });
      setDetail(row);
      setCloseError('');
    } catch (err) {
      setError(err?.message || 'No se pudo guardar la marca.');
    } finally {
      setSaving(false);
    }
  }

  async function markDay(day, resolution) {
    setSaving(true);
    setError('');
    try {
      const row = await resolveAttendanceDay(detail.id, day.id, resolution);
      setDetail(row);
      setCloseError('');
    } catch (err) {
      setError(err?.message || 'No se pudo confirmar el día.');
    } finally {
      setSaving(false);
    }
  }

  async function discardPunch(punchId) {
    setSaving(true);
    setError('');
    try {
      const row = await ignoreAttendancePunch(detail.id, punchId);
      setDetail(row);
      setCloseError('');
    } catch (err) {
      setError(err?.message || 'No se pudo descartar la marca.');
    } finally {
      setSaving(false);
    }
  }

  function validateWorkerForm() {
    if (!workerForm.first_name.trim()) return 'El nombre es obligatorio.';
    if (!workerForm.id_number.trim()) return 'La identificación es obligatoria.';
    if (!workerForm.position_ids.length) return 'Seleccione al menos un puesto.';
    if (workerForm.worker_type === 'fijo') {
      if (!/^\d+([.,]\d{1,2})?$/.test(String(workerForm.pay_rate ?? '').trim())) {
        return 'Indique el salario mensual, con hasta dos decimales.';
      }
      if (!workerForm.salary_valid_from) return 'Indique desde cuándo rige el salario.';
    } else if (!/^\d+([.,]\d{1,2})?$/.test(String(workerForm.hourly_rate ?? '').trim())) {
      return 'Indique la tarifa por hora, con hasta dos decimales.';
    }
    return null;
  }

  async function createWorker(event) {
    event.preventDefault();
    if (!creatingFor || readOnly) return;
    const validation = validateWorkerForm();
    if (validation) {
      setFormError(validation);
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const row = await createAttendanceWorker(detail.id, {
        device_user_id: creatingFor.device_user_id,
        worker_type: workerForm.worker_type,
        first_name: workerForm.first_name.trim() || creatingFor.device_name,
        last_name_1: workerForm.last_name_1.trim() || null,
        id_type: workerForm.id_type,
        id_number: workerForm.id_number.trim(),
        pay_rate: workerForm.worker_type === 'fijo' ? String(workerForm.pay_rate).trim().replace(',', '.') : null,
        salary_valid_from: workerForm.worker_type === 'fijo' ? workerForm.salary_valid_from : null,
        hourly_rate: workerForm.worker_type === 'ocasional' ? String(workerForm.hourly_rate).trim().replace(',', '.') : null,
        position_ids: workerForm.position_ids,
      });
      setDetail(row);
      setCreatingFor(null);
      setWorkerForm(EMPTY_WORKER);
      setFormError('');
      setCloseError('');
    } catch (err) {
      setFormError(err?.message || 'No se pudo crear el trabajador.');
    } finally {
      setSaving(false);
    }
  }

  function closeBlockReason() {
    const unmapped = (detail?.people || []).filter((person) => !person.worker_id);
    if (unmapped.length) {
      const names = unmapped.map((person) => `${person.device_name} (ID ${person.device_user_id})`).join(', ');
      return `Falta unir con un trabajador: ${names}.`;
    }
    const openDays = (detail?.days || []).filter((day) => day.status === 'revision' || day.status === 'sin_marca');
    if (openDays.length) {
      const first = openDays[0];
      const person = (detail.people || []).find((row) => row.device_user_id === first.device_user_id);
      const who = person?.worker_name || person?.device_name || first.device_user_id;
      return `Hay ${openDays.length} día${openDays.length === 1 ? '' : 's'} incompleto${openDays.length === 1 ? '' : 's'}. El primero es ${who} el ${first.work_date}. Confirme la hora que faltó, un permiso o una ausencia.`;
    }
    for (const person of detail?.people || []) {
      const worked = (detail.days || []).some((day) => day.device_user_id === person.device_user_id && day.status === 'completa');
      if (person.worker_type === 'ocasional' && worked && (person.hourly_rate == null || Number(person.hourly_rate) < 0)) {
        return `Indique la tarifa por hora de ${person.worker_name || person.device_name}.`;
      }
      if (person.worker_type === 'fijo' && (person.monthly_amount == null || Number(person.monthly_amount) < 0)) {
        return `Defina el salario mensual de ${person.worker_name || person.device_name}.`;
      }
    }
    return null;
  }

  async function closeReport() {
    if (!detail || readOnly) return;
    const localReason = closeBlockReason();
    if (localReason) {
      setCloseError(localReason);
      return;
    }
    setSaving(true);
    setCloseError('');
    try {
      const row = await closeAttendanceImport(detail.id);
      setDetail(row);
      await refreshList();
    } catch (err) {
      setCloseError(err?.message || 'No se pudo cerrar el informe.');
    } finally {
      setSaving(false);
    }
  }

  const daysByPerson = useMemo(() => {
    const map = new Map();
    for (const day of detail?.days || []) {
      if (!map.has(day.device_user_id)) map.set(day.device_user_id, []);
      map.get(day.device_user_id).push(day);
    }
    return map;
  }, [detail]);

  const open = detail?.status === 'abierto';

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header>
        <h3 className="text-base font-semibold text-lime-800">Registro de jornadas</h3>
        <p className="text-sm text-slate-600">
          Suba el XML y una cada ID del reloj con un trabajador. El nombre del reloj es corto y no alcanza para unirlo solo.
          El ocasional cobra las horas de la jornada cerrada. El fijo solo deja extras, sábado, domingo o feriado obligatorio.
        </p>
      </header>

      <form onSubmit={loadSummary} className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 md:grid-cols-4">
        <label className="text-sm">Desde
          <input type="date" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
        </label>
        <label className="text-sm">Hasta
          <input type="date" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={toDate} onChange={(event) => setToDate(event.target.value)} />
        </label>
        <label className="text-sm">Trabajador
          <select className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerFilter} onChange={(event) => setWorkerFilter(event.target.value)}>
            <option value="">Todos</option>
            {workers.map((worker) => (
              <option key={worker.id} value={worker.id}>{worker.display_name}</option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button type="submit" className={PRIMARY}>Ver consolidado</button>
        </div>
        {summaryError ? <p className="md:col-span-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{summaryError}</p> : null}
      </form>

      {summary ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-left">
              <tr>
                <th className="px-3 py-2">Trabajador</th>
                <th className="px-3 py-2">Tipo</th>
                <th className="px-3 py-2">Días</th>
                <th className="px-3 py-2">Horas</th>
                <th className="px-3 py-2">Extra</th>
                <th className="px-3 py-2">Feriado</th>
                <th className="px-3 py-2">A pagar</th>
              </tr>
            </thead>
            <tbody>
              {summary.workers.length === 0 ? (
                <tr><td colSpan={7} className="px-3 py-4 text-center text-slate-500">No hay jornadas cerradas en ese periodo.</td></tr>
              ) : summary.workers.map((row) => (
                <tr key={row.worker_id} className="border-t border-slate-100">
                  <td className="px-3 py-2">{row.worker_name}</td>
                  <td className="px-3 py-2">{row.worker_type === 'fijo' ? 'Fijo' : 'Ocasional'}</td>
                  <td className="px-3 py-2">{row.days_worked}</td>
                  <td className="px-3 py-2">{hours(row.hours)}</td>
                  <td className="px-3 py-2">{hours(row.extra_hours)}</td>
                  <td className="px-3 py-2">{hours(row.holiday_hours)}</td>
                  <td className="px-3 py-2">{money(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-3 py-2 text-sm font-medium">Total a pagar {money(summary.total_amount)}. En el fijo este monto es solo extras, sábado, domingo y feriado obligatorio. El salario mensual sigue en la planilla.</p>
        </div>
      ) : null}

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <h4 className="text-sm font-semibold text-slate-800">Calendario de feriados</h4>
          <button type="button" className={OUTLINE} onClick={() => setShowHolidays((open) => !open)}>
            {showHolidays ? 'Ocultar feriados' : 'Ver feriados'}
          </button>
        </div>
        {showHolidays ? (
          <div className="overflow-x-auto border-t border-slate-100">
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
                  <tr><td colSpan={3} className="px-3 py-3 text-slate-500">No hay feriados cargados.</td></tr>
                ) : holidays.map((row) => (
                  <tr key={`${row.year || 'cada'}-${row.month}-${row.day}`} className="border-t border-slate-100">
                    <td className="px-3 py-2">{row.day}/{row.month}{row.year ? `/${row.year}` : ''}</td>
                    <td className="px-3 py-2">{row.name}</td>
                    <td className="px-3 py-2">{row.pay_kind === 'obligatorio' ? 'Pago obligatorio' : 'Pago no obligatorio'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      {!readOnly ? (
        <div className="text-sm">
          <span className="mb-1 block font-medium">Archivo XML del reloj</span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xml,text/xml"
            onChange={onFile}
            disabled={saving}
            className="hidden"
          />
          <button
            type="button"
            className={PRIMARY}
            disabled={saving}
            onClick={() => fileInputRef.current?.click()}
          >
            Elegir archivo
          </button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-left">
            <tr>
              <th className="px-3 py-2">Archivo</th>
              <th className="px-3 py-2">Marcas desde</th>
              <th className="px-3 py-2">Marcas hasta</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {imports.length === 0 ? (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">Todavía no hay cargas del reloj.</td></tr>
            ) : imports.map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="px-3 py-2">{row.file_name}</td>
                <td className="px-3 py-2">{row.observed_from || '—'}</td>
                <td className="px-3 py-2">{row.observed_to || '—'}</td>
                <td className="px-3 py-2">{row.status === 'cerrado' ? 'Cerrado' : 'Abierto'}</td>
                <td className="px-3 py-2 text-right">
                  <button type="button" className={OUTLINE} onClick={() => openImport(row.id)}>Abrir</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
            <p><strong>{detail.file_name}</strong> · {detail.punch_count} marcas · {detail.status === 'cerrado' ? 'Cerrado' : 'Abierto'}</p>
            {detail.period_from ? <p>El archivo indica del {detail.period_from} al {detail.period_to}. Las marcas llegan del {detail.observed_from} al {detail.observed_to}.</p> : null}
            {detail.close_summary ? <p className="mt-1 font-medium">{detail.close_summary}</p> : null}
            {detail.manual_punches?.length ? (
              <ul className="mt-2 list-disc pl-5">
                {detail.manual_punches.map((punch) => (
                  <li key={`${punch.device_user_id}-${punch.punched_at}-${punch.punch_status}`}>
                    {punch.worker_name || punch.device_name}: {punch.punch_status} manual a las {timeLabel(punch.punched_at)}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          {(detail.people || []).map((person) => (
            <section key={person.device_user_id} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-40">
                  <p className="text-sm font-semibold">ID {person.device_user_id} · {person.device_name}</p>
                  {person.suggested_worker_name && !person.worker_id ? (
                    <p className="text-xs text-amber-800">Posible coincidencia: {person.suggested_worker_name}. Confírmela; el nombre del reloj no basta.</p>
                  ) : null}
                </div>
                <label className="text-sm">
                  <span className="mb-1 block">Trabajador</span>
                  <select
                    className="rounded-lg border border-slate-300 px-2 py-2"
                    value={person.worker_id || ''}
                    disabled={readOnly || !open || saving}
                    onChange={(event) => savePerson(person, { worker_id: event.target.value || null })}
                  >
                    <option value="">Sin unir</option>
                    {(detail.workers || []).map((worker) => (
                      <option key={worker.id} value={worker.id}>
                        {worker.display_name} · {worker.worker_type}{worker.clock_user_id ? ` · reloj ${worker.clock_user_id}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {person.worker_type === 'ocasional' ? (
                  <label className="text-sm">
                    <span className="mb-1 block">Tarifa por hora</span>
                    <input
                      key={`${person.device_user_id}-${person.hourly_rate ?? ''}`}
                      className="w-28 rounded-lg border border-slate-300 px-2 py-2"
                      defaultValue={person.hourly_rate ?? ''}
                      disabled={readOnly || !open || saving}
                      onBlur={(event) => savePerson(person, { hourly_rate: event.target.value })}
                    />
                  </label>
                ) : null}
                {person.worker_type === 'fijo' && person.rates ? (
                  <p className="text-xs text-slate-600">
                    Salario {money(person.monthly_amount)}. Hora ordinaria {money(person.rates.ordinary_hour)}, extra {money(person.rates.extra_hour)}, feriado {money(person.rates.holiday_hour)}, extra en feriado {money(person.rates.holiday_extra_hour)}.
                  </p>
                ) : null}
                {!readOnly && open && !person.worker_id ? (
                  <button
                    type="button"
                    className={OUTLINE}
                    onClick={() => {
                      setCreatingFor(person);
                      setWorkerForm({ ...EMPTY_WORKER, first_name: person.device_name });
                      setFormError('');
                    }}
                  >
                    Crear trabajador
                  </button>
                ) : null}
              </div>

              {creatingFor?.device_user_id === person.device_user_id ? (
                <form onSubmit={createWorker} className="mt-3 space-y-3 rounded-xl border border-lime-200 bg-lime-50 p-4">
                  <h4 className="font-semibold text-lime-900">Nuevo trabajador para el ID {creatingFor.device_user_id}</h4>
                  <p className="text-sm text-slate-700">El nombre del reloj es {creatingFor.device_name}. Complete la ficha. El ID del reloj queda guardado.</p>
                  {formError ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{formError}</p> : null}
                  <div className="grid gap-2 md:grid-cols-2">
                    <label className="text-sm">Tipo
                      <select className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerForm.worker_type} onChange={(event) => setWorkerForm((form) => ({ ...form, worker_type: event.target.value }))}>
                        <option value="ocasional">Ocasional</option>
                        <option value="fijo">Fijo</option>
                      </select>
                    </label>
                    <label className="text-sm">Nombre
                      <input className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerForm.first_name} onChange={(event) => setWorkerForm((form) => ({ ...form, first_name: event.target.value }))} />
                    </label>
                    <label className="text-sm">Primer apellido
                      <input className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerForm.last_name_1} onChange={(event) => setWorkerForm((form) => ({ ...form, last_name_1: event.target.value }))} />
                    </label>
                    <label className="text-sm">Identificación
                      <input className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerForm.id_number} onChange={(event) => setWorkerForm((form) => ({ ...form, id_number: event.target.value }))} />
                    </label>
                    {workerForm.worker_type === 'fijo' ? (
                      <>
                        <label className="text-sm">Salario mensual
                          <input className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerForm.pay_rate} onChange={(event) => setWorkerForm((form) => ({ ...form, pay_rate: event.target.value }))} />
                        </label>
                        <label className="text-sm">Salario vigente desde
                          <input type="date" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerForm.salary_valid_from} onChange={(event) => setWorkerForm((form) => ({ ...form, salary_valid_from: event.target.value }))} />
                        </label>
                      </>
                    ) : (
                      <label className="text-sm">Tarifa por hora
                        <input className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2" value={workerForm.hourly_rate} onChange={(event) => setWorkerForm((form) => ({ ...form, hourly_rate: event.target.value }))} />
                      </label>
                    )}
                  </div>
                  <fieldset className="text-sm">
                    <legend className="font-medium">Puestos</legend>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {positions.map((position) => (
                        <label key={position.id} className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={workerForm.position_ids.includes(position.id)}
                            onChange={() => setWorkerForm((form) => ({
                              ...form,
                              position_ids: form.position_ids.includes(position.id)
                                ? form.position_ids.filter((id) => id !== position.id)
                                : [...form.position_ids, position.id],
                            }))}
                          />
                          {position.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="flex gap-2">
                    <button type="submit" className={PRIMARY} disabled={saving}>Guardar trabajador</button>
                    <button type="button" className={OUTLINE} onClick={() => { setCreatingFor(null); setFormError(''); }}>Cancelar</button>
                  </div>
                </form>
              ) : null}

              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-50 text-left">
                    <tr>
                      <th className="px-2 py-1">Fecha</th>
                      <th className="px-2 py-1">Estado</th>
                      <th className="px-2 py-1">Horas</th>
                      <th className="px-2 py-1">Ordinarias</th>
                      <th className="px-2 py-1">Extra</th>
                      <th className="px-2 py-1">Feriado</th>
                      <th className="px-2 py-1">Monto</th>
                      <th className="px-2 py-1">Marcas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(daysByPerson.get(person.device_user_id) || []).map((day) => {
                      const dayPunches = (detail.punches || []).filter((punch) => punch.device_user_id === day.device_user_id && punch.work_date === day.work_date && !punch.ignored);
                      const needsReview = day.status === 'revision' || day.status === 'sin_marca';
                      return (
                        <tr key={day.id} className="border-t border-slate-100 align-top">
                          <td className="px-2 py-2">{day.work_date}</td>
                          <td className="px-2 py-2">
                            {statusLabel(day.status)}
                            {day.review_reason ? <p className="text-amber-800">{day.review_reason}</p> : null}
                          </td>
                          <td className="px-2 py-2">{hours(day.worked_hours)}</td>
                          <td className="px-2 py-2">{hours(day.ordinary_hours)}</td>
                          <td className="px-2 py-2">{hours(Number(day.extra_hours) + Number(day.holiday_extra_hours))}</td>
                          <td className="px-2 py-2">{hours(day.holiday_hours)}</td>
                          <td className="px-2 py-2">{money(day.amount)}</td>
                          <td className="px-2 py-2">
                            <ul>
                              {dayPunches.map((punch) => (
                                <li key={punch.id}>
                                  {punch.punch_status} {timeLabel(punch.punched_at)}{punch.source === 'manual' ? ' · manual' : ''}
                                  {!readOnly && open ? (
                                    <button type="button" className="ml-2 text-rose-700 underline" onClick={() => discardPunch(punch.id)}>Descartar</button>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                            {!readOnly && open && needsReview ? (
                              <div className="mt-2 flex flex-wrap gap-2">
                                <input
                                  type="time"
                                  className="rounded border border-slate-300 px-1 py-1"
                                  onChange={(event) => setManual((current) => ({ ...current, [`${day.device_user_id}|${day.work_date}|entrada`]: event.target.value }))}
                                />
                                <button type="button" className={OUTLINE} disabled={saving} onClick={() => saveManual(day, 'entrada')}>Poner entrada</button>
                                <input
                                  type="time"
                                  className="rounded border border-slate-300 px-1 py-1"
                                  onChange={(event) => setManual((current) => ({ ...current, [`${day.device_user_id}|${day.work_date}|salida`]: event.target.value }))}
                                />
                                <button type="button" className={OUTLINE} disabled={saving} onClick={() => saveManual(day, 'salida')}>Poner salida</button>
                                <button type="button" className={OUTLINE} disabled={saving} onClick={() => markDay(day, 'permiso')}>Permiso</button>
                                <button type="button" className={OUTLINE} disabled={saving} onClick={() => markDay(day, 'ausencia')}>Ausencia</button>
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          {!readOnly && open ? (
            <div className="space-y-2">
              {closeError ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{closeError}</p> : null}
              <button type="button" className={PRIMARY} disabled={saving} onClick={closeReport}>
                Cerrar informe
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
