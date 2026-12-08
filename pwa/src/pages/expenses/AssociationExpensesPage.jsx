import { useEffect, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { isTenantAdmin } from '../../layouts/dashboardMenuData.js';
import ExpenseCategoryCombo from './ExpenseCategoryCombo.jsx';
import FxRateUsdField from '../../shared/FxRateUsdField.jsx';
import {
  createAssociationExpense,
  getAssociationExpense,
  listAssociationExpenses,
  setAssociationExpenseActive,
  updateAssociationExpense,
} from '../../services/associationExpensesApi.js';
import { enqueuePendingJob, listPendingJobs, removePendingJob } from '../../offline/expensesSyncStore.js';
import { usePendingSyncIds } from '../../hooks/usePendingSyncIds.js';
import ListPager from '../../components/ListPager.jsx';
import ExportExcelButton from '../../components/ExportExcelButton.jsx';
import { exportTableToExcel, fetchAllPaginatedRows } from '../../utils/tableExport.js';

const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';

function currentMonth() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
  return today.slice(0, 7);
}

function todayCostaRica() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

function formatDate(value) {
  const [year, month, day] = String(value || '').slice(0, 10).split('-');
  if (!year || !month || !day) return value || '—';
  return `${day}/${month}/${year}`;
}

function formatMoney(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return amount.toLocaleString('es-CR', { style: 'currency', currency: 'CRC' });
}

function emptyForm() {
  return {
    exp_date: todayCostaRica(),
    category_id: '',
    description: '',
    supplier_name: '',
    invoice_number: '',
    currency: 'CRC',
    amount_input: '',
    fx_rate: '',
  };
}

function isNetworkish(error) {
  return !navigator.onLine || /failed to fetch|network|sin conexión/i.test(String(error?.message || ''));
}

