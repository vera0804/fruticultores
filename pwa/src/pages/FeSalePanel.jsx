import { useEffect, useState } from 'react';
import {
  consultFeDocument,
  emitCreditNote,
  emitDebitNote,
  emitSaleFe,
  getFeCatalogs,
  getSaleFe,
  retryFeDocument,
} from '../services/fe.js';

const INPUT = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const BUTTON = 'rounded-lg bg-lime-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60';
const OUTLINE = 'rounded-lg border border-lime-700 bg-white px-3 py-2 text-sm text-lime-800 disabled:opacity-60';

function money(value) {
  const number = Number(value || 0);
  return number.toLocaleString('es-CR', { style: 'currency', currency: 'CRC' });
}

export default function FeSalePanel({ saleId, readOnly }) {
  const [data, setData] = useState(null);
  const [catalogs, setCatalogs] = useState(null);
  const [form, setForm] = useState({
    document_type: '01',
    sale_condition: '',
    payment_code: '',
    credit_term_days: '',
    sale_condition_other: '',
    payment_other: '',
  });
  const [note, setNote] = useState({
    documentId: '',
    kind: '03',
    reference_code: '',
    reason: '',
    return_to_inventory: false,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const [detail, catalog] = await Promise.all([getSaleFe(saleId), getFeCatalogs()]);
    setData(detail);
    setCatalogs(catalog);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [saleId]);

  async function emit() {
    setBusy(true);
    setError('');
    try {
      await emitSaleFe(saleId, { ...form, client_request_id: crypto.randomUUID() });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendNote() {
    setBusy(true);
    setError('');
    try {
      const payload = {
        ...form,
        client_request_id: crypto.randomUUID(),
        reference_code: note.reference_code,
        reason: note.reason,
        return_to_inventory: note.kind === '03' && note.return_to_inventory === true,
      };
      if (note.kind === '02') await emitDebitNote(note.documentId, payload);
      else await emitCreditNote(note.documentId, payload);
      setNote({ documentId: '', kind: '03', reference_code: '', reason: '', return_to_inventory: false });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function refresh(documentId, retry) {
    setBusy(true);
    setError('');
    try {
      if (retry) await retryFeDocument(documentId);
      else await consultFeDocument(documentId);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!data || !catalogs) return <p className="text-sm text-slate-500">Cargando comprobante de Hacienda...</p>;
  const needsTerm = ['02', '08', '10'].includes(form.sale_condition);
  const openInvoice = (data.documents || []).find((row) => ['01', '04'].includes(row.document_type) && ['queued', 'sent', 'accepted', 'error'].includes(row.fiscal_status));

  return (
    <div className="space-y-3 border-t border-slate-200 pt-3 text-sm">
      <h3 className="font-semibold text-lime-800">Comprobante de Hacienda</h3>
      <p className="text-slate-600">Es independiente del tiquete. El IVA de cada línea es el del CABYS del calibre de venta del cliente, no el 1 % del tiquete.</p>
      {error ? <p className="text-rose-800">{error}</p> : null}
      {data.blockers?.length ? <ul className="list-disc pl-5 text-rose-800">{data.blockers.map((item) => <li key={item}>{item}</li>)}</ul> : null}
      <table className="min-w-full">
        <tbody>
          {(data.lines || []).map((line) => (
            <tr key={`${line.cabysCode}-${line.description}`} className="border-t border-slate-100">
              <td className="py-1">{line.description}<div className="text-xs text-slate-500">CABYS {line.cabysCode} · tarifa {line.taxTariffCode}</div></td>
              <td className="py-1 text-right">{money(line.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-right">IVA del CABYS {money(data.tax)} · Total Hacienda {money(data.total)}</p>
      {!readOnly && !data.voided && !openInvoice && !data.blockers?.length ? (
        <div className="grid gap-2">
          <label>Tipo
            <select className={INPUT} value={form.document_type} onChange={(event) => setForm({ ...form, document_type: event.target.value })}>
              <option value="01" disabled={data.invoice_blockers?.length > 0}>Factura</option>
              <option value="04">Tiquete electrónico (cuando el cliente no requiere factura)</option>
            </select>
          </label>
          {form.document_type === '01' && data.invoice_blockers?.length ? (
            <p className="text-rose-800">{data.invoice_blockers[0]}</p>
          ) : null}
          <label>Condición de venta
            <select className={INPUT} value={form.sale_condition} onChange={(event) => setForm({ ...form, sale_condition: event.target.value })}>
              <option value="">Seleccione</option>
              {catalogs.sale_conditions.map((item) => <option key={item.code} value={item.code}>{item.code} {item.label}</option>)}
            </select>
          </label>
          {needsTerm ? (
            <label>Plazo en días
              <input className={INPUT} value={form.credit_term_days} onChange={(event) => setForm({ ...form, credit_term_days: event.target.value })} />
            </label>
          ) : null}
          {form.sale_condition === '99' ? (
            <label>Descripción de la condición
              <input className={INPUT} value={form.sale_condition_other} onChange={(event) => setForm({ ...form, sale_condition_other: event.target.value })} />
            </label>
          ) : null}
          <label>Medio de pago
            <select className={INPUT} value={form.payment_code} onChange={(event) => setForm({ ...form, payment_code: event.target.value })}>
              <option value="">Seleccione</option>
              {catalogs.payment_methods.map((item) => <option key={item.code} value={item.code}>{item.code} {item.label}</option>)}
            </select>
          </label>
          {form.payment_code === '99' ? (
            <label>Descripción del medio
              <input className={INPUT} value={form.payment_other} onChange={(event) => setForm({ ...form, payment_other: event.target.value })} />
            </label>
          ) : null}
          <button type="button" className={BUTTON} disabled={busy || (form.document_type === '01' && data.invoice_blockers?.length > 0)} onClick={emit}>Emitir en STAG</button>
        </div>
      ) : null}
      {(data.documents || []).map((row) => (
        <div key={row.id} className="rounded-lg border border-slate-200 p-2">
          <p className="font-medium">{row.document_label} · {row.status_label}</p>
          <p className="break-all text-xs text-slate-600">{row.clave}</p>
          {row.mh_message ? <p>{row.mh_message}</p> : null}
          {row.inventory_returned ? <p className="text-sm text-lime-800">La fruta volvió al inventario.</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <a className={OUTLINE} href={`/api/fe/documents/${row.id}/xml`}>XML</a>
            {readOnly ? null : <a className={OUTLINE} href={`/api/fe/documents/${row.id}/pdf`}>PDF</a>}
            {!readOnly ? <button type="button" className={OUTLINE} disabled={busy} onClick={() => refresh(row.id, false)}>Consultar</button> : null}
            {!readOnly && row.fiscal_status === 'error' ? <button type="button" className={OUTLINE} disabled={busy} onClick={() => refresh(row.id, true)}>Reintentar</button> : null}
            {!readOnly && row.fiscal_status === 'accepted' && ['01', '04'].includes(row.document_type) ? (
              <button type="button" className={OUTLINE} onClick={() => setNote({ documentId: row.id, kind: '03', reference_code: '', reason: '', return_to_inventory: false })}>Nota</button>
            ) : null}
          </div>
        </div>
      ))}
      {note.documentId ? (
        <div className="grid gap-2">
          <label>Nota
            <select className={INPUT} value={note.kind} onChange={(event) => setNote({ ...note, kind: event.target.value })}>
              <option value="03">Crédito 03</option>
              <option value="02">Débito 02</option>
            </select>
          </label>
          <label>Código de referencia
            <select className={INPUT} value={note.reference_code} onChange={(event) => setNote({ ...note, reference_code: event.target.value })}>
              <option value="">Seleccione</option>
              {catalogs.reference_codes.filter((item) => item.code !== '16').map((item) => (
                <option key={item.code} value={item.code}>{item.code} {item.label}</option>
              ))}
            </select>
          </label>
          <label>Razón
            <input className={INPUT} value={note.reason} onChange={(event) => setNote({ ...note, reason: event.target.value })} />
          </label>
          {note.kind === '03' ? (
            <label className="flex items-start gap-2 text-sm text-slate-800">
              <input
                type="checkbox"
                className="mt-1"
                checked={note.return_to_inventory === true}
                onChange={(event) => setNote({ ...note, return_to_inventory: event.target.checked })}
              />
              <span>
                La fruta vuelve al inventario
                <span className="mt-1 block font-normal text-slate-600">Marque esta opción si las cajas regresaron. Esos kilos vuelven fuera de cámara y se pueden alistar otra vez.</span>
              </span>
            </label>
          ) : null}
          <button type="button" className={BUTTON} disabled={busy} onClick={sendNote}>Emitir nota</button>
        </div>
      ) : null}
    </div>
  );
}
