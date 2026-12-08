import { Fragment, useEffect, useState } from 'react';
import {
  closeInventoryCount,
  listInventoryCounts,
  openInventoryCount,
  saveInventoryCount,
} from '../services/fruitInventory.js';

const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm';
const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';

function formatKg(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

function toCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function gapText(book, found) {
  const left = toCents(book);
  const right = toCents(found);
  if (left == null || right == null) return '';
  const gap = right - left;
  if (gap === 0) return 'Igual';
  const kilos = formatKg(Math.abs(gap) / 100);
  return gap < 0 ? `Faltan ${kilos}` : `Sobran ${kilos}`;
}

function valuesFrom(count) {
  const next = {};
  (count?.lines || []).forEach((line) => {
    next[line.key] = {
      found: line.selection_pending ? String(line.book_kg) : (line.found_kg ?? ''),
      cause: line.shortage_cause || '',
      detail: line.shortage_detail || '',
    };
  });
  return next;
}

function entriesOf(count, values) {
  return (count?.lines || []).map((line) => {
    const value = values[line.key] || {};
    const found = line.selection_pending ? line.book_kg : String(value.found ?? '');
    const lower = !line.selection_pending && toCents(found) != null && toCents(found) < toCents(line.book_kg);
    return {
      key: line.key,
      foundKg: found,
      cause: lower ? value.cause : '',
      detail: lower && value.cause === 'other' ? value.detail : '',
    };
  });
}

function sumKg(lines, field) {
  return (lines || []).reduce((sum, line) => sum + (Number(line[field]) || 0), 0);
}

function groupsByPlace(lines) {
  const groups = [];
  const index = new Map();
  (lines || []).forEach((line) => {
    const name = line.place_name || 'Sin lugar';
    if (!index.has(name)) {
      const group = { name, lines: [] };
      index.set(name, group);
      groups.push(group);
    }
    index.get(name).lines.push(line);
  });
  return groups;
}

export default function FruitInventoryCount({ fruitId, onClose, onApplied }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState(null);
  const [history, setHistory] = useState([]);
  const [values, setValues] = useState({});
  const [showHistory, setShowHistory] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    listInventoryCounts(fruitId)
      .then((data) => {
        if (cancelled) return;
        setCurrent(data?.current || null);
        setHistory(data?.history || []);
        setValues(valuesFrom(data?.current));
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'No se pudo cargar el inventario.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fruitId]);

  function patchValue(key, patch) {
    setValues((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }

  async function start() {
    setSaving(true);
    setError('');
    try {
      const opened = await openInventoryCount(fruitId);
      setCurrent(opened);
      setValues(valuesFrom(opened));
      setDone('');
    } catch (err) {
      setError(err?.message || 'No se pudo abrir el inventario.');
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const saved = await saveInventoryCount(current.id, entriesOf(current, values));
      setCurrent(saved);
      setValues(valuesFrom(saved));
    } catch (err) {
      setError(err?.message || 'No se pudo guardar el inventario.');
    } finally {
      setSaving(false);
    }
  }

  async function closeCount() {
    if (!window.confirm('Se ajustan solo los calibres con peso. Los campos vacíos no cambian. ¿Cerrar el inventario?')) return;
    setSaving(true);
    setError('');
    try {
      const closed = await closeInventoryCount(current.id, entriesOf(current, values));
      const moved = sumKg(closed.lines, 'move_kg') / 2;
      const shrink = sumKg(closed.lines, 'shrink_kg');
      const gain = sumKg(closed.lines, 'gain_kg');
      setDone(`Inventario cerrado. Traslado ${formatKg(moved)} kg. Merma ${formatKg(shrink)} kg. Sobrante ${formatKg(gain)} kg. El total del inventario queda con lo pesado.`);
      setCurrent(null);
      try {
        if (onApplied) await onApplied();
      } catch (refreshError) {
        setError(refreshError?.message || 'El inventario se cerró, pero no se pudo actualizar el total.');
      }
    } catch (err) {
      if (err?.status === 409 && err.body?.count) {
        setCurrent(err.body.count);
        setValues(valuesFrom(err.body.count));
      }
      setError(err?.message || 'No se pudo cerrar el inventario.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        El conteo va por cámara. Puede pesar solo los calibres que quiera ajustar: el campo vacío se deja como está registrado. Si un calibre falta en una cámara y sobra en otra, y ambos se pesaron, el sistema lo pasa. Lo que siga faltando se resta del inventario. Los kilos apartados en un avance no se rebajan.
      </p>
      {error ? <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
      {done ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-800">{done}</p>
          <button type="button" className={PRIMARY_BUTTON_CLASS} onClick={onClose}>Volver al inventario</button>
        </div>
      ) : null}
      {loading ? <p className="text-sm text-slate-500">Cargando...</p> : null}
      {!loading && !current && !done ? (
        <button type="button" className={PRIMARY_BUTTON_CLASS} disabled={saving} onClick={start}>
          Empezar inventario
        </button>
      ) : null}
      {current ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <p className="text-sm text-slate-500">Abierto {current.opened_at}</p>
          {current.lines.length === 0 ? (
            <p className="text-sm text-slate-600">No hay fruta registrada para contar.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3 font-medium">Qué</th>
                    <th className="py-2 pr-3 font-medium">Dónde</th>
                    <th className="py-2 pr-3 text-right font-medium">Registrado</th>
                    <th className="py-2 pr-3 text-right font-medium">Apartado</th>
                    <th className="py-2 pr-3 font-medium">Pesado</th>
                    <th className="py-2 pr-3 font-medium">Diferencia</th>
                    <th className="py-2 font-medium">Causa</th>
                  </tr>
                </thead>
                <tbody>
                  {groupsByPlace(current.lines).map((group) => (
                    <Fragment key={`place-${group.name}`}>
                      <tr className="border-b border-slate-200 bg-slate-50">
                        <td className="py-2 pr-3 font-semibold text-slate-800" colSpan={2}>{group.name}</td>
                        <td className="py-2 pr-3 text-right font-semibold tabular-nums">{formatKg(sumKg(group.lines, 'book_kg'))}</td>
                        <td className="py-2 pr-3 text-right font-semibold tabular-nums">{formatKg(sumKg(group.lines, 'reserved_kg'))}</td>
                        <td className="py-2 pr-3" colSpan={3}>
                          Total de esta cámara
                        </td>
                      </tr>
                      {group.lines.map((line) => {
                        const value = values[line.key] || { found: '', cause: '', detail: '' };
                        const foundCents = toCents(value.found);
                        const short = !line.selection_pending && foundCents != null && foundCents < toCents(line.book_kg);
                        return (
                          <tr key={line.key} className="border-b border-slate-100 align-top">
                            <td className="py-2 pr-3">
                              <div>{line.item_name}</div>
                              {(line.lots || []).length > 0 ? (
                                <p className="mt-1 text-xs text-slate-500">
                                  {line.lots.map((lot) => `${lot.lot_number} ${formatKg(lot.kilos)} kg`).join(' · ')}
                                </p>
                              ) : null}
                            </td>
                            <td className="py-2 pr-3">{line.place_name}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{formatKg(line.book_kg)}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{formatKg(line.reserved_kg)}</td>
                            <td className="py-2 pr-3">
                              {line.selection_pending ? (
                                <span className="text-slate-500">En selección</span>
                              ) : (
                                <input
                                  className={INPUT_CLASS}
                                  value={value.found}
                                  inputMode="decimal"
                                  placeholder="Sin cambio"
                                  onChange={(event) => patchValue(line.key, { found: event.target.value })}
                                />
                              )}
                            </td>
                            <td className="py-2 pr-3">{line.selection_pending ? '' : gapText(line.book_kg, value.found)}</td>
                            <td className="py-2">
                              {short ? (
                                <div className="space-y-1">
                                  <select
                                    className={INPUT_CLASS}
                                    value={value.cause}
                                    onChange={(event) => patchValue(line.key, { cause: event.target.value })}
                                  >
                                    <option value="">Seleccione</option>
                                    <option value="shrink">Merma</option>
                                    <option value="other">Otra</option>
                                  </select>
                                  {value.cause === 'other' ? (
                                    <input
                                      className={INPUT_CLASS}
                                      value={value.detail}
                                      placeholder="Detalle la causa"
                                      maxLength={200}
                                      onChange={(event) => patchValue(line.key, { detail: event.target.value })}
                                    />
                                  ) : null}
                                </div>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="rounded-lg border border-slate-300 px-4 py-2 text-sm" disabled={saving}>Guardar</button>
            <button type="button" className={PRIMARY_BUTTON_CLASS} disabled={saving} onClick={closeCount}>Cerrar inventario</button>
            <button type="button" className="text-sm" onClick={onClose}>Cancelar</button>
          </div>
        </form>
      ) : null}
      <button type="button" className="text-sm font-medium text-lime-800" onClick={() => setShowHistory((open) => !open)}>
        {showHistory ? 'Ocultar inventarios anteriores' : 'Inventarios anteriores'}
      </button>
      {showHistory ? (
        <div className="space-y-3">
          {history.length === 0 ? <p className="text-sm text-slate-500">Todavía no hay un inventario cerrado.</p> : null}
          {history.map((count) => (
            <article key={count.id} className="rounded border border-slate-200 p-3 text-sm">
              <p className="font-medium text-slate-800">
                {count.closed_at} · {count.closed_by_name || 'Administrador'}
              </p>
              <ul className="mt-2 space-y-1 text-slate-600">
                {count.lines.map((line) => (
                  <li key={line.key}>
                    {line.item_name} · {line.place_name}: registrado {formatKg(line.book_kg)}, pesado {formatKg(line.found_kg)}
                    {Number(line.move_kg) > 0 ? `, traslado ${formatKg(line.move_kg)}` : ''}
                    {Number(line.shrink_kg) > 0 ? `, ${line.shortage_cause === 'other' ? 'otra causa' : 'merma'} ${formatKg(line.shrink_kg)}` : ''}
                    {line.shortage_cause === 'other' && line.shortage_detail ? ` (${line.shortage_detail})` : ''}
                    {Number(line.gain_kg) > 0 ? `, sobrante ${formatKg(line.gain_kg)}` : ''}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}
