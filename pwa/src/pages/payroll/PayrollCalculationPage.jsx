import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { isTenantAdmin } from '../../layouts/dashboardMenuData.js';
import { listAllWorkers } from '../../services/workers.js';
import { getLaborEntriesMeta } from '../../services/laborEntries.js';
import {
  calculatePayrollSlip,
  getPayrollSlip,
  listPayrollSlips,
  recalculatePayrollSlip,
  updatePayrollSlipStatus,
} from '../../services/payrollSlipsApi.js';
import ExportExcelButton from '../../components/ExportExcelButton.jsx';
import { exportTableToExcel } from '../../utils/tableExport.js';

function quincenaRange(ym, which) {
  if (!ym || ym.length < 7) return { from: '', to: '' };
  const [y, m] = ym.split('-').map(Number);
  const month = String(m).padStart(2, '0');
  if (String(which) === '1') return { from: `${y}-${month}-01`, to: `${y}-${month}-15` };
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${month}-16`, to: `${y}-${month}-${String(last).padStart(2, '0')}` };
}

function fmtMoney(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(d) {
  if (!d) return '—';
  return String(d).slice(0, 10);
}

function SlipDetail({ row }) {
  if (!row?.segments && !row?.hour_lines && !row?.deduction_lines && !row?.lot_allocations) {
    return <p>Cargando detalle…</p>;
  }
  return (
    <div className="space-y-2">
      {row.base_amount != null ? (
        <p>
          Base {fmtMoney(row.base_amount)} · bono {fmtMoney(row.bonus_amount)} · horas {fmtMoney(row.hours_amount)}
          {' · '}renta {fmtMoney(row.income_tax_amount)}
          {Number(row.income_tax_adjustment) > 0 ? ` · devolución ${fmtMoney(row.income_tax_adjustment)}` : ''}
          {' · '}neto {fmtMoney(row.net_pay)}
          {' · '}aguinaldo apartado {fmtMoney(row.aguinaldo_provision)}
          {row.vacation_days != null ? ` · vacaciones ${row.vacation_days} días (${fmtMoney(row.vacation_amount)})` : ''}
        </p>
      ) : null}
      {Array.isArray(row.segments) && row.segments.length ? (
        <ul>
          {row.segments.map((segment) => (
            <li key={`${segment.segment_from}-${segment.segment_to}`}>
              {segment.segment_from} a {segment.segment_to}: {segment.days}/{segment.quincena_days} de medio mes {fmtMoney(Number(segment.monthly_amount) / 2)} = {fmtMoney(segment.amount)}
            </li>
          ))}
        </ul>
      ) : null}
      {Array.isArray(row.hour_lines) && row.hour_lines.length ? (
        <ul>
          {row.hour_lines.map((line) => (
            <li key={line.work_date}>
              {line.work_date} · {line.day_kind === 'holiday' ? 'Feriado' : line.day_kind === 'rest' ? 'Descanso' : 'Normal'}
              {Number(line.surcharge_amount) > 0 ? ` · recargo ×${line.display_factor} ${fmtMoney(line.surcharge_amount)}` : ''}
              {Number(line.extra_hours) > 0 ? ` · ${line.extra_hours} h ×${line.extra_factor} ${fmtMoney(line.extra_amount)}` : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {Array.isArray(row.deduction_lines) && row.deduction_lines.length ? (
        <ul>
          {row.deduction_lines.map((line) => (
            <li key={`${line.side}-${line.name}`}>
              {line.side === 'employer' ? 'Patrono' : 'Trabajador'} · {line.name} {line.pct}% = {fmtMoney(line.amount)}
            </li>
          ))}
        </ul>
      ) : null}
      {Array.isArray(row.lot_allocations) && row.lot_allocations.length ? (
        <ul>
          {row.lot_allocations.map((allocation) => (
            <li key={allocation.id}>
              {allocation.lot_name || 'Finca'} — {fmtMoney(allocation.amount_allocated)} ({Number(allocation.allocation_pct).toFixed(2)} %)
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const STATUS_LABEL = {
  calculada: 'Calculada',
  pagada: 'Pagada',
  cancelada: 'Cancelada',
};

function holidayOnDate(holidays, iso) {
  if (!iso) return null;
  const [year, month, day] = String(iso).split('-').map(Number);
  if (!year || !month || !day) return null;
  return holidays.find((row) => row.year === year && row.month === month && row.day === day)
    || holidays.find((row) => row.year == null && row.month === month && row.day === day)
    || null;
}

function fixedDayGuide(iso, holidays) {
  if (!iso) return null;
  const holiday = holidayOnDate(holidays, iso);
  const [year, month, day] = String(iso).split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  const cap = weekday >= 1 && weekday <= 4 ? 10 : 8;
  if (holiday?.pay_kind === 'obligatorio') {
    return {
      dayKind: 'holiday',
      locked: true,
      placeholder: 'Horas sobre la jornada',
      text: `${holiday.name}. Pago obligatorio. Si trabajó, se suman 8 horas ordinarias. Anote solo las horas por encima de ${cap}; esas se pagan al triple. Si no trabajó, no agregue el día.`,
    };
  }
  if (weekend) {
    const prefix = holiday
      ? `${holiday.name}. Pago no obligatorio. `
      : `${weekday === 6 ? 'Sábado' : 'Domingo'}. `;
    return {
      dayKind: 'normal',
      locked: true,
      placeholder: 'Horas trabajadas',
      text: `${prefix}Anote todas las horas trabajadas. Se pagan a 1,5.`,
    };
  }
  if (holiday) {
    return {
      dayKind: 'normal',
      locked: true,
      placeholder: `Horas sobre ${cap}`,
      text: `${holiday.name}. Pago no obligatorio. El día ya va en el salario. Anote solo las horas por encima de ${cap}. Se pagan a 1,5.`,
    };
  }
  return {
    dayKind: null,
    locked: false,
    placeholder: `Horas sobre ${cap}`,
    text: `Anote solo las horas por encima de ${cap}. La jornada ya va en el salario y esas horas se pagan a 1,5. Si elige descanso, se suman 8 horas ordinarias y las horas de más van al triple.`,
  };
}

export default function PayrollCalculationPage({ user }) {
  const [workers, setWorkers] = useState([]);
  const [slips, setSlips] = useState([]);
  const [slipLoading, setSlipLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [expandedId, setExpandedId] = useState(null);

  const [slipFilterWorkerId, setSlipFilterWorkerId] = useState('');
  const [slipFilterFrom, setSlipFilterFrom] = useState('');
  const [slipFilterTo, setSlipFilterTo] = useState('');
  const [slipFilterStatus, setSlipFilterStatus] = useState('default');

  const [workerId, setWorkerId] = useState('');
  const [monthYm, setMonthYm] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [receivesAguinaldo, setReceivesAguinaldo] = useState(true);
  const [declaresCcss, setDeclaresCcss] = useState(true);
  const [fortnight, setFortnight] = useState('1');
  const [bonusAmount, setBonusAmount] = useState('');
  const [hourLines, setHourLines] = useState([]);
  const [hourDate, setHourDate] = useState('');
  const [hourKind, setHourKind] = useState('normal');
  const [hourExtra, setHourExtra] = useState('');
  const [holidays, setHolidays] = useState([]);
  const [slipDetails, setSlipDetails] = useState({});

  const readOnly = !isTenantAdmin(user);

  const selectedWorker = useMemo(
    () => workers.find((w) => w.id === workerId),
    [workers, workerId]
  );
  const isFixed = selectedWorker?.worker_type === 'fijo';
  const hourGuide = fixedDayGuide(hourDate, holidays);
  const hourKindLocked = Boolean(hourGuide?.locked);

  const slipListParams = useMemo(() => {
    const p = {};
    if (slipFilterWorkerId) p.worker_id = slipFilterWorkerId;
    if (slipFilterFrom) p.period_from = slipFilterFrom;
    if (slipFilterTo) p.period_to = slipFilterTo;
    if (slipFilterStatus === 'all') p.status = 'all';
    else if (slipFilterStatus !== 'default') p.status = slipFilterStatus;
    return p;
  }, [slipFilterWorkerId, slipFilterFrom, slipFilterTo, slipFilterStatus]);

  const loadWorkers = useCallback(async () => {
    try {
      const w = await listAllWorkers({ active: 'true', type: '' });
      setWorkers(w || []);
    } catch {
      /* ignore; form still usable */
    }
  }, []);

  const loadSlips = useCallback(async () => {
    setSlipLoading(true);
    setListError('');
    try {
      const s = await listPayrollSlips(slipListParams);
      setSlips(s || []);
    } catch (e) {
      setListError(e?.message || 'No se pudieron cargar las planillas.');
    } finally {
      setSlipLoading(false);
    }
  }, [slipListParams]);

  useEffect(() => {
    loadWorkers();
  }, [loadWorkers]);

  useEffect(() => {
    getLaborEntriesMeta()
      .then((meta) => setHolidays(Array.isArray(meta?.holidays) ? meta.holidays : []))
      .catch(() => setHolidays([]));
  }, []);

  useEffect(() => {
    const guide = fixedDayGuide(hourDate, holidays);
    if (!guide) return;
    if (guide.dayKind) setHourKind(guide.dayKind);
    else setHourKind((current) => (current === 'holiday' ? 'normal' : current));
  }, [hourDate, holidays]);

  useEffect(() => {
    loadSlips();
  }, [loadSlips]);

  function handleExportExcel() {
    return exportTableToExcel({
      filename: 'planillas-registradas',
      sheets: [
        {
          name: 'Planillas',
          columns: [
            { header: 'Trabajador', value: (r) => r.worker_name || '—' },
            {
              header: 'Periodo',
              value: (r) => `${fmtDate(r.period_from)} → ${fmtDate(r.period_to)}`,
            },
            { header: 'Bruto', value: (r) => fmtMoney(r.gross_total) },
            { header: 'CCSS patrono', value: (r) => fmtMoney(r.employer_ccss_amount) },
            { header: 'Otros patrono', value: (r) => fmtMoney(r.employer_other_amount) },
            { header: 'CCSS trab.', value: (r) => fmtMoney(r.employee_ccss_amount) },
            { header: 'Aguinaldo prov.', value: (r) => fmtMoney(r.aguinaldo_provision) },
            { header: 'Costo patrono', value: (r) => fmtMoney(r.total_employer_liability) },
            { header: 'Estado', value: (r) => STATUS_LABEL[r.status] || r.status || '' },
          ],
          rows: slips,
        },
      ],
    });
  }

  async function handleCalculate(e) {
    e.preventDefault();
    if (readOnly) return;
    setFormError('');
    if (!workerId) {
      setFormError('Seleccione un trabajador.');
      return;
    }
    let period_from;
    let period_to;
    if (isFixed) {
      const { from, to } = quincenaRange(monthYm, fortnight);
      period_from = from;
      period_to = to;
      if (!period_from || !period_to) {
        setFormError('Indique el mes y la quincena.');
        return;
      }
    } else {
      period_from = fromDate;
      period_to = toDate;
      if (!period_from || !period_to) {
        setFormError('Indique fecha desde y hasta.');
        return;
      }
      if (period_from > period_to) {
        setFormError('La fecha desde no puede ser posterior a la fecha hasta.');
        return;
      }
    }
    if (isFixed && (selectedWorker?.pay_rate == null || String(selectedWorker.pay_rate).trim() === '')) {
      setFormError('Defina el salario mensual en la ficha del trabajador fijo.');
      return;
    }
    const payload = {
      worker_id: workerId,
      period_from,
      period_to,
      receives_aguinaldo: isFixed ? true : receivesAguinaldo,
      declares_ccss: isFixed ? true : declaresCcss,
    };
    if (isFixed) {
      const bonus = bonusAmount.trim() === '' ? 0 : Number(String(bonusAmount).replace(',', '.'));
      if (!Number.isFinite(bonus) || bonus < 0) {
        setFormError('El bono debe ser un monto mayor o igual a cero.');
        return;
      }
      payload.bonus_amount = bonus;
      payload.hour_lines = hourLines;
    }
    setSaving(true);
    try {
      await calculatePayrollSlip(payload);
      await loadSlips();
    } catch (e2) {
      setFormError(e2?.message || 'No se pudo calcular la planilla.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecalculate(id) {
    if (readOnly) return;
    if (!window.confirm('¿Recalcular esta planilla con las labores y reglas vigentes?')) return;
    setSaving(true);
    setListError('');
    try {
      await recalculatePayrollSlip(id, {});
      setSlipDetails((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await loadSlips();
    } catch (e) {
      setListError(e?.message || 'No se pudo recalcular la planilla.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleDetail(id) {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
    try {
      const row = await getPayrollSlip(id);
      setSlipDetails((prev) => ({ ...prev, [id]: row }));
    } catch (e) {
      setListError(e?.message || 'No se pudo abrir el detalle.');
    }
  }

  async function handleStatus(id, status) {
    if (readOnly) return;
    const label = status === 'pagada' ? 'marcar como pagada' : 'cancelar';
    if (!window.confirm(`¿Desea ${label} esta planilla?`)) return;
    setSaving(true);
    setListError('');
    try {
      await updatePayrollSlipStatus(id, status);
      await loadSlips();
      setExpandedId(null);
    } catch (e) {
      setListError(e?.message || 'No se pudo actualizar el estado.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
        <h3 className="text-base font-semibold text-lime-800">Calcular planilla</h3>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Trabajador <strong>fijo</strong>: quincena con el salario vigente de su ficha. La base es medio mes
          si el mismo salario cubre todos los días; si entra, sale o cambia a mitad, se parte en tramos.
          Las deducciones y la renta salen del bruto de la quincena. <strong>Ocasional</strong>: la suma de
          las horas por la tarifa de cada labor del periodo.
        </p>

        <form onSubmit={handleCalculate} className="mt-4 grid max-w-2xl grid-cols-1 gap-3 md:grid-cols-2">
          <label className="text-sm md:col-span-2">
            <span className="mb-1 block font-medium">Trabajador *</span>
            <select
              value={workerId}
              onChange={(e) => setWorkerId(e.target.value)}
              disabled={saving || readOnly}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              <option value="">Seleccione…</option>
              {workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {[w.first_name, w.last_name_1, w.last_name_2].filter(Boolean).join(' ')} ({w.worker_type})
                </option>
              ))}
            </select>
          </label>

          {isFixed ? (
            <>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Mes *</span>
                <input
                  type="month"
                  value={monthYm}
                  onChange={(e) => setMonthYm(e.target.value)}
                  disabled={saving || readOnly}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Quincena *</span>
                <select
                  value={fortnight}
                  onChange={(e) => setFortnight(e.target.value)}
                  disabled={saving || readOnly}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                >
                  <option value="1">1 — del 1 al 15</option>
                  <option value="2">2 — del 16 al último día</option>
                </select>
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Bono (colones)</span>
                <input
                  inputMode="decimal"
                  value={bonusAmount}
                  onChange={(e) => setBonusAmount(e.target.value)}
                  disabled={saving || readOnly}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </label>
              <div className="text-sm md:col-span-2">
                <span className="mb-1 block font-medium">Horas adicionales y feriados</span>
                <p className="mb-2 text-xs leading-relaxed text-slate-600">
                  {hourGuide?.text || 'El salario ya incluye 10 horas de lunes a jueves y 8 el viernes. Agregue un día solo si trabajó de más, un sábado, un domingo o un feriado obligatorio.'}
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <input type="date" value={hourDate} onChange={(e) => setHourDate(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-2" />
                  <select
                    value={hourKind}
                    onChange={(e) => setHourKind(e.target.value)}
                    disabled={hourKindLocked}
                    className="rounded-lg border border-slate-300 px-2 py-2 disabled:bg-slate-100"
                  >
                    {hourKind === 'holiday' ? <option value="holiday">Feriado</option> : null}
                    <option value="normal">Día normal</option>
                    {hourKind === 'holiday' ? null : <option value="rest">Descanso</option>}
                  </select>
                  <input
                    inputMode="decimal"
                    value={hourExtra}
                    onChange={(e) => setHourExtra(e.target.value)}
                    placeholder={hourGuide?.placeholder || 'Horas extras'}
                    className="w-40 rounded-lg border border-slate-300 px-2 py-2"
                  />
                  <button
                    type="button"
                    className="rounded-lg border border-lime-700 px-3 py-2 text-sm font-medium text-lime-800"
                    onClick={() => {
                      const hours = hourExtra.trim() === '' ? 0 : Number(String(hourExtra).replace(',', '.'));
                      const kind = hourGuide?.dayKind || hourKind;
                      if (!hourDate || !Number.isFinite(hours) || hours < 0) {
                        setFormError('Indique la fecha y las horas extras.');
                        return;
                      }
                      if (kind === 'normal' && hours <= 0) {
                        setFormError('En un día normal indique las horas extras.');
                        return;
                      }
                      setFormError('');
                      setHourLines((rows) => [...rows.filter((row) => row.work_date !== hourDate), {
                        work_date: hourDate,
                        day_kind: kind,
                        extra_hours: hours,
                      }]);
                      setHourExtra('');
                    }}
                  >
                    Agregar día
                  </button>
                </div>
                {hourLines.length ? (
                  <ul className="mt-2 space-y-1 text-xs text-slate-700">
                    {hourLines.map((row) => (
                      <li key={row.work_date} className="flex items-center justify-between gap-2">
                        <span>
                          {row.work_date} · {row.day_kind === 'holiday' ? 'Feriado' : row.day_kind === 'rest' ? 'Descanso' : 'Normal'}
                          {Number(row.extra_hours) > 0 ? ` · ${row.extra_hours} h extra` : ''}
                        </span>
                        <button type="button" className="text-rose-700 underline" onClick={() => setHourLines((rows) => rows.filter((item) => item.work_date !== row.work_date))}>Quitar</button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Periodo — desde *</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  disabled={saving || readOnly}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Periodo — hasta *</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  disabled={saving || readOnly}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </label>
            </>
          )}

          {isFixed ? (
            <p className="text-sm text-slate-700 md:col-span-2">
              El salario mensual ya incluye 10 horas de lunes a jueves y 8 el viernes. En feriado obligatorio o descanso
              se suman 8 horas ordinarias. El aguinaldo es un apartado y no se resta del neto.
            </p>
          ) : null}

          {!isFixed ? (
          <>
          <label className="inline-flex items-center gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              checked={receivesAguinaldo}
              onChange={(e) => setReceivesAguinaldo(e.target.checked)}
              disabled={saving || readOnly}
              className="h-4 w-4 rounded border-slate-300"
            />
            Recibe aguinaldo (provisión 1/12 del bruto del periodo)
          </label>

          <label className="inline-flex items-center gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              checked={declaresCcss}
              onChange={(e) => setDeclaresCcss(e.target.checked)}
              disabled={saving || readOnly}
              className="h-4 w-4 rounded border-slate-300"
            />
            Se declara en CCSS (requiere regla vigente en &quot;Detalles de pagos de nómina&quot;)
          </label>
          </>
          ) : null}

          {formError ? <p className="text-sm text-rose-700 md:col-span-2">{formError}</p> : null}

          {!readOnly ? (
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Calcular planilla
              </button>
            </div>
          ) : null}
        </form>
      </section>

      <section className="rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
        <h3 className="text-base font-semibold text-lime-800">Planillas registradas</h3>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-600">Trabajador</span>
            <select
              value={slipFilterWorkerId}
              onChange={(e) => setSlipFilterWorkerId(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            >
              <option value="">Todos</option>
              {workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {[w.first_name, w.last_name_1].filter(Boolean).join(' ')}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-600">Periodo desde</span>
            <input
              type="date"
              value={slipFilterFrom}
              onChange={(e) => setSlipFilterFrom(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-600">Periodo hasta</span>
            <input
              type="date"
              value={slipFilterTo}
              onChange={(e) => setSlipFilterTo(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-600">Estado</span>
            <select
              value={slipFilterStatus}
              onChange={(e) => setSlipFilterStatus(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            >
              <option value="default">Calculada o pagada</option>
              <option value="all">Todas</option>
              <option value="calculada">Solo calculada</option>
              <option value="pagada">Solo pagada</option>
              <option value="cancelada">Solo cancelada</option>
            </select>
          </label>
          {!readOnly ? <ExportExcelButton onExport={handleExportExcel} disabled={slipLoading} /> : null}
        </div>
        {listError ? (
          <p className="mt-2 text-sm text-rose-700">{listError}</p>
        ) : null}
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Trabajador</th>
                <th className="px-3 py-2">Periodo</th>
                <th className="px-3 py-2">Bruto</th>
                <th className="px-3 py-2">Neto</th>
                <th className="px-3 py-2">CCSS patrono</th>
                <th className="px-3 py-2">Otros patrono</th>
                <th className="px-3 py-2">CCSS trab.</th>
                <th className="px-3 py-2">Aguinaldo prov.</th>
                <th className="px-3 py-2">Costo patrono</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {slipLoading ? (
                <tr>
                  <td colSpan={11} className="px-3 py-6 text-center text-slate-500">
                    Cargando…
                  </td>
                </tr>
              ) : slips.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-3 py-6 text-center text-slate-500">
                    No hay planillas.
                  </td>
                </tr>
              ) : (
                slips.map((r) => (
                  <Fragment key={r.id}>
                    <tr className="hover:bg-slate-50/80">
                      <td className="px-3 py-2 font-medium">{r.worker_name || '—'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {fmtDate(r.period_from)} → {fmtDate(r.period_to)}
                      </td>
                      <td className="px-3 py-2">{fmtMoney(r.gross_total)}</td>
                      <td className="px-3 py-2">{r.net_pay == null ? '—' : fmtMoney(r.net_pay)}</td>
                      <td className="px-3 py-2">{fmtMoney(r.employer_ccss_amount)}</td>
                      <td className="px-3 py-2">{fmtMoney(r.employer_other_amount)}</td>
                      <td className="px-3 py-2">{fmtMoney(r.employee_ccss_amount)}</td>
                      <td className="px-3 py-2">{fmtMoney(r.aguinaldo_provision)}</td>
                      <td className="px-3 py-2 font-medium">{fmtMoney(r.total_employer_liability)}</td>
                      <td className="px-3 py-2">{STATUS_LABEL[r.status] || r.status}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          className="mr-2 text-xs text-slate-600 underline"
                          onClick={() => toggleDetail(r.id)}
                        >
                          {expandedId === r.id ? 'Ocultar' : 'Detalle'}
                        </button>
                        {r.status === 'calculada' && !readOnly ? (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              className="text-xs font-semibold text-sky-800 underline"
                              onClick={() => handleRecalculate(r.id)}
                            >
                              Recalcular
                            </button>
                            <span className="mx-1 text-slate-300">|</span>
                            <button
                              type="button"
                              disabled={saving}
                              className="text-xs font-semibold text-emerald-800 underline"
                              onClick={() => handleStatus(r.id, 'pagada')}
                            >
                              Pagar
                            </button>
                            <span className="mx-1 text-slate-300">|</span>
                            <button
                              type="button"
                              disabled={saving}
                              className="text-xs font-semibold text-amber-800 underline"
                              onClick={() => handleStatus(r.id, 'cancelada')}
                            >
                              Anular
                            </button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                    {expandedId === r.id ? (
                      <tr className="bg-slate-50">
                        <td colSpan={11} className="px-4 py-2 text-xs text-slate-700">
                          <SlipDetail row={slipDetails[r.id] || r} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
