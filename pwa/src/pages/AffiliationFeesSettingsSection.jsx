import { useEffect, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import { createAffiliationFee, listAffiliationFees, updateAffiliationFee } from '../services/associates.js';

const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';
const CELL_INPUT_CLASS = 'w-full min-w-[8rem] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800';
const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';

function todayCostaRica() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

function formatDate(value) {
  if (!value) return 'Sin cierre';
  const [year, month, day] = String(value).slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC' }).format(number);
}

function plainAmount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return number.toFixed(2).replace(/\.00$/, '');
}

export default function AffiliationFeesSettingsSection({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [amount, setAmount] = useState('');
  const [startsOn, setStartsOn] = useState(todayCostaRica());
  const [endsOn, setEndsOn] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState({ amount: '', starts_on: '', ends_on: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function refresh() {
    const data = await listAffiliationFees();
    setRows(Array.isArray(data) ? data : []);
  }

  useEffect(() => {
    refresh().catch((err) => setError(err?.message || 'No se pudieron cargar los montos.'));
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (readOnly) return;
    setSaving(true);
    setError('');
    try {
      await createAffiliationFee({ amount_crc: amount, starts_on: startsOn, ends_on: endsOn });
      setAmount('');
      setEndsOn('');
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo guardar el monto.');
    } finally {
      setSaving(false);
    }
  }

  function startEdit(row) {
    setEditingId(row.id);
    setDraft({
      amount: plainAmount(row.amount_crc),
      starts_on: String(row.starts_on || '').slice(0, 10),
      ends_on: row.ends_on ? String(row.ends_on).slice(0, 10) : '',
    });
    setError('');
  }

  async function saveEdit() {
    if (!editingId || readOnly) return;
    setSaving(true);
    setError('');
    try {
      await updateAffiliationFee(editingId, {
        amount_crc: draft.amount,
        starts_on: draft.starts_on,
        ends_on: draft.ends_on,
      });
      setEditingId(null);
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo corregir el período.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header>
        <h3 className="text-base font-semibold text-lime-800">Monto de afiliación</h3>
        <p className="text-sm text-slate-600">
          Use Editar en la fila para corregir el monto, la fecha de inicio o la de cierre. El cierre puede quedar vacío si el período sigue vigente. Guardar monto crea un período distinto.
        </p>
      </header>
      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
      {readOnly ? null : (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
          <label className="text-sm text-slate-700">
            Monto nuevo
            <input value={amount} onChange={(event) => setAmount(event.target.value)} className={`${INPUT_CLASS} mt-1`} inputMode="decimal" required />
          </label>
          <label className="text-sm text-slate-700">
            Inicio
            <input type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} className={`${INPUT_CLASS} mt-1`} required />
          </label>
          <label className="text-sm text-slate-700">
            Cierre
            <input type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} className={`${INPUT_CLASS} mt-1`} />
          </label>
          <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>{saving ? 'Guardando...' : 'Guardar monto'}</button>
        </form>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Monto</th>
              <th className="px-3 py-2 font-medium">Inicio</th>
              <th className="px-3 py-2 font-medium">Cierre</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              {readOnly ? null : <th className="px-3 py-2 font-medium">Acciones</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={readOnly ? 4 : 5} className="px-3 py-4 text-slate-500">Todavía no hay un monto de afiliación.</td></tr>
            ) : rows.map((row) => {
              const editing = editingId === row.id;
              return (
                <tr key={row.id} className="border-t border-slate-100 text-slate-800">
                  <td className="px-3 py-2 font-medium">
                    {editing ? (
                      <input value={draft.amount} onChange={(event) => setDraft((current) => ({ ...current, amount: event.target.value }))} className={CELL_INPUT_CLASS} inputMode="decimal" aria-label="Monto" />
                    ) : formatMoney(row.amount_crc)}
                  </td>
                  <td className="px-3 py-2">
                    {editing ? (
                      <input type="date" value={draft.starts_on} onChange={(event) => setDraft((current) => ({ ...current, starts_on: event.target.value }))} className={CELL_INPUT_CLASS} aria-label="Inicio" />
                    ) : formatDate(row.starts_on)}
                  </td>
                  <td className="px-3 py-2">
                    {editing ? (
                      <input type="date" value={draft.ends_on} onChange={(event) => setDraft((current) => ({ ...current, ends_on: event.target.value }))} className={CELL_INPUT_CLASS} aria-label="Cierre" />
                    ) : formatDate(row.ends_on)}
                  </td>
                  <td className="px-3 py-2">{row.active ? 'Vigente' : 'Cerrado'}</td>
                  {readOnly ? null : (
                    <td className="px-3 py-2">
                      {editing ? (
                        <div className="flex flex-wrap gap-2">
                          <button type="button" disabled={saving} onClick={saveEdit} className={PRIMARY_BUTTON_CLASS}>Guardar</button>
                          <button type="button" disabled={saving} onClick={() => setEditingId(null)} className={OUTLINE_BUTTON_CLASS}>Cancelar</button>
                        </div>
                      ) : (
                        <button type="button" disabled={saving} onClick={() => startEdit(row)} className={OUTLINE_BUTTON_CLASS}>Editar</button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
