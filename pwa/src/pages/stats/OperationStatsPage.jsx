import { useEffect, useState } from 'react';
import { fetchOperationStats } from '../../services/statsApi.js';

const VIEWS = [
  ['board', 'Tablero'],
  ['fruit', 'Fruta'],
  ['merma', 'Merma'],
  ['associates', 'Asociados'],
  ['sales', 'Ventas'],
  ['money', 'Dinero'],
  ['avocado', 'Aguacate'],
];

const INPUT = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toLocaleString('es-CR', { style: 'currency', currency: 'CRC' });
}

function kg(value) {
  if (value == null || value === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dateLabel(value) {
  if (!value) return '';
  const [year, month, day] = String(value).slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

function Signal({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function columnOf(header) {
  if (typeof header === 'string') return { label: header, align: 'left' };
  return { label: header.label, align: header.align === 'right' ? 'right' : 'left' };
}

function Table({ headers, rows, empty }) {
  const columns = headers.map(columnOf);
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="min-w-full border-separate border-spacing-0 text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            {columns.map((column) => (
              <th
                key={column.label}
                className={`whitespace-nowrap border-b border-slate-200 px-3 py-2 font-medium ${column.align === 'right' ? 'text-right' : 'text-left'}`}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={columns.length} className="px-3 py-4 text-slate-500">{empty}</td></tr>
          ) : rows}
        </tbody>
      </table>
    </div>
  );
}

function ChartCard({ title, hint, children, className = '' }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white p-4 ${className}`}>
      <h2 className="text-sm font-semibold text-lime-800">{title}</h2>
      {hint ? <p className="mt-0.5 text-xs text-slate-500">{hint}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Legend({ items }) {
  return (
    <div className="mt-3 flex flex-wrap gap-3 text-xs text-slate-500">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${item.color}`} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function bucketTick(value, bucket) {
  const text = dateLabel(value);
  if (bucket === 'month' && text.length >= 10) return text.slice(3);
  return text.slice(0, 5);
}

function barWidth(value, max) {
  const number = Number(value) || 0;
  if (number <= 0 || max <= 0) return '0%';
  return `${Math.max((number / max) * 100, 2)}%`;
}

function ColumnCompare({ rows, bucket, leftKey, rightKey, leftLabel, rightLabel, formatValue, empty }) {
  const max = Math.max(1, ...rows.flatMap((row) => [Number(row[leftKey]) || 0, Number(row[rightKey]) || 0]));
  if (rows.length === 0) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <div>
      <div className="flex h-44 items-end gap-1">
        {rows.map((row) => (
          <div key={row.bucket} className="flex min-w-0 flex-1 flex-col items-center justify-end" title={`${dateLabel(row.bucket)}: ${leftLabel} ${formatValue(row[leftKey])}, ${rightLabel} ${formatValue(row[rightKey])}`}>
            <div className="flex h-36 w-full items-end justify-center gap-0.5">
              <div className="w-[42%] max-w-3 rounded-t bg-lime-700" style={{ height: barWidth(row[leftKey], max) }} />
              <div className="w-[42%] max-w-3 rounded-t bg-slate-400" style={{ height: barWidth(row[rightKey], max) }} />
            </div>
            <span className="mt-1 w-full truncate text-center text-[10px] text-slate-500">{bucketTick(row.bucket, bucket)}</span>
          </div>
        ))}
      </div>
      <Legend items={[{ label: leftLabel, color: 'bg-lime-700' }, { label: rightLabel, color: 'bg-slate-400' }]} />
    </div>
  );
}

function RankBars({ rows, labelKey, valueKey, formatValue, empty, color = 'bg-lime-700' }) {
  const max = Math.max(1, ...rows.map((row) => Number(row[valueKey]) || 0));
  if (!rows.some((row) => Number(row[valueKey]))) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <div className="space-y-2.5">
      {rows.map((row) => (
        <div key={row.key || row[labelKey]}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-slate-800">{row[labelKey]}</span>
            <span className="shrink-0 tabular-nums text-slate-600">{formatValue(row[valueKey])}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100">
            <div className={`h-2 rounded-full ${color}`} style={{ width: barWidth(row[valueKey], max) }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function PairBars({ rows, labelKey, leftKey, rightKey, leftLabel, rightLabel, formatValue, empty }) {
  const max = Math.max(1, ...rows.flatMap((row) => [Number(row[leftKey]) || 0, Number(row[rightKey]) || 0]));
  if (!rows.some((row) => Number(row[leftKey]) || Number(row[rightKey]))) {
    return <p className="text-sm text-slate-500">{empty}</p>;
  }
  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <div key={row.key || row[labelKey]}>
          <p className="mb-1 text-sm font-medium text-slate-800">{row[labelKey]}</p>
          {[
            [leftLabel, row[leftKey], 'bg-lime-700'],
            [rightLabel, row[rightKey], 'bg-slate-400'],
          ].map(([label, value, color]) => (
            <div key={label} className="mt-1 grid grid-cols-[7.5rem_1fr_auto] items-center gap-2 text-xs">
              <span className="text-slate-500">{label}</span>
              <div className="h-2 rounded-full bg-slate-100">
                <div className={`h-2 rounded-full ${color}`} style={{ width: barWidth(value, max) }} />
              </div>
              <span className="tabular-nums text-slate-700">{formatValue(value)}</span>
            </div>
          ))}
        </div>
      ))}
      <Legend items={[{ label: leftLabel, color: 'bg-lime-700' }, { label: rightLabel, color: 'bg-slate-400' }]} />
    </div>
  );
}

export default function OperationStatsPage() {
  const [view, setView] = useState('board');
  const [preset, setPreset] = useState('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fruitTypeId, setFruitTypeId] = useState('');
  const [periodId, setPeriodId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const rangeReady = preset !== 'range' || (from && to);
  const harvestReady = preset !== 'harvest' || periodId;

  useEffect(() => {
    if (!rangeReady || !harvestReady) return undefined;
    let cancel = false;
    setLoading(true);
    setError('');
    fetchOperationStats({
      view,
      preset,
      from: preset === 'range' ? from : '',
      to: preset === 'range' ? to : '',
      fruitTypeId: view === 'avocado' || view === 'money' ? '' : fruitTypeId,
      periodId: preset === 'harvest' ? periodId : '',
    })
      .then((payload) => {
        if (cancel) return;
        setData(payload);
        setFrom(payload.range.from);
        setTo(payload.range.to);
      })
      .catch((err) => {
        if (!cancel) setError(err?.message || 'No se pudieron cargar las estadísticas.');
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [view, preset, fruitTypeId, periodId, rangeReady, harvestReady, from, to]);

  const range = data?.range;

  return (
    <section className="mx-auto max-w-6xl space-y-4 text-slate-800">
      <div>
        <h1 className="text-xl font-semibold text-lime-800">Estadísticas</h1>
        <p className="text-sm text-slate-600">
          Historial de la operación. Lo recibido y lo vendido siguen el periodo. La existencia y la lista de atención son de ahora.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {VIEWS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={`rounded-lg px-3 py-1.5 text-sm ${view === id ? 'bg-lime-700 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Periodo
          <select
            className={`${INPUT} mt-1 block`}
            value={preset}
            onChange={(event) => setPreset(event.target.value)}
          >
            <option value="week">Esta semana</option>
            <option value="month">Este mes</option>
            <option value="range">Rango</option>
            <option value="harvest">Periodo de cosecha</option>
          </select>
        </label>
        <label className="text-sm">
          Desde
          <input type="date" className={`${INPUT} mt-1 block`} value={from} disabled={preset !== 'range'} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="text-sm">
          Hasta
          <input type="date" className={`${INPUT} mt-1 block`} value={to} disabled={preset !== 'range'} onChange={(event) => setTo(event.target.value)} />
        </label>
        {preset === 'harvest' ? (
          <label className="text-sm">
            Cosecha
            <select className={`${INPUT} mt-1 block`} value={periodId} onChange={(event) => setPeriodId(event.target.value)}>
              <option value="">Seleccione</option>
              {(data?.harvestPeriods || []).map((period) => (
                <option key={period.id} value={period.id}>{period.label}</option>
              ))}
            </select>
          </label>
        ) : null}
        {view !== 'avocado' && view !== 'money' ? (
          <label className="text-sm">
            Fruta
            <select className={`${INPUT} mt-1 block`} value={fruitTypeId} onChange={(event) => setFruitTypeId(event.target.value)}>
              <option value="">Todas</option>
              {(data?.fruitTypes || []).map((fruit) => (
                <option key={fruit.id} value={fruit.id}>{fruit.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        {range ? (
          <p className="pb-2 text-xs text-slate-500">
            {dateLabel(range.from)} a {dateLabel(range.to)}. Anterior: {dateLabel(range.previousFrom)} a {dateLabel(range.previousTo)}.
          </p>
        ) : null}
      </div>

      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
      {loading || !data ? <p className="text-sm text-slate-500">Cargando estadísticas...</p> : (
        <>
          {view === 'board' ? <Board data={data} /> : null}
          {view === 'fruit' ? <Fruit data={data} /> : null}
          {view === 'merma' ? <Merma data={data} /> : null}
          {view === 'associates' ? <Associates data={data} /> : null}
          {view === 'sales' ? <Sales data={data} /> : null}
          {view === 'money' ? <Money data={data} /> : null}
          {view === 'avocado' ? <Avocado data={data} /> : null}
        </>
      )}
    </section>
  );
}

function Board({ data }) {
  const signals = data.signals || {};
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Signal label="Kilos recibidos" value={`${kg(signals.receivedKg)} kg`} hint={`Antes ${kg(signals.receivedKgPrevious)} kg · ${signals.receivedLots || 0} lotes`} />
        <Signal label="Sin clasificar ahora" value={`${kg(signals.unclassifiedKg)} kg`} hint="Existencia actual" />
        <Signal label="Disponible ahora" value={`${kg(signals.availableKg)} kg`} hint="Con calibre, en cámara o cajas" />
        <Signal label="Listos sin tiquete" value={String(signals.readyWithoutSale || 0)} hint="Alistados de ahora" />
        <Signal label="Kilos vendidos" value={`${kg(signals.soldKg)} kg`} hint={`Antes ${kg(signals.soldKgPrevious)} kg · ${money(signals.soldTotal)}`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <ChartCard className="lg:col-span-3" title="Recibido y vendido" hint="Cada grupo es un día, una semana o un mes, según el periodo.">
          <ColumnCompare
            rows={data.series || []}
            bucket={data.range?.bucket}
            leftKey="receivedKg"
            rightKey="soldKg"
            leftLabel="Recibido"
            rightLabel="Vendido"
            formatValue={(value) => `${kg(value)} kg`}
            empty="No hay kilos en este periodo."
          />
        </ChartCard>
        <ChartCard className="lg:col-span-2" title="Contra el periodo anterior" hint="Misma cantidad de días, justo antes.">
          <PairBars
            rows={[
              { key: 'recibidos', name: 'Recibidos', now: signals.receivedKg, before: signals.receivedKgPrevious },
              { key: 'vendidos', name: 'Vendidos', now: signals.soldKg, before: signals.soldKgPrevious },
            ]}
            labelKey="name"
            leftKey="now"
            rightKey="before"
            leftLabel="Este periodo"
            rightLabel="Anterior"
            formatValue={(value) => `${kg(value)} kg`}
            empty="No hay kilos para comparar."
          />
        </ChartCard>
      </div>
      <h2 className="text-base font-semibold text-lime-800">Para atender ahora</h2>
      <Table
        headers={['Aviso', 'Detalle']}
        empty="No hay avisos."
        rows={(data.attention || []).map((item) => (
          <tr key={`${item.kind}-${item.title}`} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{item.title}</td>
            <td className="px-3 py-2">{item.kind === 'afiliacion' ? money(item.detail) : item.detail}</td>
          </tr>
        ))}
      />
    </div>
  );
}

function Fruit({ data }) {
  return (
    <div className="space-y-4">
      <ChartCard title="Recibido y vendido" hint="Kilos del periodo. La existencia de abajo es la de ahora, no la del periodo.">
        <ColumnCompare
          rows={data.series || []}
          bucket={data.range?.bucket}
          leftKey="receivedKg"
          rightKey="soldKg"
          leftLabel="Recibido"
          rightLabel="Vendido"
          formatValue={(value) => `${kg(value)} kg`}
          empty="No hay kilos en este periodo."
        />
      </ChartCard>
      <ChartCard title="Existencia actual por calibre" hint="Fruta clasificada disponible ahora. El desecho no entra.">
        <RankBars
          rows={(data.stock || []).map((row) => ({ ...row, key: row.caliberName }))}
          labelKey="caliberName"
          valueKey="kg"
          formatValue={(value) => `${kg(value)} kg`}
          empty="No hay fruta clasificada disponible."
        />
      </ChartCard>
      <Table
        headers={['Calibre', { label: 'Kilos', align: 'right' }]}
        empty="No hay fruta clasificada disponible."
        rows={(data.stock || []).map((row) => (
          <tr key={row.caliberName} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{row.caliberName}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.kg)}</td>
          </tr>
        ))}
      />
    </div>
  );
}

function Merma({ data }) {
  const merma = data.merma || {};
  const open = Number(merma.openLots) > 0;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        La merma es de los asociados. La esperada es el descuento de la recepción. La real suma lo encontrado en la selección, en el alistado y en Hacer inventario, sobre los lotes recibidos en el periodo.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Signal label="Merma esperada" value={`${kg(merma.expectedKg)} kg`} hint="Descuento de la recepción" />
        <Signal
          label="Merma real"
          value={`${kg(merma.realKg)} kg`}
          hint={`Selección ${kg(merma.selectionKg)} kg · Alistado ${kg(merma.pickKg)} kg · Inventario ${kg(merma.countKg)} kg${open ? ' · Hasta ahora' : ''}`}
        />
        <Signal label="Esperada menos real" value={`${kg(merma.gapKg)} kg`} hint="Merma de recepción menos merma real" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Esperada y real" hint="La esperada es el descuento de la recepción. La real es la encontrada después.">
          <PairBars
            rows={[{ key: 'merma', name: 'Merma del periodo', expected: merma.expectedKg, real: merma.realKg }]}
            labelKey="name"
            leftKey="expected"
            rightKey="real"
            leftLabel="Esperada"
            rightLabel="Real"
            formatValue={(value) => `${kg(value)} kg`}
            empty="No hay merma en este periodo."
          />
        </ChartCard>
        <ChartCard title="De dónde sale la merma real" hint="Selección, alistado e inventario de los lotes recibidos en el periodo.">
          <RankBars
            rows={[
              { key: 'seleccion', name: 'Selección', kg: merma.selectionKg },
              { key: 'alistado', name: 'Alistado', kg: merma.pickKg },
              { key: 'inventario', name: 'Inventario', kg: merma.countKg },
            ]}
            labelKey="name"
            valueKey="kg"
            formatValue={(value) => `${kg(value)} kg`}
            empty="Todavía no hay merma real en este periodo."
          />
        </ChartCard>
      </div>
      {Number(merma.otherKg) > 0 ? (
        <p className="text-sm text-slate-600">En el inventario hay {kg(merma.otherKg)} kg con otra causa. Esa cantidad no entra en la merma real.</p>
      ) : null}
      <h2 className="text-base font-semibold text-lime-800">Merma real en cada salida</h2>
      <p className="text-sm text-slate-600">Es la merma encontrada al alistar. El peso neto de la caja es el bruto menos 1,5 kg por caja.</p>
      <Table
        headers={['Fecha', 'Alistado', 'Cliente', 'Calibre', { label: 'Cajas', align: 'right' }, { label: 'Neto kg', align: 'right' }, { label: 'Merma real kg', align: 'right' }]}
        empty="No hay salidas en este periodo."
        rows={(data.salidas || []).map((row) => (
          <tr key={`${row.pickNumber}-${row.caliberName}-${row.issuedOn}`} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{dateLabel(row.issuedOn)}</td>
            <td className="px-3 py-2">{row.pickNumber}</td>
            <td className="px-3 py-2">{row.customerName}</td>
            <td className="px-3 py-2">{row.caliberName}</td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{row.boxes}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.netKg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.weighKg)}</td>
          </tr>
        ))}
      />
      <h2 className="text-base font-semibold text-lime-800">Lotes recibidos en el periodo</h2>
      <p className="text-sm text-slate-600">El resultado de cada lote es la merma de recepción menos la merma real. Si el lote aún tiene fruta, la cifra es la encontrada hasta ahora.</p>
      <Table
        headers={['Lote', 'Fecha', 'Asociado', { label: 'Recepción kg', align: 'right' }, { label: 'Real kg', align: 'right' }, { label: 'Resultado kg', align: 'right' }]}
        empty="No hay lotes recibidos en este periodo."
        rows={(data.lots || []).map((row) => (
          <tr key={row.lotNumber} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{row.lotNumber}</td>
            <td className="px-3 py-2">{dateLabel(row.receivedOn)}</td>
            <td className="px-3 py-2">{row.associateName}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.receptionKg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">
              {kg(row.realKg)}
              {row.complete ? null : <span className="block text-xs text-slate-500">Hasta ahora</span>}
            </td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">
              {kg(row.resultKg)}
              {row.complete ? null : <span className="block text-xs text-slate-500">Aún tiene fruta</span>}
            </td>
          </tr>
        ))}
      />
    </div>
  );
}

function Associates({ data }) {
  return (
    <div className="space-y-4">
      <ChartCard title="Kilos recibidos por asociado" hint="Entregas del periodo. El pago y la afiliación siguen en la tabla.">
        <RankBars
          rows={(data.associates || []).map((row) => ({ ...row, key: row.associateId || row.associateName }))}
          labelKey="associateName"
          valueKey="receivedKg"
          formatValue={(value) => `${kg(value)} kg`}
          empty="No hay entregas en este periodo."
        />
      </ChartCard>
      <Table
        headers={['Asociado', { label: 'Recibido kg', align: 'right' }, { label: 'Liquidado kg', align: 'right' }, { label: 'Pago real', align: 'right' }, { label: 'Quedó por afiliación', align: 'right' }, { label: 'Total del recibo', align: 'right' }]}
        empty="No hay entregas ni liquidaciones en este periodo."
        rows={(data.associates || []).map((row) => (
          <tr key={row.associateId || row.associateName} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{row.associateName}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.receivedKg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.settledKg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.payable)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.withholding)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.settledTotal)}</td>
          </tr>
        ))}
      />
      <ChartCard title="Kilos liquidados por calibre" hint="El precio por kilo queda en la tabla.">
        <RankBars
          rows={(data.prices || []).map((row) => ({ ...row, key: row.caliberName }))}
          labelKey="caliberName"
          valueKey="kg"
          formatValue={(value) => `${kg(value)} kg`}
          empty="No hay recibos de selección en este periodo."
        />
      </ChartCard>
      <h2 className="text-base font-semibold text-lime-800">Precio de liquidación por calibre</h2>
      <Table
        headers={['Calibre', { label: 'Kilos', align: 'right' }, { label: 'Precio por kg', align: 'right' }]}
        empty="No hay recibos de selección en este periodo."
        rows={(data.prices || []).map((row) => (
          <tr key={row.caliberName} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{row.caliberName}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.kg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.pricePerKg)}</td>
          </tr>
        ))}
      />
    </div>
  );
}

function Sales({ data }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Signal label="Vendido en el periodo" value={money(data.sold?.total)} hint={`${kg(data.sold?.kg)} kg · IVA ${money(data.sold?.iva)}`} />
        <Signal label="Cobrado por fecha de pago" value={money(data.collected?.total)} hint={`${data.collected?.sales || 0} tiquetes`} />
        <Signal label="Pendiente de este periodo" value={money(data.pending?.total)} hint={`${data.pending?.sales || 0} tiquetes`} />
      </div>
      <ChartCard title="Monto por cliente" hint="Ventas del periodo. El cobrado se cuenta por fecha de pago, no por cliente.">
        <RankBars
          rows={(data.customers || []).map((row) => ({ ...row, key: row.customerId || row.customerName }))}
          labelKey="customerName"
          valueKey="amount"
          formatValue={money}
          empty="No hay ventas en este periodo."
        />
      </ChartCard>
      <h2 className="text-base font-semibold text-lime-800">Por cliente</h2>
      <Table
        headers={['Cliente', { label: 'Kilos', align: 'right' }, { label: 'Precio medio', align: 'right' }, { label: 'Monto', align: 'right' }]}
        empty="No hay ventas en este periodo."
        rows={(data.customers || []).map((row) => (
          <tr key={row.customerId || row.customerName} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{row.customerName}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.kg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.pricePerKg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.amount)}</td>
          </tr>
        ))}
      />
      <h2 className="text-base font-semibold text-lime-800">Precio de venta contra liquidación</h2>
      <Table
        headers={['Tiquete', 'Detalle', { label: 'Kilos', align: 'right' }, { label: 'Venta', align: 'right' }, { label: 'Liquidación', align: 'right' }, { label: 'Diferencia', align: 'right' }, 'Cobro']}
        empty="No hay líneas de venta en este periodo."
        rows={(data.lines || []).map((row, index) => (
          <tr key={`${row.saleNumber}-${index}`} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{row.saleNumber}</td>
            <td className="px-3 py-2">{row.description}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.kg)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.salePrice)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{row.liquidationPrice == null ? '—' : money(row.liquidationPrice)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{row.spreadPerKg == null ? '—' : money(row.spreadPerKg)}</td>
            <td className="px-3 py-2">{row.paymentStatus === 'pagado' ? `Pagado ${dateLabel(row.paidOn)} · ${row.paymentMethod}` : 'Pendiente'}</td>
          </tr>
        ))}
      />
    </div>
  );
}

function Money({ data }) {
  const moneyData = data.money || {};
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Signal label="Tiquetes" value={money(moneyData.salesTotal)} hint={`Subtotal ${money(moneyData.salesSubtotal)} · IVA ${money(moneyData.salesIva)}`} />
        <Signal label="Por pagar a asociados" value={money(moneyData.payable)} hint={`La factura reporta ${money(moneyData.settlementTotal)}. En la realidad se paga este monto.`} />
        <Signal label="Quedó por afiliación" value={money(moneyData.withholding)} hint="Se queda en la Asociación. No se reporta en la factura electrónica." />
        <Signal label="Gastos" value={money(moneyData.expenseTotal)} />
        <Signal label="Salarios" value={money(moneyData.payrollCost)} hint={`Fijos ${money((moneyData.payrollCost || 0) - (moneyData.occasionalPay || 0))} · ocasionales ${money(moneyData.occasionalPay)} · ${kg(moneyData.laborHours)} h de jornadas`} />
      </div>
      <p className="text-sm text-slate-700">
        Lectura del periodo: {money(moneyData.periodResult)}. Es tiquetes menos el pago real al asociado, gastos y salarios. El aguinaldo entra en gastos solo cuando se paga. La rebaja por afiliación queda en la Asociación, aunque la factura electrónica reporte el total del recibo. No es el dinero cobrado ni un estado financiero.
      </p>
      <ChartCard title="De qué se compone el periodo" hint="Cada barra es un monto aparte. No son partes de un mismo total.">
        <RankBars
          rows={[
            { key: 'tiquetes', name: 'Tiquetes', amount: moneyData.salesTotal },
            { key: 'pago', name: 'Por pagar a asociados', amount: moneyData.payable },
            { key: 'afiliacion', name: 'Quedó por afiliación', amount: moneyData.withholding },
            { key: 'gastos', name: 'Gastos', amount: moneyData.expenseTotal },
            { key: 'planilla', name: 'Salarios', amount: moneyData.payrollCost },
          ]}
          labelKey="name"
          valueKey="amount"
          formatValue={money}
          empty="No hay montos en este periodo."
        />
      </ChartCard>
      <ChartCard title="Gastos por categoría">
        <RankBars
          rows={(moneyData.expenses || []).map((row) => ({ ...row, key: row.categoryName }))}
          labelKey="categoryName"
          valueKey="amount"
          formatValue={money}
          empty="No hay gastos en este periodo."
          color="bg-slate-500"
        />
      </ChartCard>
      <Table
        headers={['Categoría', { label: 'Monto', align: 'right' }]}
        empty="No hay gastos en este periodo."
        rows={(moneyData.expenses || []).map((row) => (
          <tr key={row.categoryName} className="border-t border-slate-100 align-top">
            <td className="px-3 py-2">{row.categoryName}</td>
            <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{money(row.amount)}</td>
          </tr>
        ))}
      />
    </div>
  );
}

function Avocado({ data }) {
  const avocadoData = data.avocado || { periods: [] };
  if (!avocadoData.periods?.length) {
    return <p className="text-sm text-slate-600">No hay un periodo de estimación de aguacate que cubra estas fechas.</p>;
  }
  return (
    <div className="space-y-6">
      {avocadoData.periods.map((period) => (
        <section key={period.id} className="space-y-3">
          <h2 className="text-base font-semibold text-lime-800">{avocadoData.fruitName} · {period.label}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Signal label="Estimado general" value={period.estimatedKg == null ? 'Sin estimación' : `${kg(period.estimatedKg)} kg`} />
            <Signal label="Recibido en el periodo" value={`${kg(period.receivedKg)} kg`} />
          </div>
          <ChartCard title="Estimado y recibido" hint="El estimado general es el de la ficha. Lo recibido son las entregas del periodo.">
            <PairBars
              rows={[{
                key: 'general',
                name: 'General',
                estimated: period.estimatedKg || 0,
                received: period.receivedKg,
              }]}
              labelKey="name"
              leftKey="estimated"
              rightKey="received"
              leftLabel="Estimado"
              rightLabel="Recibido"
              formatValue={(value) => `${kg(value)} kg`}
              empty="No hay estimación ni entregas en este periodo."
            />
          </ChartCard>
          {(period.associates || []).length > 0 ? (
            <ChartCard title="Por asociado" hint="El estimado es el de la ficha. Lo recibido se cuenta en las entregas.">
              <PairBars
                rows={period.associates.map((row) => ({ ...row, key: row.associateId || row.associateName }))}
                labelKey="associateName"
                leftKey="estimatedKg"
                rightKey="receivedKg"
                leftLabel="Estimado"
                rightLabel="Recibido"
                formatValue={(value) => `${kg(value)} kg`}
                empty="No hay estimaciones por asociado."
              />
            </ChartCard>
          ) : null}
          <Table
            headers={['Asociado', { label: 'Estimado kg', align: 'right' }, { label: 'Recibido kg', align: 'right' }]}
            empty="No hay estimaciones por asociado."
            rows={(period.associates || []).map((row) => (
              <tr key={row.associateId || row.associateName} className="border-t border-slate-100 align-top">
                <td className="px-3 py-2">{row.associateName}</td>
                <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.estimatedKg)}</td>
                <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.receivedKg)}</td>
              </tr>
            ))}
          />
          {(period.farms || []).length > 0 ? (
            <>
              <p className="text-sm text-slate-600">El estimado por finca queda en la ficha. Lo recibido se cuenta por asociado.</p>
              <Table
                headers={['Asociado', 'Finca', { label: 'Estimado kg', align: 'right' }]}
                empty=""
                rows={period.farms.map((row) => (
                  <tr key={`${row.associateName}-${row.farmName}`} className="border-t border-slate-100 align-top">
                    <td className="px-3 py-2">{row.associateName}</td>
                    <td className="px-3 py-2">{row.farmName || 'Sin nombre'}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-right tabular-nums">{kg(row.estimatedKg)}</td>
                  </tr>
                ))}
              />
            </>
          ) : null}
        </section>
      ))}
    </div>
  );
}
