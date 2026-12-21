import { useEffect, useMemo, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  calculateHarvestEstimateAssociate,
  calculateHarvestEstimateGeneral,
  createHarvestEstimatePeriod,
  deleteHarvestEstimatePeriod,
  getHarvestEstimatePeriod,
  listHarvestEstimatePeriods,
  saveHarvestEstimateAssociate,
  saveHarvestEstimateFarm,
  saveHarvestEstimateGeneral,
  updateHarvestEstimatePeriod,
} from '../services/harvestEstimates.js';

const EMPTY_PERIOD_FORM = { id: '', name: '', starts_on: '', ends_on: '' };
const PRIMARY_BUTTON_CLASS =
  'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS =
  'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-40';

function formatDateDisplay(iso) {
  const [year, month, day] = String(iso || '').split('-');
  if (!year || !month || !day) return iso || '';
  return `${day}/${month}/${year}`;
}

function periodRange(period) {
  return `${formatDateDisplay(period.starts_on)} – ${formatDateDisplay(period.ends_on)}`;
}

function periodTitle(period) {
  const name = String(period?.name || '').trim();
  return name || periodRange(period);
}

function formatKg(value) {
  return new Intl.NumberFormat('es-CR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

function parseKilos(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(\.\d+)?$/.test(raw)) return undefined;
  const kilos = Number(raw);
  if (!Number.isFinite(kilos) || kilos < 0) return undefined;
  return Math.round(kilos * 100) / 100;
}

function sameKilos(left, right) {
  const a = left == null || left === '' ? null : Number(left);
  const b = right == null || right === '' ? null : Number(right);
  if (a == null && b == null) return true;
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.round(a * 100) === Math.round(b * 100);
}

function kilosToInput(value) {
  if (value == null || value === '') return '';
  const kilos = Number(value);
  return Number.isFinite(kilos) ? String(kilos) : '';
}

function InfoTip({ text }) {
  return (
    <span className="group relative inline-flex align-middle">
      <button
        type="button"
        aria-label={text}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-300 text-[10px] leading-none font-semibold text-slate-500"
      >
        i
      </button>
      <span
        role="tooltip"
        className="invisible absolute top-full left-0 z-20 mt-1 w-64 rounded-md bg-slate-900 px-2.5 py-2 text-left text-xs font-normal tracking-normal text-white normal-case opacity-0 group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

function IconButton({ label, onClick, disabled, tone = 'slate', children }) {
  const toneClass = tone === 'rose'
    ? 'text-slate-400 hover:bg-rose-50 hover:text-rose-700'
    : 'text-slate-400 hover:bg-slate-100 hover:text-slate-800';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-md disabled:opacity-40 ${toneClass}`}
    >
      {children}
    </button>
  );
}

function KilosField({ savedKilos, disabled, busy, onSave, primary = false, placeholder = 'Opcional' }) {
  const [draft, setDraft] = useState(kilosToInput(savedKilos));
  const [fieldError, setFieldError] = useState('');

  useEffect(() => {
    setDraft(kilosToInput(savedKilos));
    setFieldError('');
  }, [savedKilos]);

  const parsed = parseKilos(draft);
  const dirty = parsed !== undefined && !sameKilos(parsed, savedKilos);
  const invalid = String(draft).trim() !== '' && parsed === undefined;

  async function commit() {
    if (disabled || busy || !dirty || invalid) return;
    setFieldError('');
    try {
      await onSave(parsed);
    } catch (error) {
      setFieldError(error?.message || 'No se pudo guardar.');
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={draft}
          disabled={disabled || busy}
          placeholder={placeholder}
          aria-label="Kilos estimados"
          onChange={(event) => {
            setDraft(event.target.value);
            setFieldError('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            }
          }}
          className="h-8 w-28 rounded-md border border-slate-300 bg-white px-2 text-sm disabled:bg-slate-50"
        />
        {dirty && !invalid ? (
          <button
            type="button"
            onClick={commit}
            disabled={busy}
            className={
              primary
                ? PRIMARY_BUTTON_CLASS
                : 'text-sm font-medium text-slate-600 hover:text-slate-900 disabled:opacity-60'
            }
          >
            {parsed == null ? 'Quitar' : 'Guardar'}
          </button>
        ) : null}
      </div>
      {invalid ? <p className="text-xs text-rose-700">Use un número mayor o igual a 0.</p> : null}
      {fieldError ? <p className="text-xs text-rose-700">{fieldError}</p> : null}
    </div>
  );
}

function PeriodForm({ form, setForm, busy, onSubmit, onCancel }) {
  return (
    <form onSubmit={onSubmit} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <input
        value={form.name}
        onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
        placeholder="Nombre, opcional"
        aria-label="Nombre del período"
        className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-slate-500">
          Desde
          <input
            type="date"
            required
            value={form.starts_on}
            onChange={(event) => setForm((current) => ({ ...current, starts_on: event.target.value }))}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800"
          />
        </label>
        <label className="text-xs text-slate-500">
          Hasta
          <input
            type="date"
            required
            value={form.ends_on}
            onChange={(event) => setForm((current) => ({ ...current, ends_on: event.target.value }))}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800"
          />
        </label>
      </div>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className={PRIMARY_BUTTON_CLASS}
        >
          Guardar
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-white"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

function formatKgOrDash(value) {
  if (value == null || value === '') return '—';
  return `${formatKg(value)} kg`;
}

function signedKg(value) {
  if (value == null || value === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return `${formatKg(0)} kg`;
  const sign = number > 0 ? '+' : '−';
  return `${sign}${formatKg(Math.abs(number))} kg`;
}

function HarvestComparison({ comparison }) {
  if (!comparison) return null;
  const note = comparison.status === 'open'
    ? 'Este periodo sigue abierto. El real cambia con cada recepción.'
    : comparison.status === 'closed'
      ? 'Periodo cerrado. El real queda con el neto recibido hasta la fecha final.'
      : 'Este periodo todavía no empieza. El real se llena cuando entren las recepciones.';
  return (
    <section className="border-b border-slate-100 px-5 py-4">
      <h3 className="text-sm font-semibold text-slate-800">Proyectado y real</h3>
      <p className="mt-1 text-xs text-slate-500">{note} El real es el neto de recepción de aguacate.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Proyectado</p>
          <p className="mt-1 text-lg font-semibold text-slate-900">{formatKgOrDash(comparison.projected_kg)}</p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Real</p>
          <p className="mt-1 text-lg font-semibold text-slate-900">{formatKgOrDash(comparison.received_kg)}</p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Diferencia</p>
          <p className={`mt-1 text-lg font-semibold ${Number(comparison.difference_kg) < 0 ? 'text-amber-800' : 'text-slate-900'}`}>
            {signedKg(comparison.difference_kg)}
          </p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Avance</p>
          <p className="mt-1 text-lg font-semibold text-slate-900">
            {comparison.percent == null ? '—' : `${formatKg(comparison.percent)} %`}
          </p>
        </div>
      </div>
      {comparison.alert ? (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p className="font-medium">
            {comparison.days_remaining === 0
              ? 'Hoy cierra el periodo y hay asociados por debajo de lo proyectado.'
              : `Faltan ${comparison.days_remaining} días para el cierre y hay asociados por debajo de lo proyectado.`}
          </p>
          <ul className="mt-2 space-y-1">
            {comparison.alert_associates.map((row) => (
              <li key={row.associate_id}>
                {(row.associate_number ? `${row.associate_number} · ` : '') + row.display_name}
                {`: faltan ${formatKg(row.missing_kg)} kg (${formatKg(row.received_kg)} de ${formatKg(row.projected_kg)}).`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 pr-3 font-medium">Número</th>
              <th className="py-2 pr-3 font-medium">Asociado</th>
              <th className="py-2 pr-3 text-right font-medium">Proyectado</th>
              <th className="py-2 pr-3 text-right font-medium">Real</th>
              <th className="py-2 pr-3 text-right font-medium">Diferencia</th>
              <th className="py-2 text-right font-medium">Avance</th>
            </tr>
          </thead>
          <tbody>
            {comparison.associates.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-3 text-slate-500">Todavía no hay proyección ni recepciones en este periodo.</td>
              </tr>
            ) : comparison.associates.map((row) => (
              <tr key={row.associate_id} className="border-t border-slate-100">
                <td className="py-2 pr-3">{row.associate_number || '—'}</td>
                <td className="py-2 pr-3">{row.display_name}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{formatKgOrDash(row.projected_kg)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{formatKgOrDash(row.received_kg)}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${Number(row.difference_kg) < 0 ? 'text-amber-800' : ''}`}>
                  {signedKg(row.difference_kg)}
                </td>
                <td className="py-2 text-right tabular-nums">{row.percent == null ? '—' : `${formatKg(row.percent)} %`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function HarvestEstimatesPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [periods, setPeriods] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());
  const [periodForm, setPeriodForm] = useState(null);
  const [manualIntent, setManualIntent] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function refreshPeriods(preferId) {
    const rows = await listHarvestEstimatePeriods();
    setPeriods(rows);
    setSelectedId((current) => {
      if (preferId && rows.some((row) => row.id === preferId)) return preferId;
      if (current && rows.some((row) => row.id === current)) return current;
      return rows[0]?.id || '';
    });
    return rows;
  }

  useEffect(() => {
    let cancelled = false;
    setLoadingList(true);
    setError('');
    listHarvestEstimatePeriods()
      .then((rows) => {
        if (cancelled) return;
        setPeriods(rows);
        setSelectedId(rows[0]?.id || '');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'No se pudieron cargar los períodos.');
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return undefined;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setError('');
    getHarvestEstimatePeriod(selectedId)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setDetail(null);
          setError(err?.message || 'No se pudo cargar el período.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  useEffect(() => {
    setManualIntent(false);
  }, [selectedId, detail?.general?.source]);

  const visibleAssociates = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = detail?.associates || [];
    if (!term) return rows;
    return rows.filter((row) => `${row.display_name || ''} ${row.associate_number || ''}`.toLowerCase().includes(term));
  }, [detail, search]);

  const generalMode = detail?.general?.source === 'calculated' && !manualIntent ? 'calculated' : 'manual';
  const editingPeriod = Boolean(periodForm?.id);
  const creatingPeriod = Boolean(periodForm && !periodForm.id);

  function toggleExpanded(associateId) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(associateId)) next.delete(associateId);
      else next.add(associateId);
      return next;
    });
  }

  async function runBusy(action) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err?.message || 'No se pudo completar la acción.');
    } finally {
      setBusy(false);
    }
  }

  function openCreatePeriod() {
    setError('');
    setPeriodForm({ ...EMPTY_PERIOD_FORM });
  }

  function openEditPeriod() {
    if (!detail?.period) return;
    setError('');
    setPeriodForm({
      id: detail.period.id,
      name: detail.period.name || '',
      starts_on: detail.period.starts_on,
      ends_on: detail.period.ends_on,
    });
  }

  async function submitPeriod(event) {
    event.preventDefault();
    if (readOnly || !periodForm) return;
    if (!periodForm.starts_on || !periodForm.ends_on) {
      setError('Indique la fecha inicial y la fecha final.');
      return;
    }
    if (periodForm.ends_on < periodForm.starts_on) {
      setError('La fecha final no puede ser anterior a la fecha inicial.');
      return;
    }
    await runBusy(async () => {
      const payload = {
        name: periodForm.name,
        starts_on: periodForm.starts_on,
        ends_on: periodForm.ends_on,
      };
      if (periodForm.id) {
        const updated = await updateHarvestEstimatePeriod(periodForm.id, payload);
        await refreshPeriods(updated.id);
        if (updated.id === selectedId) setDetail(await getHarvestEstimatePeriod(updated.id));
      } else {
        const created = await createHarvestEstimatePeriod(payload);
        await refreshPeriods(created.id);
      }
      setPeriodForm(null);
    });
  }

  async function removePeriod() {
    if (readOnly || !detail?.period) return;
    const label = periodTitle(detail.period);
    if (!window.confirm(`¿Eliminar el período ${label}? También se eliminan sus estimaciones.`)) return;
    await runBusy(async () => {
      await deleteHarvestEstimatePeriod(detail.period.id);
      setDetail(null);
      await refreshPeriods('');
      setPeriodForm(null);
    });
  }

  async function saveAndStore(request) {
    setBusy(true);
    setError('');
    try {
      const next = await request();
      setDetail(next);
    } finally {
      setBusy(false);
    }
  }

  function confirmReplace(currentKilos, nextKilos, targetLabel) {
    if (currentKilos == null) return true;
    return window.confirm(
      `¿Reemplazar la ${targetLabel} actual (${formatKg(currentKilos)} kg) por la suma (${formatKg(nextKilos)} kg)?`
    );
  }

  async function calculateAssociate(associate) {
    if (readOnly || associate.suggested_kilos == null) return;
    if (!confirmReplace(associate.estimate?.kilos, associate.suggested_kilos, 'estimación del asociado')) return;
    await runBusy(async () => {
      setDetail(await calculateHarvestEstimateAssociate(selectedId, associate.id));
    });
  }

  async function calculateGeneral() {
    if (readOnly || detail?.suggested_general_kilos == null) return false;
    if (!confirmReplace(detail.general?.kilos, detail.suggested_general_kilos, 'estimación general')) return false;
    await runBusy(async () => {
      setDetail(await calculateHarvestEstimateGeneral(selectedId));
    });
    return true;
  }

  async function chooseCalculated() {
    if (detail?.suggested_general_kilos == null) return;
    if (detail?.general?.source === 'calculated' && !detail.general.stale) {
      setManualIntent(false);
      return;
    }
    const applied = await calculateGeneral();
    if (applied) setManualIntent(false);
  }

  const namedPeriod = Boolean(String(detail?.period?.name || '').trim());

  return (
    <section className="text-slate-800">
      {error ? (
        <p className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(240px,28%)_minmax(0,1fr)]">
        <aside className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
            <h2 className="text-sm font-semibold text-slate-800">Períodos</h2>
            {!readOnly ? (
              <button
                type="button"
                onClick={openCreatePeriod}
                className="rounded-md px-2 py-1 text-sm text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              >
                + Nuevo período
              </button>
            ) : null}
          </div>

          <div className="space-y-2 p-2">
            {creatingPeriod && !readOnly ? (
              <PeriodForm
                form={periodForm}
                setForm={setPeriodForm}
                busy={busy}
                onSubmit={submitPeriod}
                onCancel={() => setPeriodForm(null)}
              />
            ) : null}

            {loadingList ? <p className="px-2 py-3 text-sm text-slate-500">Cargando…</p> : null}
            {!loadingList && periods.length === 0 ? (
              <p className="px-2 py-3 text-sm text-slate-500">Sin períodos.</p>
            ) : null}
            <ul>
              {periods.map((period) => {
                const selected = period.id === selectedId;
                const hasName = Boolean(String(period.name || '').trim());
                return (
                  <li key={period.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(period.id)}
                      className={`w-full border-l-2 px-3 py-2 text-left ${
                        selected
                          ? 'border-lime-600 bg-[#f0f9f0]'
                          : 'border-transparent hover:bg-slate-50'
                      }`}
                    >
                      <span className={`block text-sm ${selected ? 'font-medium text-slate-900' : 'text-slate-700'}`}>
                        {periodTitle(period)}
                      </span>
                      {hasName ? (
                        <span className="mt-0.5 block text-xs text-slate-500">{periodRange(period)}</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>

        <div className="min-w-0 rounded-xl border border-slate-200 bg-white">
          {!selectedId && !loadingDetail ? (
            <p className="px-5 py-8 text-sm text-slate-500">Seleccione un período.</p>
          ) : null}
          {selectedId && loadingDetail ? (
            <p className="px-5 py-8 text-sm text-slate-500">Cargando…</p>
          ) : null}

          {detail?.period && !loadingDetail ? (
            <>
              <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold text-slate-900">{periodTitle(detail.period)}</h2>
                  {namedPeriod ? (
                    <p className="mt-0.5 text-sm text-slate-500">{periodRange(detail.period)}</p>
                  ) : null}
                </div>
                {!readOnly ? (
                  <div className="flex shrink-0">
                    <IconButton label="Editar período" onClick={openEditPeriod}>
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M4 20h4l10-10-4-4L4 16z" />
                        <path d="m12.5 6.5 4 4" />
                      </svg>
                    </IconButton>
                    <IconButton label="Eliminar período" onClick={removePeriod} disabled={busy} tone="rose">
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M4 7h16" />
                        <path d="M9 7V5h6v2" />
                        <path d="M8 7l1 13h6l1-13" />
                      </svg>
                    </IconButton>
                  </div>
                ) : null}
              </header>

              {editingPeriod && !readOnly ? (
                <div className="border-b border-slate-100 px-5 py-3">
                  <PeriodForm
                    form={periodForm}
                    setForm={setPeriodForm}
                    busy={busy}
                    onSubmit={submitPeriod}
                    onCancel={() => setPeriodForm(null)}
                  />
                </div>
              ) : null}

              <div className="border-b border-slate-100 px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Total estimado</p>
                      <InfoTip text="Puede escribir el total a mano o tomarlo de la suma de asociados. Un campo vacío no obliga a estimar los demás niveles." />
                    </div>
                    <p className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">
                      {detail.general ? formatKg(detail.general.kilos) : '—'}
                      <span className="ml-1 text-base font-medium text-slate-400">kg</span>
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {detail.associates_with_kilos > 0
                        ? `Suma de asociados: ${formatKg(detail.suggested_general_kilos)} kg`
                        : 'Sin suma de asociados'}
                      {detail.associates_without_kilos > 0
                        ? ` · ${detail.associates_without_kilos} sin estimación`
                        : ''}
                    </p>
                    {detail.general?.stale ? (
                      <p className="mt-1 text-xs text-amber-800">Los datos de abajo cambiaron.</p>
                    ) : null}
                  </div>

                  {!readOnly ? (
                    <div className="inline-flex gap-2">
                      <button
                        type="button"
                        onClick={() => setManualIntent(true)}
                        className={generalMode === 'manual' ? PRIMARY_BUTTON_CLASS : OUTLINE_BUTTON_CLASS}
                      >
                        Manual
                      </button>
                      <button
                        type="button"
                        onClick={chooseCalculated}
                        disabled={busy || detail.suggested_general_kilos == null}
                        title={detail.suggested_general_kilos == null ? 'Ningún asociado tiene kilos' : 'Usar la suma de asociados'}
                        className={`disabled:cursor-not-allowed ${
                          generalMode === 'calculated' ? PRIMARY_BUTTON_CLASS : OUTLINE_BUTTON_CLASS
                        }`}
                      >
                        Desde asociados
                      </button>
                    </div>
                  ) : null}
                </div>

                {generalMode === 'manual' && !readOnly ? (
                  <div className="mt-3">
                    <KilosField
                      savedKilos={detail.general?.kilos}
                      disabled={readOnly}
                      busy={busy}
                      primary
                      placeholder="Kilos, opcional"
                      onSave={(kilos) => saveAndStore(() => saveHarvestEstimateGeneral(selectedId, kilos))}
                    />
                  </div>
                ) : null}

                {generalMode === 'calculated' && detail.general?.stale && !readOnly ? (
                  <button
                    type="button"
                    onClick={calculateGeneral}
                    disabled={busy}
                    className={`mt-3 ${PRIMARY_BUTTON_CLASS}`}
                  >
                    Actualizar total
                  </button>
                ) : null}
              </div>

              <HarvestComparison comparison={detail.comparison} />

              <div className="px-5 py-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-semibold text-slate-800">Asociados</h3>
                    <InfoTip text="Cada fila es opcional. Sumar fincas actualiza solo a ese asociado, no el total de la asociación." />
                  </div>
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Nombre o número"
                    className="h-8 w-full rounded-md border border-slate-300 px-2 text-sm sm:w-56"
                  />
                </div>

                {visibleAssociates.length === 0 ? (
                  <p className="py-6 text-sm text-slate-500">
                    {detail.associates.length === 0 ? 'No hay asociados activos.' : 'Sin resultados.'}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs tracking-wide text-slate-500 uppercase">
                          <th className="py-2 pr-3 font-medium">Asociado</th>
                          <th className="py-2 pr-3 font-medium">Fincas</th>
                          <th className="py-2 pr-3 font-medium">Estimación (kg)</th>
                          <th className="py-2 font-medium">Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleAssociates.map((associate) => {
                          const open = expanded.has(associate.id);
                          return (
                            <AssociateRows
                              key={associate.id}
                              associate={associate}
                              open={open}
                              readOnly={readOnly}
                              busy={busy}
                              onToggle={() => toggleExpanded(associate.id)}
                              onSave={(kilos) =>
                                saveAndStore(() => saveHarvestEstimateAssociate(selectedId, associate.id, kilos))
                              }
                              onSum={() => calculateAssociate(associate)}
                              onSaveFarm={(farmId, kilos) =>
                                saveAndStore(() => saveHarvestEstimateFarm(selectedId, farmId, kilos))
                              }
                            />
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function AssociateRows({ associate, open, readOnly, busy, onToggle, onSave, onSum, onSaveFarm }) {
  return (
    <>
      <tr className="border-b border-slate-100 align-top">
        <td className="py-2.5 pr-3">
          <div className="font-medium text-slate-900">{associate.display_name}</div>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {associate.not_associate ? (
              <span className="text-xs text-slate-500">No asociado</span>
            ) : null}
            {!associate.is_active ? <span className="text-xs text-amber-800">Inactivo</span> : null}
            {associate.estimate?.source === 'calculated' ? (
              <span className="text-xs text-slate-500">Calculada</span>
            ) : null}
            {associate.estimate?.stale ? <span className="text-xs text-amber-800">Desactualizada</span> : null}
          </div>
        </td>
        <td className="py-2.5 pr-3 text-slate-600">
          {associate.farms.length ? associate.farms.length : '—'}
        </td>
        <td className="py-2.5 pr-3">
          {readOnly ? (
            <span className="text-slate-800">
              {associate.estimate ? formatKg(associate.estimate.kilos) : '—'}
            </span>
          ) : (
            <KilosField savedKilos={associate.estimate?.kilos} disabled={readOnly} busy={busy} onSave={onSave} />
          )}
          {associate.farms_with_kilos > 0 ? (
            <p className="mt-1 text-xs text-slate-500">
              Fincas: {formatKg(associate.suggested_kilos)}
              {associate.farms_without_kilos > 0 ? ` · ${associate.farms_without_kilos} vacías` : ''}
            </p>
          ) : null}
        </td>
        <td className="py-2.5">
          <div className="flex items-center gap-3">
            {associate.farms.length ? (
              <button type="button" onClick={onToggle} className="text-sm text-slate-600 hover:text-slate-900">
                {open ? 'Ocultar' : 'Fincas'}
              </button>
            ) : null}
            {associate.farms_with_kilos > 0 && !readOnly ? (
              <button
                type="button"
                onClick={onSum}
                disabled={busy}
                className={PRIMARY_BUTTON_CLASS}
              >
                Sumar
              </button>
            ) : null}
          </div>
        </td>
      </tr>
      {open ? (
        <tr className="border-b border-slate-100 bg-slate-50">
          <td colSpan={4} className="px-3 py-2">
            <table className="w-full text-sm">
              <tbody>
                {associate.farms.map((farm) => (
                  <tr key={farm.id} className="border-t border-slate-200/80 first:border-t-0">
                    <td className="w-1/2 py-1.5 pr-3 text-slate-700">{farm.name}</td>
                    <td className="py-1.5">
                      {readOnly ? (
                        <span>{farm.estimate ? formatKg(farm.estimate.kilos) : '—'}</span>
                      ) : (
                        <KilosField
                          savedKilos={farm.estimate?.kilos}
                          disabled={readOnly}
                          busy={busy}
                          onSave={(kilos) => onSaveFarm(farm.id, kilos)}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      ) : null}
    </>
  );
}
