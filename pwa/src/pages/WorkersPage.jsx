import { useEffect, useState } from 'react';
import {
  createWorker,
  listAllWorkers,
  listWorkers,
  setWorkerActive,
  getWorkerVacation,
  addWorkerVacationDays,
  updateWorker,
} from '../services/workers.js';
import { listJobPositions } from '../services/jobPositions.js';
import { listCantons, listDistricts, listProvinces } from '../services/geo.js';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import ListPager from '../components/ListPager.jsx';
import { activeLabel, exportTableToExcel } from '../utils/tableExport.js';

const SELECTABLE_WORKER_TYPES = ['fijo', 'ocasional'];
/** Incluye recolector solo para filtrar / mostrar filas ya guardadas en BD. */
const WORKER_FILTER_TYPES = ['fijo', 'ocasional', 'recolector'];
const WORKER_TYPE_LABELS = {
  fijo: 'Fijo (salario mensual fijo)',
  ocasional: 'Ocasional (por horas)',
  recolector: 'Recolector (histórico)',
};
const ID_TYPES = ['nacional', 'extranjero'];
const ID_TYPE_LABELS = { nacional: 'Nacional', extranjero: 'Extranjero' };
const PHONE_ALLOWED_REGEX = /^[0-9+\-() ]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DEFAULT_FORM = {
  worker_type: 'fijo',
  first_name: '',
  last_name_1: '',
  last_name_2: '',
  id_type: 'nacional',
  id_number: '',
  phone: '',
  birth_date: '',
  email: '',
  province_id: '',
  canton_id: '',
  district_id: '',
  address: '',
  pay_basis: '',
  pay_rate: '',
  hired_on: '',
  salary_valid_from: '',
  position_ids: [],
  notes: '',
  clock_user_id: '',
};

function fullName(worker) {
  return [worker.first_name, worker.last_name_1, worker.last_name_2]
    .filter(Boolean)
    .join(' ');
}

function identityLabel(worker) {
  if (!worker.id_number) return '—';
  const type = ID_TYPE_LABELS[worker.id_type] || worker.id_type || '';
  return type ? `${type}: ${worker.id_number}` : worker.id_number;
}

function positionsLabel(worker) {
  const names = (worker.positions || []).map((p) => p.name).filter(Boolean);
  return names.length ? names.join(', ') : '—';
}

function workerToForm(worker) {
  return {
    worker_type: worker.worker_type || 'fijo',
    first_name: worker.first_name || '',
    last_name_1: worker.last_name_1 || '',
    last_name_2: worker.last_name_2 || '',
    id_type: worker.id_type || 'nacional',
    id_number: worker.id_number || '',
    phone: worker.phone || '',
    birth_date: worker.birth_date || '',
    email: worker.email || '',
    province_id: worker.province_id ? String(worker.province_id) : '',
    canton_id: worker.canton_id ? String(worker.canton_id) : '',
    district_id: worker.district_id ? String(worker.district_id) : '',
    address: worker.address || '',
    pay_basis: worker.pay_basis || '',
    pay_rate: worker.pay_rate ?? '',
    hired_on: worker.hired_on || '',
    salary_valid_from: worker.open_salary?.valid_from || '',
    position_ids: (worker.positions || []).map((p) => p.id),
    notes: worker.notes || '',
    clock_user_id: worker.clock_user_id || '',
  };
}

function VacationBox({ workerId, readOnly }) {
  const [data, setData] = useState(null);
  const [takenOn, setTakenOn] = useState('');
  const [days, setDays] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getWorkerVacation(workerId)
      .then((row) => { if (!cancelled) setData(row); })
      .catch((e) => { if (!cancelled) setError(e?.message || 'No se pudieron calcular las vacaciones.'); });
    return () => { cancelled = true; };
  }, [workerId]);

  async function register(event) {
    event.preventDefault();
    setError('');
    try {
      const row = await addWorkerVacationDays(workerId, { taken_on: takenOn, days: Number(days) });
      setData(row);
      setDays('');
    } catch (e) {
      setError(e?.message || 'No se pudieron registrar los días.');
    }
  }

  if (!data) return <p className="text-xs text-slate-600 lg:col-span-2">{error || 'Calculando vacaciones...'}</p>;
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm lg:col-span-2">
      <p className="font-medium text-slate-800">Vacaciones</p>
      {data.hired_on ? (
        <p className="mt-1 text-slate-700">
          Acumulados {data.earned_days} días · disfrutados {data.taken_days} · saldo {data.balance_days} días
          {' · '}{Number(data.balance_amount).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} colones
        </p>
      ) : (
        <p className="mt-1 text-slate-700">Indique la fecha de ingreso para acumular las vacaciones.</p>
      )}
      <p className="mt-1 text-xs text-slate-500">Dos semanas por cada cincuenta semanas de trabajo. El monto usa el salario diario vigente.</p>
      {!readOnly && data.hired_on ? (
        <form onSubmit={register} className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs">
            Fecha
            <input type="date" value={takenOn} onChange={(e) => setTakenOn(e.target.value)} required className="mt-1 block rounded border border-slate-300 px-2 py-1" />
          </label>
          <label className="text-xs">
            Días
            <input type="number" min="0.5" step="0.5" value={days} onChange={(e) => setDays(e.target.value)} required className="mt-1 block w-24 rounded border border-slate-300 px-2 py-1" />
          </label>
          <button type="submit" className="rounded border border-lime-700 px-3 py-1 text-xs font-medium text-lime-800">Registrar disfrute</button>
        </form>
      ) : null}
      {error ? <p className="mt-1 text-xs text-rose-700">{error}</p> : null}
    </div>
  );
}

