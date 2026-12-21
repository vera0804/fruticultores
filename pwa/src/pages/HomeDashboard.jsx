import { useEffect, useState } from 'react';
import { getHomeDashboard } from '../services/homeDashboard.js';

function sentenceStart(value) {
  const text = String(value || '');
  if (!text) return text;
  return text.charAt(0).toLocaleUpperCase('es-CR') + text.slice(1);
}

function fmtKg(value) {
  return Number(value || 0).toLocaleString('es-CR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}

function fmtMoney(value) {
  return Number(value || 0).toLocaleString('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 0 });
}

function delta(current, previous) {
  if (!previous) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
}

function fillDays(from, today, rows) {
  const byDate = new Map(rows.map((row) => [row.date, row.kg]));
  const days = [];
  let cursor = from;
  while (cursor <= today) {
    days.push({ date: cursor, kg: byDate.get(cursor) || 0 });
    const [year, month, day] = cursor.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    cursor = next.toISOString().slice(0, 10);
  }
  return days;
}

function DeltaBadge({ current, previous }) {
  const change = delta(current, previous);
  const tone = change > 0 ? 'text-lime-800 bg-lime-100' : change < 0 ? 'text-rose-800 bg-rose-100' : 'text-slate-600 bg-slate-100';
  const sign = change > 0 ? '+' : '';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{sign}{change}% vs mes anterior</span>;
}

function Kpi({ label, value, hint, onClick }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm ${onClick ? 'hover:border-lime-300' : ''}`}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </Tag>
  );
}

function HorizontalBars({ rows, empty }) {
  if (!rows.length) return <p className="text-sm text-slate-500">{empty}</p>;
  const max = Math.max(...rows.map((row) => row.kg), 1);
  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <div key={row.id || row.name}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-medium text-slate-800">{row.name}</span>
            <span className="shrink-0 text-slate-600">{fmtKg(row.kg)} kg</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-lime-700" style={{ width: `${Math.max((row.kg / max) * 100, row.kg > 0 ? 2 : 0)}%` }} />
          </div>
          {row.detail ? <p className="mt-0.5 text-xs text-slate-500">{row.detail}</p> : null}
        </div>
      ))}
    </div>
  );
}

function DailyChart({ days }) {
  const max = Math.max(...days.map((day) => day.kg), 1);
  if (!days.some((day) => day.kg > 0)) {
    return <p className="text-sm text-slate-500">Este mes todavía no hay recepciones.</p>;
  }
  return (
    <div className="flex h-40 items-end gap-1">
      {days.map((day) => (
        <div key={day.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${day.date}: ${fmtKg(day.kg)} kg`}>
          <div
            className="w-full rounded-t bg-lime-700"
            style={{ height: `${Math.max((day.kg / max) * 100, day.kg > 0 ? 4 : 0)}%` }}
          />
          <span className="mt-1 text-center text-[10px] text-slate-400">{Number(day.date.slice(8))}</span>
        </div>
      ))}
    </div>
  );
}

function CompareRow({ label, current, previous, unit }) {
  const max = Math.max(current, previous, 1);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="font-medium text-slate-800">{label}</span>
        <DeltaBadge current={current} previous={previous} />
      </div>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="w-16 text-xs text-slate-500">Este mes</span>
          <div className="h-2 flex-1 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-lime-700" style={{ width: `${(current / max) * 100}%` }} />
          </div>
          <span className="w-24 text-right text-xs text-slate-700">{fmtKg(current)} {unit}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-16 text-xs text-slate-500">Anterior</span>
          <div className="h-2 flex-1 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-slate-400" style={{ width: `${(previous / max) * 100}%` }} />
          </div>
          <span className="w-24 text-right text-xs text-slate-500">{fmtKg(previous)} {unit}</span>
        </div>
      </div>
    </div>
  );
}

