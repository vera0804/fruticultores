import { useEffect, useMemo, useState } from 'react';
import { canAccessElectronicInvoicing, isTenantAdmin } from '../layouts/dashboardMenuData.js';
import ListPager from '../components/ListPager.jsx';
import {
  createFruitSale,
  getFruitSale,
  getReadySalePick,
  listFruitSales,
  listReadySalePicks,
  updateFruitSalePayment,
  voidFruitSale,
  returnFruitSale,
  returnEntireFruitSale,
} from '../services/fruitSales.js';
import FeSalePanel from './FeSalePanel.jsx';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { exportTableToExcel, fetchAllPaginatedRows } from '../utils/tableExport.js';

const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';
const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';
const LOGO_SRC = '/images/FONDO%20BLANCO%201.png';
const PAYMENT_METHODS = [
  ['efectivo', 'Efectivo'],
  ['transferencia', 'Transferencia'],
  ['sinpe', 'SINPE Móvil'],
  ['cheque', 'Cheque'],
  ['tarjeta', 'Tarjeta'],
];

function costaRicaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

function emptyPayment() {
  return { status: 'pendiente', paidOn: costaRicaToday(), method: '' };
}

function paymentFromSale(sale) {
  if (!sale || sale.payment_status !== 'pagado') return emptyPayment();
  return {
    status: 'pagado',
    paidOn: sale.paid_on || costaRicaToday(),
    method: sale.payment_method || '',
  };
}

function paymentLabel(sale) {
  if (sale?.voided) return 'Anulado';
  if (sale?.payment_status === 'pagado') return 'Pagado';
  return 'Pendiente';
}

function toCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function formatMoney(cents) {
  if (cents == null) return '—';
  return (cents / 100).toLocaleString('es-CR', { style: 'currency', currency: 'CRC' });
}

function chargedCents(line) {
  return Math.max((toCents(line?.kilos) || 0) - (toCents(line?.returned_kg) || 0), 0);
}

