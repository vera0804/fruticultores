import { useEffect, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import { listAllAssociates } from '../services/associates.js';
import { listCantons, listDistricts, listProvinces } from '../services/geo.js';
import { listProducts } from '../services/products.js';
import EconomicActivitySearch from '../components/EconomicActivitySearch.jsx';
import { emitFec, emitReceptor, getFeCatalogs, getFeSettings, listFePurchases, listSelectionPurchases, previewReceptor } from '../services/fe.js';

const INPUT = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const BUTTON = 'rounded-lg bg-lime-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60';

function money(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return amount.toLocaleString('es-CR', { style: 'currency', currency: 'CRC' });
}

const SUPPLIER = {
  name: '', id_type: '01', identification: '', email: '', phone: '',
  province_id: '', canton_id: '', district_id: '', barrio: '', address: '',
};

export default function FePurchasesPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [catalogs, setCatalogs] = useState(null);
  const [mode, setMode] = useState('list');
  const [error, setError] = useState('');
  const [supplier, setSupplier] = useState(SUPPLIER);
  const [lines, setLines] = useState([{ product_id: '', quantity: '', unit_price: '' }]);
  const [products, setProducts] = useState([]);
  const [associates, setAssociates] = useState([]);
  const [provinces, setProvinces] = useState([]);
  const [cantons, setCantons] = useState([]);
  const [districts, setDistricts] = useState([]);
  const [fec, setFec] = useState({
    sale_condition: '', payment_code: '', credit_term_days: '', sale_condition_other: '', payment_other: '',
    reference_type: '', reference_number: '', reference_date: '', reference_other: '', reason: '',
    activity_code: '',
  });
  const [fecOrigin, setFecOrigin] = useState('manual');
  const [selections, setSelections] = useState([]);
  const [selectionId, setSelectionId] = useState('');
  const [associationEmail, setAssociationEmail] = useState('');
  const [xml, setXml] = useState('');
  const [xmlName, setXmlName] = useState('');
  const [parsed, setParsed] = useState(null);
  const [messageCode, setMessageCode] = useState('');
  const [taxCondition, setTaxCondition] = useState('');
  const [creditable, setCreditable] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const [list, catalog] = await Promise.all([listFePurchases(), getFeCatalogs()]);
    setRows(Array.isArray(list) ? list : []);
    setCatalogs(catalog);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
    listProvinces().then(setProvinces).catch(() => {});
    listProducts({ status: 'active' }).then((data) => setProducts(Array.isArray(data) ? data : [])).catch(() => {});
    listAllAssociates().then(setAssociates).catch(() => {});
    listSelectionPurchases().then((data) => setSelections(Array.isArray(data) ? data : [])).catch(() => {});
    getFeSettings().then((settings) => setAssociationEmail(String(settings?.issuer_email || '').trim())).catch(() => {});
  }, []);

  useEffect(() => {
    if (!supplier.province_id) return;
    listCantons(supplier.province_id).then(setCantons).catch(() => {});
  }, [supplier.province_id]);

  useEffect(() => {
    if (!supplier.canton_id) return;
    listDistricts(supplier.canton_id).then(setDistricts).catch(() => {});
  }, [supplier.canton_id]);

  function useAssociate(id) {
    const row = associates.find((item) => item.id === id);
    if (!row) return;
    const legal = row.person_type === 'juridico';
    setSupplier((current) => ({
      ...current,
      name: legal ? row.legal_name : row.full_name,
      id_type: legal ? '02' : '01',
      identification: legal ? row.legal_id : row.national_id,
      email: String(row.email || '').trim() || associationEmail,
      phone: row.phone || '',
    }));
    setFec((current) => ({
      ...current,
      activity_code: row.economic_activity_code || '',
      activity_name: row.economic_activity_name || '',
    }));
  }

  function chooseOrigin(origin) {
    setFecOrigin(origin);
    setSelectionId('');
    setLines([{ product_id: '', quantity: '', unit_price: '' }]);
    if (origin === 'manual') {
      setFec((current) => ({
        ...current,
        reference_type: '',
        reference_number: '',
        reference_date: '',
        reference_other: '',
        reason: '',
      }));
    }
  }

  function applySelection(id) {
    setSelectionId(id);
    const row = selections.find((item) => item.id === id);
    if (!row) {
      setLines([{ product_id: '', quantity: '', unit_price: '' }]);
      return;
    }
    const legal = row.supplier?.person_type === 'juridico';
    setSupplier({
      name: row.supplier?.name || '',
      id_type: legal ? '02' : '01',
      identification: row.supplier?.identification || '',
      email: String(row.supplier?.email || '').trim() || associationEmail,
      phone: row.supplier?.phone || '',
      province_id: row.supplier?.province_id ? String(row.supplier.province_id) : '',
      canton_id: row.supplier?.canton_id ? String(row.supplier.canton_id) : '',
      district_id: row.supplier?.district_id ? String(row.supplier.district_id) : '',
      address: row.supplier?.address || '',
      barrio: '',
    });
    setLines((row.lines || []).map((line) => ({
      product_id: line.product_id || '',
      quantity: line.kilos,
      unit_price: line.price_per_kg,
      caliber_name: line.caliber_name,
      purchase_ready: line.purchase_ready === true,
      commercial_code: line.product_code || '',
    })));
    setFec((current) => ({
      ...current,
      activity_code: row.supplier?.economic_activity_code || '',
      activity_name: row.supplier?.economic_activity_name || '',
      reference_type: '99',
      reference_number: row.receipt_number,
      reference_date: String(row.received_on || '').slice(0, 10),
      reference_other: 'Recibo de selección',
      reason: `Compra de la fruta de la recepción ${row.lot_number}.`,
    }));
  }

  async function submitFec() {
    setBusy(true);
    setError('');
    try {
      await emitFec({
        client_request_id: crypto.randomUUID(),
        receipt_id: fecOrigin === 'selection' ? selectionId : undefined,
        supplier,
        lines: lines.filter((line) => line.product_id),
        ...fec,
      });
      setMode('list');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function readXmlFile(file) {
    if (!file) return;
    const name = file.name || 'comprobante.xml';
    if (!name.toLowerCase().endsWith('.xml')) {
      setError('Elija el archivo .xml que envió el asociado.');
      setXml('');
      setXmlName('');
      setParsed(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const text = String(reader.result || '').replace(/^\uFEFF/, '').trim();
      setXml(text);
      setXmlName(name);
      setParsed(null);
      if (!text) {
        setError('El archivo XML está vacío.');
        return;
      }
      setBusy(true);
      setError('');
      try {
        setParsed(await previewReceptor(text));
      } catch (err) {
        setError(err.message);
      } finally {
        setBusy(false);
      }
    };
    reader.onerror = () => setError('No se pudo leer el archivo XML.');
    reader.readAsText(file);
  }

  async function submitMessage() {
    setBusy(true);
    setError('');
    try {
      await emitReceptor({
        client_request_id: crypto.randomUUID(),
        xml,
        message_code: Number(messageCode),
        tax_condition: taxCondition,
        creditable_tax: creditable,
        detail,
      });
      setMode('list');
      setParsed(null);
      setXml('');
      setXmlName('');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const purchaseProducts = products.filter((row) => row.tax_scope === 'purchases' || row.tax_scope === 'both');
  const selected = selections.find((row) => row.id === selectionId);

  return (
    <section className="space-y-4 text-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-lime-800">Compras</h2>
          <p className="text-sm text-slate-600">
            Si el asociado no puede emitir, la Asociación firma la factura de compra. Si ya emitió, se envía el mensaje receptor.
          </p>
        </div>
        {readOnly ? null : (
          <div className="flex gap-2">
            <button type="button" className={BUTTON} onClick={() => setMode('fec')}>Factura de compra</button>
            <button type="button" className={BUTTON} onClick={() => setMode('receptor')}>Mensaje receptor</button>
          </div>
        )}
      </div>
      {error ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
      {mode === 'fec' && catalogs ? (
        <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={fecOrigin === 'manual' ? BUTTON : 'rounded-lg border border-slate-300 px-3 py-2 text-sm'} onClick={() => chooseOrigin('manual')}>Manual</button>
            <button type="button" className={fecOrigin === 'selection' ? BUTTON : 'rounded-lg border border-slate-300 px-3 py-2 text-sm'} onClick={() => chooseOrigin('selection')}>Desde selección</button>
          </div>
          {fecOrigin === 'selection' ? (
            <label className="text-sm">Recepción con selección
              <select className={INPUT} value={selectionId} onChange={(event) => applySelection(event.target.value)}>
                <option value="">Seleccione el recibo</option>
                {selections.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.lot_number} · {[row.associate_number, row.associate_name].filter(Boolean).join(' ')} · {row.received_on} · recibo {row.receipt_number}
                  </option>
                ))}
              </select>
              {selections.length === 0 ? <p className="mt-1 text-xs text-slate-500">Todavía no hay un recibo de selección emitido.</p> : null}
            </label>
          ) : (
            <label className="text-sm">Asociado
              <select className={INPUT} onChange={(event) => useAssociate(event.target.value)}>
                <option value="">Seleccione o escriba el proveedor</option>
                {associates.map((row) => <option key={row.id} value={row.id}>{[row.associate_number, row.full_name || row.legal_name].filter(Boolean).join(' · ')}</option>)}
              </select>
            </label>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm">Nombre<input className={INPUT} value={supplier.name} onChange={(event) => setSupplier({ ...supplier, name: event.target.value })} /></label>
            <label className="text-sm">Identificación<input className={INPUT} value={supplier.identification} onChange={(event) => setSupplier({ ...supplier, identification: event.target.value })} /></label>
            <label className="text-sm">Correo
              <input className={INPUT} value={supplier.email} onChange={(event) => setSupplier({ ...supplier, email: event.target.value })} />
              <span className="mt-1 block text-xs text-slate-500">Si el asociado no tiene correo, se usa el de la Asociación.</span>
            </label>
            <label className="text-sm">Teléfono<input className={INPUT} value={supplier.phone} onChange={(event) => setSupplier({ ...supplier, phone: event.target.value })} /></label>
            <label className="text-sm">Barrio<input className={INPUT} value={supplier.barrio} onChange={(event) => setSupplier({ ...supplier, barrio: event.target.value })} /></label>
            <div className="text-sm md:col-span-2">Actividad económica del asociado
              <EconomicActivitySearch
                code={fec.activity_code}
                name={fec.activity_name || ''}
                disabled={busy}
                inputClassName={INPUT}
                onSelect={({ code, name }) => setFec({ ...fec, activity_code: code, activity_name: name })}
              />
            </div>
            <label className="text-sm md:col-span-2">Otras señas<input className={INPUT} value={supplier.address} onChange={(event) => setSupplier({ ...supplier, address: event.target.value })} /></label>
            <label className="text-sm">Provincia
              <select className={INPUT} value={supplier.province_id} onChange={(event) => setSupplier({ ...supplier, province_id: event.target.value, canton_id: '', district_id: '' })}>
                <option value="">Seleccione</option>
                {provinces.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </label>
            <label className="text-sm">Cantón
              <select className={INPUT} value={supplier.canton_id} onChange={(event) => setSupplier({ ...supplier, canton_id: event.target.value, district_id: '' })}>
                <option value="">Seleccione</option>
                {cantons.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </label>
            <label className="text-sm">Distrito
              <select className={INPUT} value={supplier.district_id} onChange={(event) => setSupplier({ ...supplier, district_id: event.target.value })}>
                <option value="">Seleccione</option>
                {districts.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </label>
          </div>
          {fecOrigin === 'selection' ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="text-left text-slate-600">
                  <tr>
                    <th className="py-1 pr-3">Calibre</th>
                    <th className="py-1 pr-3">Código</th>
                    <th className="py-1 pr-3 text-right">Kilos</th>
                    <th className="py-1 text-right">Precio por kilo</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.filter((line) => line.caliber_name).map((line) => (
                    <tr key={`${line.product_id}-${line.caliber_name}`} className="border-t border-slate-100">
                      <td className="py-1 pr-3">
                        {line.caliber_name}
                        {line.purchase_ready ? null : <div className="text-xs text-rose-800">Este calibre no tiene CABYS de compra. Asígnelo en Productos.</div>}
                      </td>
                      <td className="py-1 pr-3">
                        <input className={INPUT} value={line.commercial_code || ''} onChange={(event) => setLines(lines.map((item) => item.caliber_name === line.caliber_name ? { ...item, commercial_code: event.target.value } : item))} />
                      </td>
                      <td className="py-1 pr-3 text-right tabular-nums">{line.quantity}</td>
                      <td className="py-1 text-right tabular-nums">{line.unit_price}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {selectionId && !lines.some((line) => line.caliber_name) ? <p className="text-sm text-slate-500">Ese recibo no tiene líneas de selección.</p> : null}
              {selectionId ? (
                <p className="mt-3 text-sm text-slate-700">
                  La factura electrónica se emite por el subtotal {money(selected?.subtotal)}, el IVA {money(selected?.iva)} y el total {money(selected?.total)}.
                  La rebaja por afiliación no se incluye: es un dato interno de la Asociación.
                </p>
              ) : null}
            </div>
          ) : (
            <>
              {lines.map((line, index) => (
                <div key={index} className="grid gap-2 md:grid-cols-4">
                  <select className={INPUT} value={line.product_id} onChange={(event) => {
                    const product = purchaseProducts.find((row) => row.id === event.target.value);
                    setLines(lines.map((item, itemIndex) => itemIndex === index ? {
                      ...item,
                      product_id: event.target.value,
                      commercial_code: item.commercial_code || product?.code || '',
                    } : item));
                  }}>
                    <option value="">Producto con CABYS</option>
                    {purchaseProducts.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.cabys_code || 'sin CABYS'}</option>)}
                  </select>
                  <input className={INPUT} placeholder="Código comercial" value={line.commercial_code || ''} onChange={(event) => setLines(lines.map((item, itemIndex) => itemIndex === index ? { ...item, commercial_code: event.target.value } : item))} />
                  <input className={INPUT} placeholder="Kilos" value={line.quantity} onChange={(event) => setLines(lines.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item))} />
                  <input className={INPUT} placeholder="Precio por kilo" value={line.unit_price} onChange={(event) => setLines(lines.map((item, itemIndex) => itemIndex === index ? { ...item, unit_price: event.target.value } : item))} />
                </div>
              ))}
              <button type="button" className="text-sm text-lime-800" onClick={() => setLines([...lines, { product_id: '', quantity: '', unit_price: '' }])}>Otra línea</button>
            </>
          )}
          <label className="text-sm">Condición
            <select className={INPUT} value={fec.sale_condition} onChange={(event) => setFec({ ...fec, sale_condition: event.target.value })}>
              <option value="">Seleccione</option>
              {catalogs.sale_conditions.map((item) => <option key={item.code} value={item.code}>{item.code} {item.label}</option>)}
            </select>
          </label>
          {['02', '08', '10'].includes(fec.sale_condition) ? (
            <label className="text-sm">Plazo en días<input className={INPUT} value={fec.credit_term_days} onChange={(event) => setFec({ ...fec, credit_term_days: event.target.value })} /></label>
          ) : null}
          {fec.sale_condition === '99' ? (
            <label className="text-sm">Descripción de la condición<input className={INPUT} value={fec.sale_condition_other} onChange={(event) => setFec({ ...fec, sale_condition_other: event.target.value })} /></label>
          ) : null}
          <label className="text-sm">Medio de pago
            <select className={INPUT} value={fec.payment_code} onChange={(event) => setFec({ ...fec, payment_code: event.target.value })}>
              <option value="">Seleccione</option>
              {catalogs.payment_methods.map((item) => <option key={item.code} value={item.code}>{item.code} {item.label}</option>)}
            </select>
          </label>
          {fec.payment_code === '99' ? (
            <label className="text-sm">Descripción del medio<input className={INPUT} value={fec.payment_other} onChange={(event) => setFec({ ...fec, payment_other: event.target.value })} /></label>
          ) : null}
          <label className="text-sm">Documento de respaldo
            <select className={INPUT} value={fec.reference_type} onChange={(event) => setFec({ ...fec, reference_type: event.target.value })}>
              <option value="">Seleccione</option>
              {catalogs.reference_document_types.map((item) => <option key={item.code} value={item.code}>{item.code} {item.label}</option>)}
            </select>
          </label>
          <label className="text-sm">Número<input className={INPUT} value={fec.reference_number} onChange={(event) => setFec({ ...fec, reference_number: event.target.value })} /></label>
          <label className="text-sm">Fecha<input type="date" className={INPUT} value={fec.reference_date} onChange={(event) => setFec({ ...fec, reference_date: event.target.value })} /></label>
          {fec.reference_type === '99' ? (
            <label className="text-sm">Descripción del documento<input className={INPUT} value={fec.reference_other} onChange={(event) => setFec({ ...fec, reference_other: event.target.value })} /></label>
          ) : null}
          <label className="text-sm">Razón<input className={INPUT} value={fec.reason} onChange={(event) => setFec({ ...fec, reason: event.target.value })} /></label>
          <p className="text-xs text-slate-500">La referencia usa el código 04, referencia a otro documento. En el XML el asociado es el emisor y la Asociación firma.</p>
          <div className="flex gap-2">
            <button type="button" className={BUTTON} disabled={busy || (fecOrigin === 'selection' && (!selectionId || lines.some((line) => !line.purchase_ready || !String(line.commercial_code || '').trim())))} onClick={submitFec}>Emitir factura de compra</button>
            <button type="button" className="text-sm" onClick={() => setMode('list')}>Volver</button>
          </div>
        </div>
      ) : null}
      {mode === 'receptor' && catalogs ? (
        <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <label className="text-sm">XML del asociado
            <input
              type="file"
              accept=".xml,text/xml,application/xml"
              className={INPUT}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                readXmlFile(file);
              }}
            />
          </label>
          <p className="text-xs text-slate-500">Elija el archivo .xml que el asociado envió. El sistema lo lee en esta máquina y muestra la clave y el total antes de responder a Hacienda.</p>
          {xmlName ? <p className="text-sm text-slate-600">Archivo: {xmlName}</p> : null}
          {parsed ? (
            <div className="text-sm">
              <p>{parsed.supplierName} · clave {parsed.clave}</p>
              <p>Total {parsed.invoiceTotal} · IVA {parsed.totalTax}</p>
              {parsed.businessDays != null ? <p>{parsed.businessDays} días hábiles desde la emisión. {parsed.deadline_note}</p> : null}
            </div>
          ) : null}
          <label className="text-sm">Respuesta
            <select className={INPUT} value={messageCode} onChange={(event) => setMessageCode(event.target.value)}>
              <option value="">Seleccione</option>
              <option value="1">05 Aceptación total</option>
              <option value="2">06 Aceptación parcial</option>
              <option value="3">07 Rechazo</option>
            </select>
          </label>
          {messageCode !== '3' ? (
            <label className="text-sm">Condición del IVA
              <select className={INPUT} value={taxCondition} onChange={(event) => setTaxCondition(event.target.value)}>
                <option value="">Seleccione</option>
                {catalogs.tax_conditions.map((item) => <option key={item.code} value={item.code}>{item.code} {item.label}</option>)}
              </select>
            </label>
          ) : null}
          {taxCondition === '02' ? (
            <label className="text-sm">IVA a acreditar
              <input className={INPUT} value={creditable} onChange={(event) => setCreditable(event.target.value)} />
            </label>
          ) : null}
          <label className="text-sm">Detalle
            <input className={INPUT} value={detail} onChange={(event) => setDetail(event.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className={BUTTON} disabled={busy || !parsed} onClick={submitMessage}>Enviar mensaje</button>
            <button type="button" className="text-sm" onClick={() => setMode('list')}>Volver</button>
          </div>
        </div>
      ) : null}
      {mode === 'list' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2">Documento</th>
                <th className="px-2 py-2">Proveedor</th>
                <th className="px-2 py-2">Estado</th>
                <th className="px-2 py-2">Clave</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={4} className="px-3 py-4 text-slate-500">Todavía no hay comprobantes de compra.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2">{row.document_label}</td>
                  <td className="px-2 py-2">{row.supplier_name}</td>
                  <td className="px-2 py-2">{row.status_label}</td>
                  <td className="px-2 py-2 break-all text-xs">{row.clave}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