export default function AssociationExpensesPage() {
  const { user } = useAuth();
  const canWrite = isTenantAdmin(user);
  const [month, setMonth] = useState(currentMonth);
  const [categoryId, setCategoryId] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [data, setData] = useState({ rows: [], categories: [], total_crc: 0, row_total: 0 });
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  async function flushQueue() {
    const jobs = await listPendingJobs('association_expenses');
    for (const job of jobs) {
      const payload = job.payload;
      try {
        if (payload.kind === 'create') await createAssociationExpense(payload.body);
        else if (payload.kind === 'update') await updateAssociationExpense(payload.id, payload.body);
        else if (payload.kind === 'active') await setAssociationExpenseActive(payload.id, payload.is_active);
        await removePendingJob('association_expenses', job.id);
      } catch {
        /* sigue en cola */
      }
    }
  }

  const { pendingCount, refresh: refreshPending } = usePendingSyncIds('association_expenses', { flush: flushQueue });

  async function load() {
    setLoading(true);
    setError('');
    try {
      const next = await listAssociationExpenses({
        month,
        category_id: categoryId,
        include_inactive: includeInactive ? 'true' : '',
        limit: 50,
        offset: page * 50,
      });
      setData({
        rows: Array.isArray(next?.rows) ? next.rows : [],
        categories: Array.isArray(next?.categories) ? next.categories : [],
        total_crc: Number(next?.total_crc || 0),
        row_total: Number(next?.row_total || 0),
      });
    } catch (err) {
      setError(err?.message || 'No se pudo cargar el historial.');
      setData({ rows: [], categories: [], total_crc: 0, row_total: 0 });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(0);
  }, [month, categoryId, includeInactive]);

  useEffect(() => {
    load();
  }, [month, categoryId, includeInactive, page]);

  function openCreate() {
    setEditingId('');
    setForm(emptyForm());
    setFormError('');
    setFormOpen(true);
  }

  async function openEdit(row) {
    setFormError('');
    setSaving(true);
    try {
      const saved = await getAssociationExpense(row.id);
      setEditingId(saved.id);
      setForm({
        exp_date: String(saved.exp_date || '').slice(0, 10),
        category_id: saved.category_id || '',
        description: saved.description || '',
        supplier_name: saved.supplier_name || '',
        invoice_number: saved.invoice_number || '',
        currency: saved.currency || 'CRC',
        amount_input: saved.amount_input != null ? String(saved.amount_input) : '',
        fx_rate: saved.fx_rate != null ? String(saved.fx_rate) : '',
      });
      setFormOpen(true);
    } catch (err) {
      setError(err?.message || 'No se pudo abrir el gasto.');
    } finally {
      setSaving(false);
    }
  }

  function buildBody() {
    const body = {
      exp_date: form.exp_date,
      category_id: form.category_id,
      description: form.description.trim(),
      supplier_name: form.supplier_name.trim(),
      invoice_number: form.invoice_number.trim(),
      currency: form.currency,
      amount_input: Number(String(form.amount_input).replace(',', '.')),
    };
    if (form.currency === 'USD') body.fx_rate = Number(String(form.fx_rate).replace(',', '.'));
    return body;
  }

  async function handleSave(event) {
    event.preventDefault();
    setFormError('');
    if (!form.category_id) {
      setFormError('Elija la categoría.');
      return;
    }
    if (!form.exp_date) {
      setFormError('Indique la fecha.');
      return;
    }
    if (!Number.isFinite(Number(String(form.amount_input).replace(',', '.')))) {
      setFormError('Indique un monto válido.');
      return;
    }
    setSaving(true);
    const body = buildBody();
    try {
      if (editingId) await updateAssociationExpense(editingId, body);
      else await createAssociationExpense(body);
      setFormOpen(false);
      await load();
    } catch (err) {
      if (isNetworkish(err)) {
        try {
          await enqueuePendingJob('association_expenses', {
            kind: editingId ? 'update' : 'create',
            id: editingId,
            body,
          });
          await refreshPending();
          setFormError('Sin conexión: el gasto quedó en cola y se envía al volver la red.');
        } catch {
          setFormError(err?.message || 'No se pudo guardar.');
        }
      } else {
        setFormError(err?.message || 'No se pudo guardar.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleActive(row, isActive) {
    const question = isActive
      ? 'Este gasto vuelve a contarse en el total del mes.'
      : 'Este gasto deja de contarse en el total del mes.';
    if (!window.confirm(question)) return;
    setSaving(true);
    setError('');
    try {
      await setAssociationExpenseActive(row.id, isActive);
      await load();
    } catch (err) {
      if (isNetworkish(err)) {
        try {
          await enqueuePendingJob('association_expenses', { kind: 'active', id: row.id, is_active: isActive });
          await refreshPending();
          setError('Sin conexión: el cambio quedó en cola.');
        } catch {
          setError(err?.message || 'No se pudo actualizar el gasto.');
        }
      } else {
        setError(err?.message || 'No se pudo actualizar el gasto.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function exportExcel() {
    const listed = await fetchAllPaginatedRows(async (pageInfo) => {
      const next = await listAssociationExpenses({
        month,
        category_id: categoryId,
        include_inactive: includeInactive ? 'true' : '',
        limit: pageInfo.limit,
        offset: pageInfo.offset,
      });
      return { rows: next?.rows || [], total: next?.row_total || 0 };
    });
    if (!listed.length) throw new Error('No hay gastos con los filtros actuales.');
    return exportTableToExcel({
      filename: `gastos-${month}`,
      sheets: [{
        name: 'Gastos',
        columns: [
          { header: 'Fecha', value: (row) => row.exp_date || '' },
          { header: 'Categoría', value: (row) => row.category || '' },
          { header: 'Descripción', value: (row) => row.description || '' },
          { header: 'Proveedor', value: (row) => row.supplier_name || '' },
          { header: 'Factura', value: (row) => row.invoice_number || '' },
          { header: 'Moneda', value: (row) => row.currency || '' },
          { header: 'Monto', value: (row) => row.amount_input ?? '' },
          { header: 'Monto CRC', value: (row) => row.amount_crc ?? '' },
          { header: 'Estado', value: (row) => (row.is_active === false ? 'Anulado' : 'Activo') },
        ],
        rows: listed,
      }],
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-3">
          <label className="block text-sm text-slate-700">
            Mes
            <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className={`${INPUT_CLASS} mt-1`} />
          </label>
          <label className="block min-w-52 text-sm text-slate-700">
            Categoría
            <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className={`${INPUT_CLASS} mt-1`}>
              <option value="">Todas</option>
              {data.categories.map((category) => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />
            Ver anulados
          </label>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <ExportExcelButton onExport={exportExcel} disabled={loading} />
            <button type="button" onClick={openCreate} className={PRIMARY_BUTTON_CLASS}>Registrar gasto</button>
          </div>
        ) : null}
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <p className="text-xs uppercase text-slate-500">Total del mes</p>
        <p className="text-xl font-semibold text-slate-900">{formatMoney(data.total_crc)}</p>
      </div>

      {pendingCount > 0 ? (
        <button
          type="button"
          onClick={() => flushQueue().then(() => refreshPending()).then(() => load())}
          className="text-sm font-medium text-lime-800"
        >
          Hay {pendingCount} gasto{pendingCount === 1 ? '' : 's'} pendiente{pendingCount === 1 ? '' : 's'} de enviar. Reintentar.
        </button>
      ) : null}
      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Fecha</th>
              <th className="px-3 py-2 font-medium">Categoría</th>
              <th className="px-3 py-2 font-medium">Descripción</th>
              <th className="px-3 py-2 font-medium">Proveedor</th>
              <th className="px-3 py-2 font-medium">Factura</th>
              <th className="px-3 py-2 text-right font-medium">Monto</th>
              <th className="px-3 py-2 font-medium">Acción</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="px-3 py-3 text-slate-500">Cargando...</td></tr>
            ) : data.rows.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-3 text-slate-500">Este mes no tiene gastos con ese filtro.</td></tr>
            ) : data.rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(row.exp_date)}</td>
                  <td className="px-3 py-2">{row.category}</td>
                  <td className="px-3 py-2">
                    {row.description || '—'}
                    {row.is_active ? null : <div className="text-xs text-rose-700">Anulado</div>}
                  </td>
                  <td className="px-3 py-2">{row.supplier_name || '—'}</td>
                  <td className="px-3 py-2">{row.invoice_number || '—'}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {formatMoney(row.amount_crc)}
                    {row.currency === 'USD' ? (
                      <div className="text-xs text-slate-500">{Number(row.amount_usd).toLocaleString('es-CR', { style: 'currency', currency: 'USD' })}</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-2">
                      {canWrite ? (
                        <>
                          <button type="button" onClick={() => openEdit(row)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Editar</button>
                          <button type="button" onClick={() => handleActive(row, !row.is_active)} disabled={saving} className={OUTLINE_BUTTON_CLASS}>
                            {row.is_active ? 'Anular' : 'Activar'}
                          </button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListPager page={page} pageSize={50} total={data.row_total} onPage={setPage} />

      {formOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4">
          <form onSubmit={handleSave} className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-5 text-slate-800 shadow-xl">
            <h3 className="text-base font-semibold">{editingId ? 'Editar gasto' : 'Registrar gasto'}</h3>
            <label className="block text-sm">
              Fecha
              <input type="date" value={form.exp_date} onChange={(event) => setForm((current) => ({ ...current, exp_date: event.target.value }))} className={`${INPUT_CLASS} mt-1`} />
            </label>
            <div className="text-sm">
              Categoría
              <div className="mt-1">
                <ExpenseCategoryCombo
                  valueId={form.category_id}
                  onValueChange={(category_id) => setForm((current) => ({ ...current, category_id }))}
                />
              </div>
            </div>
            <label className="block text-sm">
              Descripción
              <input value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} className={`${INPUT_CLASS} mt-1`} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                Proveedor
                <input value={form.supplier_name} onChange={(event) => setForm((current) => ({ ...current, supplier_name: event.target.value }))} className={`${INPUT_CLASS} mt-1`} />
              </label>
              <label className="block text-sm">
                Factura
                <input value={form.invoice_number} onChange={(event) => setForm((current) => ({ ...current, invoice_number: event.target.value }))} className={`${INPUT_CLASS} mt-1`} />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                Moneda
                <select value={form.currency} onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value }))} className={`${INPUT_CLASS} mt-1`}>
                  <option value="CRC">Colones</option>
                  <option value="USD">Dólares</option>
                </select>
              </label>
              <label className="block text-sm">
                Monto
                <input inputMode="decimal" value={form.amount_input} onChange={(event) => setForm((current) => ({ ...current, amount_input: event.target.value }))} className={`${INPUT_CLASS} mt-1`} />
              </label>
            </div>
            {form.currency === 'USD' ? (
              <FxRateUsdField
                required
                referenceDate={form.exp_date}
                value={form.fx_rate}
                onChange={(fx_rate) => setForm((current) => ({ ...current, fx_rate }))}
              />
            ) : null}
            {formError ? <p className="text-sm text-rose-800">{formError}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setFormOpen(false)} className={OUTLINE_BUTTON_CLASS}>Cancelar</button>
              <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>{saving ? 'Guardando...' : 'Guardar'}</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