function formatCents(amount) {
  return (amount / 100).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatKg(value) {
  const amount = toCents(value);
  if (amount == null) return '—';
  return (amount / 100).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(value) {
  if (!value) return '';
  const [date, time] = String(value).split(' ');
  const [year, month, day] = date.split('-');
  if (!year || !month || !day) return value;
  return time ? `${day}/${month}/${year} ${time}` : `${day}/${month}/${year}`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function lineAmount(kilosCents, priceCents) {
  return Math.round((kilosCents * priceCents) / 100);
}

function quoteLines(lines, chargeIva = true) {
  const amounts = lines.map((line) => {
    const kilos = toCents(line.net_kg);
    const price = toCents(line.price);
    if (kilos == null || kilos <= 0 || price == null || price <= 0) return null;
    return lineAmount(kilos, price);
  });
  if (amounts.some((amount) => amount == null)) return null;
  const subtotal = amounts.reduce((sum, amount) => sum + amount, 0);
  const iva = chargeIva ? Math.round(subtotal / 100) : 0;
  return { amounts, subtotal, iva, total: subtotal + iva };
}

function printTicket(sale) {
  const rows = (sale.lines || []).map((line) => {
    const returned = toCents(line.returned_kg) || 0;
    const note = returned > 0
      ? `<div>De ${escapeHtml(formatKg(line.kilos))} kg, devueltos ${escapeHtml(formatKg(line.returned_kg))} kg</div>`
      : '';
    return `
    <tr>
      <td>${escapeHtml(line.description)}${note}</td>
      <td class="num">${escapeHtml(formatCents(chargedCents(line)))} kg</td>
      <td class="num">${escapeHtml(formatMoney(toCents(line.price_per_kg)))}</td>
      <td class="num">${escapeHtml(formatMoney(toCents(line.amount)))}</td>
    </tr>
  `;
  }).join('');
  const order = sale.purchase_order_number
    ? `<p>Orden: ${escapeHtml(sale.purchase_order_number)}</p>`
    : '';
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  doc.open();
  const base = window.location.origin;
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><base href="${base}/"><title>${escapeHtml(sale.sale_number)}</title>
    <style>
      @page { size: 80mm auto; margin: 4mm; }
      * { box-sizing: border-box; }
      body { margin: 0; color: #000; font: 11px/1.35 Arial, sans-serif; }
      .ticket { width: 72mm; }
      h1 { margin: 4px 0; font-size: 14px; text-align: center; }
      p { margin: 0; text-align: center; }
      img { display: block; width: 100%; height: auto; max-height: 24mm; object-fit: contain; margin: 0 auto 4px; }
      table { width: 100%; border-collapse: collapse; margin-top: 6px; }
      th, td { padding: 2px 0; vertical-align: top; }
      th { text-align: left; border-bottom: 1px solid #000; }
      td.num, th.num { text-align: right; }
      .rule { border-top: 1px dashed #000; margin: 6px 0; }
      .total { display: flex; justify-content: space-between; gap: 8px; }
      .total strong { font-size: 13px; }
    </style></head><body>
    <article class="ticket">
      <img src="${LOGO_SRC}" alt="Asociación de Fruticultores de Llano Bonito de León Cortés">
      <p>${escapeHtml(sale.organization_name || '')}</p>
      <h1>Tiquete electrónico</h1>
      <p>${escapeHtml(sale.sale_number)}</p>
      <p>${escapeHtml(formatDate(sale.issued_at))}</p>
      <div class="rule"></div>
      <p style="text-align:left">Cliente: ${escapeHtml(sale.customer_name)}</p>
      <p style="text-align:left">Identificación: ${escapeHtml(sale.customer_identification)}</p>
      <p style="text-align:left">Alistado: ${escapeHtml(sale.pick_number)}</p>
      ${order}
      <table>
        <thead><tr><th>Detalle</th><th class="num">Kilos</th><th class="num">Precio</th><th class="num">Monto</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="rule"></div>
      <div class="total"><span>Subtotal</span><span>${escapeHtml(formatMoney(toCents(sale.subtotal)))}</span></div>
      ${sale.charges_iva === false ? '' : `<div class="total"><span>IVA 1%</span><span>${escapeHtml(formatMoney(toCents(sale.iva)))}</span></div>`}
      <div class="total"><strong>Total</strong><strong>${escapeHtml(formatMoney(toCents(sale.total)))}</strong></div>
      <p style="text-align:left;margin-top:6px">${sale.payment_status === 'pagado'
        ? `Pagado ${escapeHtml(formatDate(sale.paid_on))} · ${escapeHtml(sale.payment_method_label || '')}`
        : 'Pendiente de pago'}</p>
    </article>
    </body></html>`);
  doc.close();
  const images = [...doc.images];
  const ready = images.length
    ? Promise.all(images.map((img) => (img.complete ? Promise.resolve() : new Promise((done) => {
      img.onload = done;
      img.onerror = done;
    }))))
    : Promise.resolve();
  const win = iframe.contentDocument.defaultView;
  const finish = () => {
    win.removeEventListener('afterprint', finish);
    setTimeout(() => iframe.remove(), 400);
  };
  win.addEventListener('afterprint', finish);
  ready.then(() => {
    win.focus();
    win.print();
  });
}

function PaymentFields({ payment, onChange, disabled }) {
  return (
    <div className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3">
      <label className="block text-sm">
        Cobro
        <select
          value={payment.status}
          disabled={disabled}
          onChange={(event) => onChange({ ...payment, status: event.target.value })}
          className={`${INPUT_CLASS} mt-1`}
        >
          <option value="pendiente">Pendiente</option>
          <option value="pagado">Pagado</option>
        </select>
      </label>
      {payment.status === 'pagado' ? (
        <>
          <label className="block text-sm">
            Fecha de pago
            <input
              type="date"
              value={payment.paidOn}
              max={costaRicaToday()}
              disabled={disabled}
              onChange={(event) => onChange({ ...payment, paidOn: event.target.value })}
              className={`${INPUT_CLASS} mt-1`}
            />
          </label>
          <label className="block text-sm">
            Medio
            <select
              value={payment.method}
              disabled={disabled}
              onChange={(event) => onChange({ ...payment, method: event.target.value })}
              className={`${INPUT_CLASS} mt-1`}
            >
              <option value="">Seleccione</option>
              {PAYMENT_METHODS.map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
          </label>
        </>
      ) : null}
    </div>
  );
}

function SidePanel({ title, subtitle, onClose, children, footer }) {
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30">
      <div className="flex h-full w-full max-w-3xl flex-col bg-white text-slate-800 shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
            {subtitle ? <p className="text-sm text-slate-500">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="text-sm text-slate-500">Cerrar</button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="border-t border-slate-200 px-5 py-4">{footer}</footer> : null}
      </div>
    </div>
  );
}

export default function FruitSalesPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [panelError, setPanelError] = useState('');
  const [open, setOpen] = useState(false);
  const [sale, setSale] = useState(null);
  const [pickQuery, setPickQuery] = useState('');
  const [picks, setPicks] = useState([]);
  const [draft, setDraft] = useState(null);
  const [payment, setPayment] = useState(emptyPayment);
  const [returnKilos, setReturnKilos] = useState({});
  const [returnNote, setReturnNote] = useState('');

  async function load(nextPage = page, nextSearch = search) {
    setLoading(true);
    setError('');
    try {
      const data = await listFruitSales({
        limit: 50,
        offset: nextPage * 50,
        search: nextSearch.trim(),
      });
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setTotal(Number(data?.total || 0));
    } catch (err) {
      setError(err?.message || 'No se pudieron cargar las ventas.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      load(page, search);
    }, 250);
    return () => clearTimeout(timer);
  }, [page, search]);

  useEffect(() => {
    if (!open || sale) return undefined;
    const timer = setTimeout(() => {
      listReadySalePicks(pickQuery.trim())
        .then((data) => setPicks(Array.isArray(data) ? data : []))
        .catch((err) => setPanelError(err?.message || 'No se pudieron cargar los alistados.'));
    }, 250);
    return () => clearTimeout(timer);
  }, [open, sale, pickQuery]);

  const quote = useMemo(
    () => (draft ? quoteLines(draft.lines, draft.requires_electronic_invoice !== false) : null),
    [draft]
  );

  function startSale() {
    setSale(null);
    setDraft(null);
    setPickQuery('');
    setPicks([]);
    setPanelError('');
    setPayment(emptyPayment());
    setOpen(true);
  }

  async function choosePick(pick) {
    setSaving(true);
    setPanelError('');
    try {
      const detail = await getReadySalePick(pick.id);
      setDraft({
        ...detail,
        lines: (detail.lines || []).map((line) => ({ ...line, price: '' })),
      });
    } catch (err) {
      setPanelError(err?.message || 'No se pudo abrir el alistado.');
    } finally {
      setSaving(false);
    }
  }

  function setPrice(index, price) {
    setDraft((current) => ({
      ...current,
      lines: current.lines.map((line, lineIndex) => (lineIndex === index ? { ...line, price } : line)),
    }));
  }

  async function handleCreate() {
    if (!draft || !quote) {
      setPanelError('Indique el precio por kilogramo de cada línea.');
      return;
    }
    setSaving(true);
    setPanelError('');
    try {
      const created = await createFruitSale({
        pickListId: draft.id,
        lines: draft.lines.map((line) => ({
          packId: line.pack_id,
          pickLineId: line.pick_line_id,
          pricePerKg: line.price,
        })),
        paymentStatus: payment.status,
        paidOn: payment.status === 'pagado' ? payment.paidOn : '',
        paymentMethod: payment.status === 'pagado' ? payment.method : '',
      });
      setSale(created);
      setDraft(null);
      printTicket(created);
      await load(0, search);
      setPage(0);
    } catch (err) {
      setPanelError(err?.message || 'No se pudo emitir el tiquete.');
    } finally {
      setSaving(false);
    }
  }

  async function openSale(row) {
    setSaving(true);
    setError('');
    try {
      const detail = await getFruitSale(row.id);
      setDraft(null);
      setSale(detail);
      setPayment(paymentFromSale(detail));
      setReturnKilos({});
      setReturnNote('');
      setPanelError('');
      setOpen(true);
    } catch (err) {
      setError(err?.message || 'No se pudo abrir el tiquete.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePayment() {
    if (!sale || sale.voided) return;
    setSaving(true);
    setPanelError('');
    try {
      const updated = await updateFruitSalePayment(sale.id, {
        paymentStatus: payment.status,
        paidOn: payment.status === 'pagado' ? payment.paidOn : '',
        paymentMethod: payment.status === 'pagado' ? payment.method : '',
      });
      setSale(updated);
      setPayment(paymentFromSale(updated));
      await load();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo guardar el cobro.');
    } finally {
      setSaving(false);
    }
  }

  async function handleVoid() {
    if (!sale || sale.voided) return;
    const notice = canAccessElectronicInvoicing(user)
      ? `Se anula el tiquete ${sale.sale_number}. El alistado vuelve a quedar sin venta. Si Hacienda ya aceptó un comprobante de esta venta, esta anulación no envía la nota de crédito: hay que emitirla en el comprobante de Hacienda.`
      : `Se anula el tiquete ${sale.sale_number}. El alistado vuelve a quedar sin venta.`;
    if (!window.confirm(notice)) return;
    setSaving(true);
    setPanelError('');
    try {
      const updated = await voidFruitSale(sale.id);
      setSale(updated);
      await load();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo anular el tiquete.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReturnAll() {
    if (!sale || sale.voided || readOnly) return;
    if (!window.confirm(`Se anula la venta ${sale.sale_number} y toda la fruta vuelve al inventario, fuera de cámara. El alistado no se vuelve a vender.`)) return;
    setSaving(true);
    setPanelError('');
    try {
      const updated = await returnEntireFruitSale(sale.id);
      setSale(updated);
      setPayment(paymentFromSale(updated));
      setReturnKilos({});
      setReturnNote('');
      await load();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo anular la venta con la devolución total.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReturn() {
    if (!sale || sale.voided || readOnly) return;
    const lines = (sale.lines || []).map((line) => ({
      saleLineId: line.id,
      kilos: returnKilos[line.id] || '',
    })).filter((line) => String(line.kilos).trim());
    if (!lines.length) {
      setPanelError('Indique los kilos que devuelve el cliente.');
      return;
    }
    if (!window.confirm('La venta se recalcula con los kilos que quedan. Si estaba pagada, el cobro vuelve a pendiente. La fruta vuelve al inventario, fuera de cámara.')) return;
    setSaving(true);
    setPanelError('');
    try {
      const updated = await returnFruitSale(sale.id, { lines, note: returnNote });
      setSale(updated);
      setPayment(paymentFromSale(updated));
      setReturnKilos({});
      setReturnNote('');
      await load();
    } catch (err) {
      setPanelError(err?.message || 'No se pudo registrar la devolución.');
    } finally {
      setSaving(false);
    }
  }

  async function exportExcel() {
    const listed = await fetchAllPaginatedRows((pageInfo) => listFruitSales({
      ...pageInfo,
      search: search.trim(),
    }));
    if (!listed.length) throw new Error('No hay ventas con los filtros actuales.');
    return exportTableToExcel({
      filename: 'ventas',
      sheets: [{
        name: 'Ventas',
        columns: [
          { header: 'Tiquete', value: (row) => row.sale_number || '' },
          { header: 'Fecha', value: (row) => row.issued_at || '' },
          { header: 'Cliente', value: (row) => row.customer_name || '' },
          { header: 'Alistado', value: (row) => row.pick_number || '' },
          { header: 'Total', value: (row) => row.total ?? '' },
          { header: 'Pago', value: (row) => row.payment_method_label || '' },
          { header: 'Fecha de pago', value: (row) => row.paid_on || '' },
          { header: 'Estado', value: (row) => paymentLabel(row) },
        ],
        rows: listed,
      }],
    });
  }

  return (
    <section className="space-y-4 text-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-lime-800">Ventas</h2>
          <p className="text-sm text-slate-600">El tiquete toma un alistado listo y pone el precio por kilogramo. Si el cliente requiere factura electrónica, suma el IVA del 1 %.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {readOnly ? null : <ExportExcelButton onExport={exportExcel} disabled={loading} />}
          {readOnly ? null : (
            <button type="button" onClick={startSale} className={PRIMARY_BUTTON_CLASS}>Nuevo tiquete</button>
          )}
        </div>
      </div>
      <input
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(0);
        }}
        placeholder="Tiquete, cliente o alistado"
        className={`${INPUT_CLASS} max-w-md`}
      />
      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Tiquete</th>
              <th className="px-2 py-2 font-medium">Fecha</th>
              <th className="px-2 py-2 font-medium">Cliente</th>
              <th className="px-2 py-2 font-medium">Alistado</th>
              <th className="px-2 py-2 text-right font-medium">Total</th>
              <th className="px-2 py-2 font-medium">Estado</th>
              <th className="px-2 py-2 font-medium">Acción</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="px-3 py-4 text-slate-500">Cargando ventas...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-4 text-slate-500">Todavía no hay tiquetes.</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="px-3 py-2 font-medium">{row.sale_number}</td>
                <td className="px-2 py-2">{formatDate(row.issued_at)}</td>
                <td className="px-2 py-2">{row.customer_name}</td>
                <td className="px-2 py-2">{row.pick_number}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatMoney(toCents(row.total))}</td>
                <td className="px-2 py-2">{paymentLabel(row)}</td>
                <td className="px-2 py-2">
                  <button type="button" onClick={() => openSale(row)} className={OUTLINE_BUTTON_CLASS}>Ver</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListPager page={page} pageSize={50} total={total} onPage={setPage} />

      {open ? (
        <SidePanel
          title={sale ? sale.sale_number : 'Nuevo tiquete'}
          subtitle={sale ? sale.customer_name : 'Elija el alistado y el precio de cada línea.'}
          onClose={() => setOpen(false)}
          footer={(
            <div className="flex flex-wrap gap-2">
              {panelError ? <p className="w-full text-sm text-rose-800">{panelError}</p> : null}
              {sale ? (
                <>
                  {readOnly ? null : (
                    <button type="button" onClick={() => printTicket(sale)} className={PRIMARY_BUTTON_CLASS}>Imprimir tiquete</button>
                  )}
                  {!readOnly && !sale.voided ? (
                    <>
                      <button type="button" onClick={handlePayment} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Guardar cobro</button>
                      <button type="button" onClick={handleVoid} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Anular</button>
                    </>
                  ) : null}
                </>
              ) : draft ? (
                <button type="button" onClick={handleCreate} disabled={saving || readOnly} className={PRIMARY_BUTTON_CLASS}>
                  {saving ? 'Emitiendo...' : 'Emitir tiquete'}
                </button>
              ) : null}
            </div>
          )}
        >
          {sale ? (
            <div className="space-y-3 text-sm">
              <p>{sale.customer_name} · {sale.customer_identification}</p>
              <p>Alistado {sale.pick_number}{sale.purchase_order_number ? ` · Orden ${sale.purchase_order_number}` : ''}</p>
              <p>{sale.voided ? 'Anulado' : `Emitido ${formatDate(sale.issued_at)}`} · {paymentLabel(sale)}</p>
              {sale.voided ? null : (
                <PaymentFields payment={payment} onChange={setPayment} disabled={readOnly} />
              )}
              <table className="min-w-full">
                <thead className="text-left text-slate-500">
                  <tr>
                    <th className="py-1 font-medium">Detalle</th>
                    <th className="py-1 text-right font-medium">Kilos</th>
                    <th className="py-1 text-right font-medium">Precio</th>
                    <th className="py-1 text-right font-medium">Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {(sale.lines || []).map((line) => (
                    <tr key={line.id} className="border-t border-slate-100">
                      <td className="py-2">{line.description}</td>
                      <td className="py-2 text-right tabular-nums">
                        {formatCents(chargedCents(line))}
                        {(toCents(line.returned_kg) || 0) > 0 ? (
                          <span className="block text-xs text-slate-500">De {formatKg(line.kilos)}, devueltos {formatKg(line.returned_kg)}</span>
                        ) : null}
                      </td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(toCents(line.price_per_kg))}</td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(toCents(line.amount))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="space-y-1 border-t border-slate-200 pt-3 text-right">
                <p>Subtotal {formatMoney(toCents(sale.subtotal))}</p>
                {sale.charges_iva === false ? (
                  <p>Sin IVA. Este cliente solo recibe el tiquete.</p>
                ) : (
                  <p>IVA 1 % {formatMoney(toCents(sale.iva))}</p>
                )}
                <p className="text-base font-semibold">Total {formatMoney(toCents(sale.total))}</p>
              </div>
              {(sale.returns || []).length > 0 ? (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="font-medium text-slate-800">Devoluciones</p>
                  {(sale.returns || []).map((row) => (
                    <p key={`${row.return_id}-${row.description}`}>
                      {formatDate(row.returned_at)} · {row.description}: {formatKg(row.kilos)} kg
                      {row.note ? ` · ${row.note}` : ''}
                    </p>
                  ))}
                </div>
              ) : null}
              {!readOnly && !sale.voided ? (
                <div className="space-y-3 rounded-lg border border-slate-200 p-3">
                  <div className="space-y-2">
                    <p className="font-medium text-slate-800">Devolución total</p>
                    <p className="text-slate-600">Anula la venta y devuelve toda la fruta al inventario, fuera de cámara. El alistado no queda libre para venderlo otra vez.</p>
                    <button type="button" onClick={handleReturnAll} disabled={saving} className={PRIMARY_BUTTON_CLASS}>
                      Devolución total
                    </button>
                  </div>
                  {(sale.lines || []).some((line) => (toCents(line.kilos) || 0) > (toCents(line.returned_kg) || 0)) ? (
                    <div className="space-y-2 border-t border-slate-200 pt-3">
                      <p className="font-medium text-slate-800">Devolución parcial</p>
                      <p className="text-slate-600">El total se recalcula con los kilos que quedan. Si la venta estaba pagada, el cobro vuelve a pendiente.</p>
                      {(sale.lines || []).map((line) => {
                        const pending = (toCents(line.kilos) || 0) - (toCents(line.returned_kg) || 0);
                        if (pending <= 0) return null;
                        return (
                          <label key={line.id} className="block">
                            {line.description}
                            <span className="mt-0.5 block text-xs text-slate-500">Puede devolver hasta {formatCents(pending)} kg</span>
                            <input
                              value={returnKilos[line.id] || ''}
                              onChange={(event) => setReturnKilos((current) => ({ ...current, [line.id]: event.target.value }))}
                              inputMode="decimal"
                              className={`${INPUT_CLASS} mt-1 max-w-40`}
                            />
                          </label>
                        );
                      })}
                      <label className="block">
                        Nota
                        <input
                          value={returnNote}
                          onChange={(event) => setReturnNote(event.target.value)}
                          maxLength={200}
                          className={`${INPUT_CLASS} mt-1`}
                        />
                      </label>
                      <button type="button" onClick={handleReturn} disabled={saving} className={OUTLINE_BUTTON_CLASS}>
                        Registrar devolución
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {sale.charges_iva === false ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700">
                  Este cliente no requiere factura electrónica. La venta queda solo en el tiquete.
                </p>
              ) : canAccessElectronicInvoicing(user) ? (
                <FeSalePanel saleId={sale.id} readOnly={readOnly} />
              ) : null}
            </div>
          ) : (
            <div className="space-y-4">
              {draft ? (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm">
                      <span className="font-semibold">{draft.pick_number}</span>
                      <span className="text-slate-600"> · {draft.customer_name}</span>
                    </p>
                    <button type="button" onClick={() => setDraft(null)} className={OUTLINE_BUTTON_CLASS}>Cambiar alistado</button>
                  </div>
                  <table className="min-w-full text-sm">
                    <thead className="text-left text-slate-500">
                      <tr>
                        <th className="py-1 font-medium">Detalle</th>
                        <th className="py-1 text-right font-medium">Kilos</th>
                        <th className="py-1 text-right font-medium">Precio por kg</th>
                        <th className="py-1 text-right font-medium">Monto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.lines.map((line, index) => {
                        const kilos = toCents(line.net_kg);
                        const price = toCents(line.price);
                        const amount = kilos != null && price != null && price > 0 ? lineAmount(kilos, price) : null;
                        return (
                          <tr key={line.pack_id || line.pick_line_id} className="border-t border-slate-100">
                            <td className="py-2">{line.description}</td>
                            <td className="py-2 text-right tabular-nums">{formatKg(line.net_kg)}</td>
                            <td className="py-2 text-right">
                              <input
                                value={line.price}
                                onChange={(event) => setPrice(index, event.target.value)}
                                inputMode="decimal"
                                className={`${INPUT_CLASS} ml-auto max-w-36 text-right`}
                              />
                            </td>
                            <td className="py-2 text-right tabular-nums">{formatMoney(amount)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="space-y-1 border-t border-slate-200 pt-3 text-right text-sm">
                    <p>Subtotal {quote ? formatMoney(quote.subtotal) : '—'}</p>
                    {draft.requires_electronic_invoice === false ? (
                      <p>Sin IVA. Este cliente solo recibe el tiquete.</p>
                    ) : (
                      <p>IVA 1 % {quote ? formatMoney(quote.iva) : '—'}</p>
                    )}
                    <p className="text-base font-semibold">Total {quote ? formatMoney(quote.total) : '—'}</p>
                  </div>
                  <PaymentFields payment={payment} onChange={setPayment} disabled={readOnly} />
                </>
              ) : (
                <>
                  <label className="block text-sm">
                    Alistado
                    <input
                      value={pickQuery}
                      onChange={(event) => setPickQuery(event.target.value)}
                      placeholder="Cliente, alistado u orden"
                      className={`${INPUT_CLASS} mt-1`}
                    />
                  </label>
                  {picks.length === 0 ? (
                    <p className="text-sm text-slate-500">No hay alistados listos sin tiquete.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                      {picks.map((pick) => (
                        <li key={pick.id}>
                          <button
                            type="button"
                            onClick={() => choosePick(pick)}
                            disabled={saving}
                            className="w-full px-3 py-2 text-left text-sm hover:bg-lime-50"
                          >
                            {pick.customer_name} · {pick.pick_number}
                            {pick.purchase_order_number ? ` · Orden ${pick.purchase_order_number}` : ''}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}
        </SidePanel>
      ) : null}
    </section>
  );
}