export default function HomeDashboard({ userName, onOpen }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getHomeDashboard()
      .then((row) => { if (!cancelled) setData(row); })
      .catch((e) => { if (!cancelled) setError(e?.message || 'No se pudo cargar el tablero.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return <p className="text-sm text-slate-600">Cargando el tablero…</p>;
  }
  if (error || !data) {
    return <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error || 'No se pudo cargar el tablero.'}</p>;
  }

  const days = fillDays(data.period.from, data.period.to, data.daily || []);

  return (
    <div className="space-y-5 text-slate-800">
      <div>
        <p className="text-2xl font-semibold text-slate-900">
          Bienvenido(a), <span className="text-lime-700">{userName}</span>
        </p>
        <p className="mt-1 text-sm text-slate-600">{sentenceStart(data.period.label)}. Los gráficos comparan este mes con el anterior.</p>
      </div>

      {data.harvest ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-lime-800">Cosecha del periodo</h3>
              <p className="mt-1 text-xs text-slate-500">
                {(data.harvest.name ? `${data.harvest.name}. ` : '')}
                Proyectado contra el neto de recepción de aguacate. El real cambia con cada recepción.
              </p>
            </div>
            <button type="button" onClick={() => onOpen('Estimación de cosecha')} className="text-xs font-semibold text-lime-800 underline">
              Ver estimación
            </button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Kpi label="Proyectado" value={data.harvest.projected_kg == null ? '—' : `${fmtKg(data.harvest.projected_kg)} kg`} />
            <Kpi label="Real" value={`${fmtKg(data.harvest.received_kg)} kg`} />
            <Kpi label="Avance" value={data.harvest.percent == null ? '—' : `${fmtKg(data.harvest.percent)} %`} />
          </div>
          {data.harvest.alert ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-950">
              <p className="font-medium">
                {data.harvest.days_remaining === 0
                  ? 'Hoy cierra el periodo y estos asociados no han llegado a lo proyectado.'
                  : `Faltan ${data.harvest.days_remaining} días para el cierre y estos asociados no han llegado a lo proyectado.`}
              </p>
              <ul className="mt-2 space-y-1">
                {data.harvest.alert_associates.map((row) => (
                  <li key={row.associate_id}>
                    {(row.associate_number ? `${row.associate_number} · ` : '') + row.display_name}
                    {`: faltan ${fmtKg(row.missing_kg)} kg. Van ${fmtKg(row.received_kg)} de ${fmtKg(row.projected_kg)}.`}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Kilos recibidos" value={`${fmtKg(data.reception.kg)} kg`} hint={`${data.reception.lots} recepciones · ${data.reception.boxes} cajas`} onClick={() => onOpen('Recepción de fruta')} />
        <Kpi label="Por clasificar" value={String(data.pending_classification)} hint="Lotes sin recibo de selección" onClick={() => onOpen('Selección de fruta')} />
        <Kpi label="Kilos clasificados" value={`${fmtKg(data.selection.kg)} kg`} hint={`Pago real ${fmtMoney(data.selection.amount)}`} onClick={() => onOpen('Selección de fruta')} />
        <Kpi label="Inventario" value={`${fmtKg(data.stock_kg)} kg`} hint={`${data.guides} guías de transporte este mes`} onClick={() => onOpen('Inventario')} />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-3">
          <h3 className="text-sm font-semibold text-lime-800">Recepción por día</h3>
          <p className="mb-3 text-xs text-slate-500">Kilos netos del recibo en el mes.</p>
          <DailyChart days={days} />
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
          <h3 className="text-sm font-semibold text-lime-800">Comparación del mes</h3>
          <div className="mt-4 space-y-4">
            <CompareRow label="Recepción" current={data.reception.kg} previous={data.previous_reception.kg} unit="kg" />
            <CompareRow label="Selección" current={data.selection.kg} previous={data.previous_selection.kg} unit="kg" />
            <CompareRow label="Alistado" current={data.picks.kg} previous={data.previous_picks.kg} unit="kg" />
          </div>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-lime-800">Calibres clasificados</h3>
          <p className="mb-3 text-xs text-slate-500">Kilos y monto de los recibos de selección de este mes.</p>
          <HorizontalBars
            rows={(data.calibers || []).map((row) => ({ ...row, detail: fmtMoney(row.amount) }))}
            empty="Este mes no hay fruta clasificada."
          />
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-lime-800">Asociados</h3>
          <p className="mb-3 text-xs text-slate-500">{data.associates} activos. Los cinco que más entregaron este mes.</p>
          <HorizontalBars
            rows={(data.associates_top || []).map((row) => ({ id: row.id, name: row.name, kg: row.kg, detail: `${row.lots} recepciones` }))}
            empty="Este mes no hay entregas de asociados."
          />
          <button type="button" onClick={() => onOpen('Asociados')} className="mt-3 text-xs font-semibold text-lime-800 underline">Ver asociados</button>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-lime-800">Clientes</h3>
          <p className="mb-3 text-xs text-slate-500">{data.customers} activos. Los cinco con más kilos alistados este mes.</p>
          <HorizontalBars
            rows={(data.customers_top || []).map((row) => ({ id: row.id, name: row.name, kg: row.kg, detail: `${row.lists} alistados` }))}
            empty="Este mes no hay alistados."
          />
          <button type="button" onClick={() => onOpen('Clientes')} className="mt-3 text-xs font-semibold text-lime-800 underline">Ver clientes</button>
        </section>
      </div>

      {data.stock_by_caliber?.length ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="mb-3 text-sm font-semibold text-lime-800">Inventario disponible por calibre</h3>
          <HorizontalBars rows={data.stock_by_caliber} empty="No hay fruta disponible." />
        </section>
      ) : null}

      <p className="text-xs text-slate-500">
        Merma de la recepción este mes: {fmtKg(data.reception.waste_kg)} kg. Alistados del mes: {data.picks.lists}.
      </p>
    </div>
  );
}
