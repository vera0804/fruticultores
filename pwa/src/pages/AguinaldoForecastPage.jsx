import { useCallback, useEffect, useMemo, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  calculateAguinaldoPeriod,
  payAguinaldoPeriod,
  previewAguinaldoForecast,
  updateAguinaldoStatementStatus,
} from '../services/aguinaldosApi.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { exportTableToExcel } from '../utils/tableExport.js';

function fmtMoney(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(d) {
  if (!d) return '—';
  return String(d).slice(0, 10);
}

function defaultClosingYear() {
  const iso = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
  const [year, month] = iso.split('-').map(Number);
  return month === 12 ? year + 1 : year;
}

const STATUS_LABEL = {
  calculado: 'Previsión',
  pagado: 'Pagado',
  cancelado: 'Cancelado',
};

const TYPE_LABEL = {
  fijo: 'Fijo',
  ocasional: 'Ocasional',
};

export default function AguinaldoForecastPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [legalNovYear, setLegalNovYear] = useState(() => String(defaultClosingYear()));
  const [filterWorkerId, setFilterWorkerId] = useState('');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadPreview = useCallback(async () => {
    const year = Number(legalNovYear);
    if (!Number.isInteger(year) || year < 2000) {
      setError('Año de cierre (30 de noviembre) inválido.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await previewAguinaldoForecast({ legal_nov_year: year });
      setPreview(data);
    } catch (e) {
      setPreview(null);
      setError(e?.message || 'No se pudo calcular la previsión.');
    } finally {
      setLoading(false);
    }
  }, [legalNovYear]);

  useEffect(() => {
    loadPreview();
  }, [loadPreview]);

  const rows = useMemo(() => {
    const list = preview?.workers || [];
    if (!filterWorkerId) return list;
    return list.filter((row) => row.worker_id === filterWorkerId);
  }, [preview, filterWorkerId]);

  const unsaved = (preview?.workers || []).some(
    (row) => row.earned_total > 0 && (!row.statement_id || row.needs_update)
  );

  async function handleSave() {
    if (readOnly) return;
    setSaving(true);
    setError('');
    try {
      const data = await calculateAguinaldoPeriod({ legal_nov_year: Number(legalNovYear) });
      setPreview(data);
    } catch (e) {
      setError(e?.message || 'No se pudo guardar la previsión.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePayOne(row) {
    if (readOnly) return;
    if (!row.statement_id || row.needs_update) {
      setError('Guarde la previsión actualizada antes de pagar.');
      return;
    }
    if (!window.confirm(`¿Pagar el aguinaldo de ${row.worker_name}? Ese pago sí queda como gasto.`)) return;
    setSaving(true);
    setError('');
    try {
      await updateAguinaldoStatementStatus(row.statement_id, 'pagado');
      await loadPreview();
    } catch (e) {
      setError(e?.message || 'No se pudo registrar el pago.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePayAll() {
    if (readOnly) return;
    if (unsaved) {
      setError('Guarde la previsión actualizada antes de pagar.');
      return;
    }
    if (!window.confirm('¿Pagar el aguinaldo de todos los trabajadores con previsión? Esos pagos sí quedan como gasto.')) return;
    setSaving(true);
    setError('');
    try {
      const data = await payAguinaldoPeriod({ legal_nov_year: Number(legalNovYear) });
      setPreview(data);
    } catch (e) {
      setError(e?.message || 'No se pudo registrar el pago.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
        <h3 className="text-base font-semibold text-lime-800">Previsiones de aguinaldo</h3>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Esta pantalla muestra cuánto le correspondería a cada trabajador por aguinaldo, según lo ganado
          del <strong>1 de diciembre al 30 de noviembre</strong>. El monto es lo ganado dividido entre 12.
          Mientras sea previsión, no es un gasto. Si la asociación decide pagarlo, use Pagar: ese pago sí queda como gasto.
        </p>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          En el fijo entra el salario, el bono y las horas adicionales. En el ocasional entra lo de las jornadas cerradas.
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block font-medium">Año de cierre (30 de noviembre)</span>
            <input
              type="number"
              min="2000"
              max="2100"
              step="1"
              value={legalNovYear}
              onChange={(e) => setLegalNovYear(e.target.value)}
              className="w-40 rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
          <p className="text-sm text-slate-600">
            Periodo {fmtDate(preview?.legal_period_from)} → {fmtDate(preview?.legal_period_to)}
            {preview?.as_of ? ` · ganado hasta ${fmtDate(preview.as_of)}` : ''}
          </p>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-xs font-medium uppercase text-slate-500">Previsión</p>
            <p className="text-lg font-semibold text-slate-800">{fmtMoney(preview?.projected_total)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-xs font-medium uppercase text-slate-500">Pagado</p>
            <p className="text-lg font-semibold text-slate-800">{fmtMoney(preview?.paid_total)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-xs font-medium uppercase text-slate-500">Pendiente</p>
            <p className="text-lg font-semibold text-slate-800">{fmtMoney(preview?.pending_total)}</p>
          </div>
        </div>

        {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}

        {!readOnly ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving || loading}
              onClick={handleSave}
              className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              Guardar previsión
            </button>
            <button
              type="button"
              disabled={saving || loading || unsaved}
              onClick={handlePayAll}
              className="rounded-lg border border-lime-700 px-4 py-2 text-sm font-semibold text-lime-800 disabled:opacity-60"
            >
              Pagar todos
            </button>
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-lime-800">Aguinaldo por trabajador</h3>
          {!readOnly ? (
            <ExportExcelButton
              onExport={() => {
                if (!rows.length) throw new Error('No hay previsiones con los filtros actuales.');
                return exportTableToExcel({
                  filename: 'previsiones-aguinaldo',
                  sheets: [{
                    name: 'Aguinaldo',
                    columns: [
                      { header: 'Trabajador', value: (row) => row.worker_name || '' },
                      { header: 'Tipo', value: (row) => TYPE_LABEL[row.worker_type] || row.worker_type || '' },
                      { header: 'Ganado', value: (row) => row.earned_total ?? '' },
                      { header: 'Aguinaldo', value: (row) => row.aguinaldo_amount ?? '' },
                      { header: 'Estado', value: (row) => STATUS_LABEL[row.status] || 'Sin guardar' },
                      { header: 'Pagado el', value: (row) => fmtDate(row.paid_on) },
                    ],
                    rows,
                  }],
                });
              }}
              disabled={loading}
            />
          ) : null}
        </div>

        <div className="mt-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-600">Trabajador</span>
            <select
              value={filterWorkerId}
              onChange={(e) => setFilterWorkerId(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            >
              <option value="">Todos</option>
              {(preview?.workers || []).map((row) => (
                <option key={row.worker_id} value={row.worker_id}>
                  {row.worker_name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Trabajador</th>
                <th className="px-3 py-2">Tipo</th>
                <th className="px-3 py-2">Ganado</th>
                <th className="px-3 py-2">Aguinaldo</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">Cargando…</td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    No hay ganado en este periodo para proyectar aguinaldo.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.worker_id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 font-medium">{row.worker_name || '—'}</td>
                    <td className="px-3 py-2">{TYPE_LABEL[row.worker_type] || row.worker_type}</td>
                    <td className="px-3 py-2">{fmtMoney(row.earned_total)}</td>
                    <td className="px-3 py-2 font-medium">{fmtMoney(row.aguinaldo_amount)}</td>
                    <td className="px-3 py-2">
                      {row.status === 'pagado'
                        ? `Pagado ${fmtDate(row.paid_on)}`
                        : row.needs_update
                          ? 'Previsión desactualizada'
                          : STATUS_LABEL[row.status] || 'Sin guardar'}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {!readOnly && row.status !== 'pagado' ? (
                        <button
                          type="button"
                          disabled={saving || !row.statement_id || row.needs_update}
                          className="text-xs font-semibold text-emerald-800 underline disabled:text-slate-400 disabled:no-underline"
                          onClick={() => handlePayOne(row)}
                        >
                          Pagar
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
