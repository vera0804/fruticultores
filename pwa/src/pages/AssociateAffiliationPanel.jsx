import { useEffect, useState } from 'react';
import {
  addAssociateAffiliationPayment,
  downloadAffiliationBalancePdf,
  getAssociateAffiliation,
  openAssociateAffiliation,
} from '../services/associates.js';

const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';
const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';

function todayCostaRica() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

function formatDate(value) {
  if (!value) return '—';
  const [year, month, day] = String(value).slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC' }).format(number);
}

export default function AssociateAffiliationPanel({ associateId, readOnly }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [choice, setChoice] = useState('paid');
  const [affiliatedOn, setAffiliatedOn] = useState(todayCostaRica());
  const [paymentOn, setPaymentOn] = useState(todayCostaRica());
  const [paymentAmount, setPaymentAmount] = useState('');

  async function refresh() {
    const next = await getAssociateAffiliation(associateId);
    setData(next);
  }

  useEffect(() => {
    setData(null);
    setError('');
    refresh().catch((err) => setError(err?.message || 'No se pudo cargar la afiliación.'));
  }, [associateId]);

  async function handleOpen(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const next = await openAssociateAffiliation(associateId, {
        choice,
        affiliated_on: affiliatedOn,
      });
      setData(next);
    } catch (err) {
      setError(err?.message || 'No se pudo abrir la cuenta.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePdf() {
    setSaving(true);
    setError('');
    try {
      await downloadAffiliationBalancePdf(associateId, 'saldos-afiliacion.pdf');
    } catch (err) {
      setError(err?.message || 'No se pudo generar el PDF de saldos de afiliación.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePayment(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const next = await addAssociateAffiliationPayment(associateId, {
        movement_on: paymentOn,
        amount: paymentAmount,
      });
      setPaymentAmount('');
      setData(next);
    } catch (err) {
      setError(err?.message || 'No se pudo registrar el aporte.');
    } finally {
      setSaving(false);
    }
  }

  if (!data) return <p className="text-sm text-slate-500">Cargando afiliación...</p>;

  return (
    <div className="space-y-3 text-sm text-slate-800">
      <p className="text-xs font-semibold uppercase text-slate-500">Afiliación</p>
      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">{error}</p> : null}
      {data.account ? (
        <>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <dt className="text-xs uppercase text-slate-500">Monto original</dt>
              <dd className="font-semibold">{formatMoney(data.account.original_amount)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase text-slate-500">Afiliado desde</dt>
              <dd>{formatDate(data.account.affiliated_on)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase text-slate-500">Saldo</dt>
              <dd className="font-semibold">{formatMoney(data.balance)}</dd>
            </div>
          </dl>
          {readOnly ? null : (
            <button type="button" onClick={handlePdf} disabled={saving} className={OUTLINE_BUTTON_CLASS}>
              Descargar PDF de saldos
            </button>
          )}
          {data.movements?.length ? (
            <ul className="space-y-1 text-slate-700">
              {data.movements.map((movement) => (
                <li key={movement.id}>
                  {formatDate(movement.movement_on)} · {movement.kind === 'rebajo' ? 'Rebajo en recibo' : 'Aporte'} · {formatMoney(movement.amount)}
                </li>
              ))}
            </ul>
          ) : null}
          {readOnly || Number(data.balance) <= 0 ? null : (
            <form onSubmit={handlePayment} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label>
                Fecha del aporte
                <input type="date" value={paymentOn} onChange={(event) => setPaymentOn(event.target.value)} className={`${INPUT_CLASS} mt-1`} required />
              </label>
              <label>
                Monto
                <input value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} className={`${INPUT_CLASS} mt-1`} inputMode="decimal" required />
              </label>
              <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>Registrar aporte</button>
            </form>
          )}
        </>
      ) : readOnly ? (
        <p className="text-slate-600">Este asociado todavía no tiene cuenta de afiliación.</p>
      ) : (
        <form onSubmit={handleOpen} className="space-y-3">
          <p className="text-slate-600">Este asociado ya estaba registrado. Indique cómo queda su afiliación.</p>
          <label className="block">
            Fecha de afiliación
            <input type="date" value={affiliatedOn} onChange={(event) => setAffiliatedOn(event.target.value)} className={`${INPUT_CLASS} mt-1`} required />
          </label>
          <div className="space-y-2">
            {[
              ['paid', 'Ya pagó la afiliación'],
              ['pay_now', 'Cancela ahora'],
              ['owes', 'No cancela. Queda por cobrar'],
            ].map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input type="radio" name="existing-affiliation" checked={choice === value} onChange={() => setChoice(value)} />
                {label}
              </label>
            ))}
          </div>
          <button type="submit" disabled={saving} className={OUTLINE_BUTTON_CLASS}>{saving ? 'Guardando...' : 'Abrir cuenta'}</button>
        </form>
      )}
    </div>
  );
}