export default function WorkersPage({ user }) {
  const [workers, setWorkers] = useState([]);
  const [workerTotal, setWorkerTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [activeFilter, setActiveFilter] = useState('true');
  const [typeFilter, setTypeFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [listError, setListError] = useState('');
  const [modalError, setModalError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [positions, setPositions] = useState([]);
  const [provinces, setProvinces] = useState([]);
  const [cantons, setCantons] = useState([]);
  const [districts, setDistricts] = useState([]);

  const readOnly = !isTenantAdmin(user);

  async function refresh() {
    setLoading(true);
    setListError('');
    try {
      const data = await listWorkers({
        active: activeFilter,
        type: typeFilter || undefined,
        search: searchTerm || undefined,
        limit: 50,
        offset: page * 50,
      });
      setWorkers(Array.isArray(data?.rows) ? data.rows : []);
      setWorkerTotal(Number(data?.total || 0));
    } catch (e) {
      setListError(e?.message || 'No se pudieron cargar los trabajadores.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(0);
  }, [activeFilter, typeFilter, searchTerm]);

  useEffect(() => {
    const t = setTimeout(() => {
      refresh();
    }, 200);
    return () => clearTimeout(t);
  }, [activeFilter, typeFilter, searchTerm, page]);

  useEffect(() => {
    let cancelled = false;
    listJobPositions({ active: 'all' })
      .then((rows) => {
        if (!cancelled) setPositions(rows || []);
      })
      .catch(() => {
        if (!cancelled) setPositions([]);
      });
    listProvinces()
      .then((rows) => {
        if (!cancelled) setProvinces(rows || []);
      })
      .catch(() => {
        if (!cancelled) setProvinces([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!form.province_id) {
      setCantons([]);
      return undefined;
    }
    let cancelled = false;
    listCantons(form.province_id)
      .then((rows) => {
        if (!cancelled) setCantons(rows || []);
      })
      .catch(() => {
        if (!cancelled) setCantons([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.province_id]);

  useEffect(() => {
    if (!form.canton_id) {
      setDistricts([]);
      return undefined;
    }
    let cancelled = false;
    listDistricts(form.canton_id)
      .then((rows) => {
        if (!cancelled) setDistricts(rows || []);
      })
      .catch(() => {
        if (!cancelled) setDistricts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.canton_id]);

  function resetForm() {
    setForm(DEFAULT_FORM);
    setEditingId(null);
  }

  function openCreate() {
    resetForm();
    setModalError('');
    setShowModal(true);
  }

  function openEdit(worker) {
    setEditingId(worker.id);
    setForm(workerToForm(worker));
    setModalError('');
    setShowModal(true);
  }

  function closeModal() {
    setShowModal(false);
    setModalError('');
    resetForm();
  }

  function onChange(field, value) {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'province_id') {
        next.canton_id = '';
        next.district_id = '';
      }
      if (field === 'canton_id') next.district_id = '';
      return next;
    });
  }

  function togglePosition(positionId) {
    setForm((prev) => {
      const selected = new Set(prev.position_ids);
      if (selected.has(positionId)) selected.delete(positionId);
      else selected.add(positionId);
      return { ...prev, position_ids: [...selected] };
    });
  }

  function validateForm() {
    const typeOk =
      SELECTABLE_WORKER_TYPES.includes(form.worker_type) ||
      (editingId && form.worker_type === 'recolector');
    if (!typeOk) {
      return 'Tipo de trabajador inválido.';
    }
    if (!String(form.first_name || '').trim()) {
      return 'El nombre es obligatorio.';
    }
    if (!ID_TYPES.includes(form.id_type)) {
      return 'Tipo de identificación inválido.';
    }
    if (!String(form.id_number || '').trim()) {
      return 'La identificación es obligatoria.';
    }
    if (!form.position_ids.length) {
      return 'Seleccione al menos un puesto.';
    }
    if (form.phone && !PHONE_ALLOWED_REGEX.test(form.phone.trim())) {
      return 'El teléfono solo puede contener números y caracteres como +, -, paréntesis y espacios.';
    }
    if (form.email && !EMAIL_RE.test(form.email.trim())) {
      return 'El correo no es válido.';
    }
    if (form.worker_type === 'fijo') {
      if (!/^\d+([.,]\d{1,2})?$/.test(String(form.pay_rate ?? '').trim())) {
        return 'Indique el salario mensual, con hasta dos decimales.';
      }
      if (!form.salary_valid_from) return 'Indique desde cuándo rige el salario.';
    }
    return null;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (readOnly) return;
    const validation = validateForm();
    if (validation) {
      setModalError(validation);
      return;
    }

    const payload = {
      first_name: form.first_name.trim(),
      last_name_1: form.last_name_1.trim() || null,
      last_name_2: form.last_name_2.trim() || null,
      id_type: form.id_type,
      id_number: form.id_number.trim(),
      phone: form.phone.trim() || null,
      birth_date: form.birth_date || null,
      email: form.email.trim() || null,
      province_id: form.province_id ? Number(form.province_id) : null,
      canton_id: form.canton_id ? Number(form.canton_id) : null,
      district_id: form.district_id ? Number(form.district_id) : null,
      address: form.address.trim() || null,
      pay_basis: form.worker_type === 'fijo' ? 'month' : null,
      pay_rate: form.worker_type === 'fijo'
        ? String(form.pay_rate).trim().replace(',', '.')
        : null,
      hired_on: form.hired_on || null,
      salary_valid_from: form.worker_type === 'fijo' ? form.salary_valid_from : null,
      position_ids: form.position_ids,
      notes: form.notes.trim() || null,
      clock_user_id: form.clock_user_id.trim() || null,
    };
    // Crear siempre envía tipo. Editar un legado "recolector" sin cambiar tipo: no enviar worker_type (la API solo acepta fijo/ocasional).
    if (!editingId || form.worker_type !== 'recolector') {
      payload.worker_type = form.worker_type;
    }

    setSaving(true);
    setModalError('');
    try {
      if (editingId) {
        await updateWorker(editingId, payload);
      } else {
        await createWorker(payload);
      }
      closeModal();
      await refresh();
    } catch (e2) {
      setModalError(e2?.message || 'No se pudo guardar el trabajador.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(worker) {
    if (readOnly) return;
    const action = worker.is_active ? 'inactivar' : 'activar';
    const ok = window.confirm(`¿Deseas ${action} este trabajador?`);
    if (!ok) return;

    setSaving(true);
    setListError('');
    try {
      await setWorkerActive(worker.id, !worker.is_active);
      await refresh();
    } catch (e) {
      setListError(e?.message || 'No se pudo actualizar el estado del trabajador.');
    } finally {
      setSaving(false);
    }
  }

  async function handleExportExcel() {
    const rows = await listAllWorkers({
      active: activeFilter,
      type: typeFilter || undefined,
      search: searchTerm || undefined,
    });
    return exportTableToExcel({
      filename: 'trabajadores',
      sheets: [
        {
          name: 'Trabajadores',
          columns: [
            { header: 'Nombre', value: (w) => fullName(w) },
            { header: 'Identificación', value: (w) => identityLabel(w) },
            { header: 'Tipo', value: (w) => WORKER_TYPE_LABELS[w.worker_type] || w.worker_type || '' },
            { header: 'Puestos', value: (w) => positionsLabel(w) },
            { header: 'Teléfono', value: (w) => w.phone || '—' },
            { header: 'Salario mensual', value: (w) => (w.worker_type === 'fijo' && w.pay_rate != null && w.pay_rate !== '' ? w.pay_rate : '—') },
            { header: 'Estado', value: (w) => activeLabel(w.is_active) },
          ],
          rows,
        },
      ],
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Trabajadores</h3>
          <p className="text-sm text-slate-600">Gestiona trabajadores por tipo, estado e identificación.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeFilter}
            onChange={(e) => setActiveFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="true">Activos</option>
            <option value="false">Inactivos</option>
            <option value="all">Todos</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">Todos los tipos</option>
            {WORKER_FILTER_TYPES.map((t) => (
              <option key={t} value={t}>
                {WORKER_TYPE_LABELS[t] || t}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por nombre o identificación"
            className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          {!readOnly ? <ExportExcelButton onExport={handleExportExcel} disabled={loading} /> : null}
          {!readOnly ? (
            <button
              type="button"
              onClick={openCreate}
              disabled={saving}
              className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              Crear trabajador
            </button>
          ) : null}
        </div>
      </header>

      {listError ? (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{listError}</p>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-slate-700">
            <tr>
              <th className="px-3 py-2 text-left">Nombre</th>
              <th className="px-3 py-2 text-left">Identificación</th>
              <th className="px-3 py-2 text-left">ID del reloj</th>
              <th className="px-3 py-2 text-left">Tipo</th>
              <th className="px-3 py-2 text-left">Puestos</th>
              <th className="px-3 py-2 text-left">Teléfono</th>
              <th className="px-3 py-2 text-left">Estado</th>
              <th className="px-3 py-2 text-left">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8} className="px-3 py-4 text-center text-slate-500">
                  Cargando trabajadores...
                </td>
              </tr>
            ) : workers.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-4 text-center text-slate-500">
                  No hay trabajadores para los filtros seleccionados.
                </td>
              </tr>
            ) : (
              workers.map((worker) => (
                <tr key={worker.id} className="border-t border-slate-200">
                  <td className="px-3 py-2 font-medium">{fullName(worker)}</td>
                  <td className="px-3 py-2">{identityLabel(worker)}</td>
                  <td className="px-3 py-2">{worker.clock_user_id || '—'}</td>
                  <td className="px-3 py-2 text-sm text-slate-800">
                    {WORKER_TYPE_LABELS[worker.worker_type] || worker.worker_type}
                  </td>
                  <td className="px-3 py-2">{positionsLabel(worker)}</td>
                  <td className="px-3 py-2">{worker.phone || '—'}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        worker.is_active ? 'bg-lime-100 text-lime-800' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {worker.is_active ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(worker)}
                        disabled={saving}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        {readOnly ? 'Ver' : 'Editar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(worker)}
                        disabled={readOnly || saving}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        {worker.is_active ? 'Inactivar' : 'Activar'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <ListPager page={page} pageSize={50} total={workerTotal} onPage={setPage} />

      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-base font-semibold text-slate-800">
                {readOnly ? 'Trabajador' : editingId ? 'Editar trabajador' : 'Crear trabajador'}
              </h4>
              <button
                type="button"
                onClick={closeModal}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                Cerrar
              </button>
            </div>

            <form onSubmit={handleSubmit} className={`grid grid-cols-1 gap-3 lg:grid-cols-2 ${readOnly ? 'pointer-events-none' : ''}`}>
              <label className="text-sm lg:col-span-2">
                <span className="mb-1 block font-medium">Tipo de trabajador *</span>
                <select
                  value={form.worker_type}
                  onChange={(e) => onChange('worker_type', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  {editingId && form.worker_type === 'recolector' ? (
                    <option value="recolector">Recolector (histórico en base de datos)</option>
                  ) : null}
                  {SELECTABLE_WORKER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {WORKER_TYPE_LABELS[t] || t}
                    </option>
                  ))}
                </select>
                {form.worker_type === 'fijo' ? (
                  <p className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-relaxed text-sky-950">
                    <strong>Trabajador fijo</strong> es quien tiene un <strong>salario mensual fijo</strong> en la planilla.
                    Si la persona cobra por <strong>horas</strong>, elija <strong>Ocasional</strong>.
                  </p>
                ) : (
                  <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700">
                    Use <strong>Ocasional</strong> cuando el pago sea por horas. El costo se calcula con la{' '}
                    <strong>tarifa por hora</strong> de cada labor.
                  </p>
                )}
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Nombre *</span>
                <input
                  value={form.first_name}
                  onChange={(e) => onChange('first_name', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Primer apellido</span>
                <input
                  value={form.last_name_1}
                  onChange={(e) => onChange('last_name_1', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Segundo apellido</span>
                <input
                  value={form.last_name_2}
                  onChange={(e) => onChange('last_name_2', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">ID del reloj</span>
                <input
                  value={form.clock_user_id}
                  onChange={(e) => onChange('clock_user_id', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
                <span className="mt-1 block text-xs text-slate-600">
                  Opcional. Úselo cuando la persona ya está registrada en el reloj. El nombre del reloj es corto y no alcanza para unirla solo.
                </span>
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Tipo de identificación *</span>
                <select
                  value={form.id_type}
                  onChange={(e) => onChange('id_type', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  {ID_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ID_TYPE_LABELS[t] || t}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Número de identificación *</span>
                <input
                  value={form.id_number}
                  onChange={(e) => onChange('id_number', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Teléfono</span>
                <input
                  type="tel"
                  inputMode="tel"
                  pattern="[0-9+\-() ]*"
                  value={form.phone}
                  onChange={(e) => onChange('phone', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Fecha de nacimiento</span>
                <input
                  type="date"
                  value={form.birth_date}
                  onChange={(e) => onChange('birth_date', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Correo</span>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => onChange('email', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Provincia</span>
                <select
                  value={form.province_id}
                  onChange={(e) => onChange('province_id', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="">Sin provincia</option>
                  {provinces.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Cantón</span>
                <select
                  value={form.canton_id}
                  onChange={(e) => onChange('canton_id', e.target.value)}
                  disabled={saving || !form.province_id}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="">Sin cantón</option>
                  {cantons.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Distrito</span>
                <select
                  value={form.district_id}
                  onChange={(e) => onChange('district_id', e.target.value)}
                  disabled={saving || !form.canton_id}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="">Sin distrito</option>
                  {districts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-sm">
                <span className="mb-1 block font-medium">Dirección exacta</span>
                <input
                  value={form.address}
                  onChange={(e) => onChange('address', e.target.value)}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              {form.worker_type === 'fijo' ? (
                <>
                  <label className="text-sm">
                    <span className="mb-1 block font-medium">Salario mensual (colones) *</span>
                    <input
                      inputMode="decimal"
                      value={form.pay_rate}
                      onChange={(e) => onChange('pay_rate', e.target.value)}
                      disabled={saving}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block font-medium">Vigente desde *</span>
                    <input
                      type="date"
                      value={form.salary_valid_from}
                      onChange={(e) => onChange('salary_valid_from', e.target.value)}
                      disabled={saving}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block font-medium">Fecha de ingreso</span>
                    <input
                      type="date"
                      value={form.hired_on}
                      onChange={(e) => onChange('hired_on', e.target.value)}
                      disabled={saving}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </label>
                  <p className="text-xs leading-relaxed text-slate-600 lg:col-span-2">
                    El salario mensual define el diario y las horas. La planilla lo usa por quincena. Una vigencia nueva cierra la anterior.
                    {(() => {
                      const monthly = Number(String(form.pay_rate).replace(',', '.'));
                      if (!Number.isFinite(monthly) || monthly < 0) return null;
                      const daily = monthly / 30;
                      const ordinary = daily / 8;
                      const money = (value) => value.toLocaleString('es-CR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
                      return ` Diario ${money(daily)}, ordinaria ${money(ordinary)}, extra ${money(ordinary * 1.5)}, feriado ${money(ordinary * 2)}, extra en feriado ${money(ordinary * 3)}.`;
                    })()}
                  </p>
                  {editingId ? <VacationBox workerId={editingId} readOnly={readOnly} /> : (
                    <p className="text-xs text-slate-600 lg:col-span-2">Las vacaciones se calculan después de guardar la fecha de ingreso.</p>
                  )}
                </>
              ) : (
                <p className="text-xs leading-relaxed text-slate-600 lg:col-span-2">
                  Las horas del ocasional salen del registro de jornadas. La tarifa por hora se indica al cerrar esas jornadas.
                </p>
              )}

              <fieldset className="text-sm lg:col-span-2">
                <legend className="mb-2 font-medium">Puestos *</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {positions
                    .filter((p) => p.is_active || form.position_ids.includes(p.id))
                    .map((p) => (
                      <label key={p.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={form.position_ids.includes(p.id)}
                          onChange={() => togglePosition(p.id)}
                          disabled={saving || (!p.is_active && !form.position_ids.includes(p.id))}
                        />
                        <span>
                          {p.name}
                          {p.is_active ? '' : ' (inactiva)'}
                        </span>
                      </label>
                    ))}
                </div>
                {positions.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">No hay puestos disponibles.</p>
                ) : null}
              </fieldset>

              <label className="text-sm lg:col-span-2">
                <span className="mb-1 block font-medium">Notas</span>
                <textarea
                  value={form.notes}
                  onChange={(e) => onChange('notes', e.target.value)}
                  disabled={saving}
                  rows={3}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>

              {modalError ? (
                <p className="lg:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                  {modalError}
                </p>
              ) : null}

              <div className="lg:col-span-2 flex flex-wrap items-center gap-2 pointer-events-auto">
                {readOnly ? null : (
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {editingId ? 'Guardar cambios' : 'Crear trabajador'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm"
                >
                  {readOnly ? 'Cerrar' : 'Cancelar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}

