import { useEffect, useRef, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import ListPager from '../components/ListPager.jsx';
import { listCantons, listDistricts, listProvinces } from '../services/geo.js';
import { fetchUsdBccr, todayCostaRicaIso } from '../services/exchangeRateApi.js';
import {
  createCustomer,
  getCustomer,
  listAllCustomers,
  listAssociateCalibers,
  listCustomers,
  lookupCustomerHacienda,
  updateCustomer,
} from '../services/customers.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { activeLabel, exportTableToExcel } from '../utils/tableExport.js';
import EconomicActivitySearch from '../components/EconomicActivitySearch.jsx';
import { searchCabys } from '../services/products.js';

const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';
const DEFAULT_CABYS = '0131100020400';
const HACIENDA_URL = 'https://atv.hacienda.go.cr/ATV/ComprobanteElectronico/consultaPublica.aspx';
const MAG_URL = 'https://www.mag.go.cr';

const EMPTY_BILLING = {
  name: '',
  id_type: 'fisica',
  identification: '',
  email: '',
  phone: '',
  province_id: '',
  canton_id: '',
  district_id: '',
  postal_code: '',
  exact_address: '',
};

const EMPTY_FORM = {
  code: '',
  name: '',
  id_type: 'fisica',
  identification: '',
  contact_same_as_customer: true,
  contact_name: '',
  phone: '',
  mobile: '',
  whatsapp_same_as_mobile: true,
  whatsapp: '',
  email: '',
  other_email: '',
  province_id: '',
  canton_id: '',
  district_id: '',
  postal_code: '',
  exact_address: '',
  economic_activity_code: '',
  economic_activity_name: '',
  credit_days: '0',
  max_credit_crc: '',
  max_credit_usd: '',
  credit_exchange_rate_applied: '',
  credit_source: 'crc',
  credit_touched: false,
  block_if_overdue: false,
  observations: '',
  box_net_kg: '',
  is_mag_producer: false,
  mag_producer_status: '',
  mag_producer_name: '',
  mag_producer_checked_at: '',
  use_customer_billing_data: true,
  requires_electronic_invoice: true,
  calibers: [],
  billing: { ...EMPTY_BILLING },
};

function formFromCustomer(customer) {
  return {
    ...EMPTY_FORM,
    ...customer,
    province_id: customer.province_id || '',
    canton_id: customer.canton_id || '',
    district_id: customer.district_id || '',
    credit_days: String(customer.credit_days ?? 0),
    max_credit_crc: customer.max_credit_crc && Number(customer.max_credit_crc) !== 0 ? String(customer.max_credit_crc) : '',
    max_credit_usd: customer.max_credit_usd && Number(customer.max_credit_usd) !== 0 ? String(customer.max_credit_usd) : '',
    credit_exchange_rate_applied: customer.credit_exchange_rate_applied || '',
    box_net_kg: customer.box_net_kg ? String(Number(customer.box_net_kg)) : '',
    calibers: Array.isArray(customer.calibers)
      ? customer.calibers.map((row) => ({
        id: row.id || '',
        name: row.name || '',
        description: row.description || '',
        cabys_code: row.cabys_code || '',
      }))
      : [],
    billing: customer.billing ? {
      ...EMPTY_BILLING,
      ...customer.billing,
      province_id: customer.billing.province_id || '',
      canton_id: customer.billing.canton_id || '',
      district_id: customer.billing.district_id || '',
    } : { ...EMPTY_BILLING },
  };
}

function placeName(province, canton, district) {
  return [province, canton, district].filter(Boolean).join(', ');
}

function SidePanel({ title, subtitle, onClose, children, footer }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <button type="button" className="h-full flex-1 cursor-default" aria-label="Cerrar panel" onClick={onClose} />
      <aside className="flex h-full w-full max-w-3xl flex-col border-l border-slate-200 bg-white">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-800">{title}</h3>
            {subtitle ? <p className="mt-1 text-sm text-slate-600">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm">Cerrar</button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="border-t border-slate-200 px-5 py-4">{footer}</footer> : null}
      </aside>
    </div>
  );
}

function CabysCodeField({ value, onChange, disabled }) {
  const [text, setText] = useState(value || '');
  const [hits, setHits] = useState([]);
  const [open, setOpen] = useState(false);
  const [empty, setEmpty] = useState(false);
  const request = useRef(0);
  const committed = useRef(value || '');

  useEffect(() => {
    committed.current = value || '';
    setText(value || '');
  }, [value]);

  useEffect(() => {
    if (!open) return undefined;
    const query = text.trim();
    if (query.length < 2 || query === value) {
      setHits([]);
      setEmpty(false);
      return undefined;
    }
    const timer = setTimeout(async () => {
      const id = request.current + 1;
      request.current = id;
      try {
        const rows = await searchCabys(query);
        if (id !== request.current) return;
        const list = Array.isArray(rows) ? rows : [];
        setHits(list);
        setEmpty(list.length === 0);
      } catch {
        if (id !== request.current) return;
        setHits([]);
        setEmpty(true);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [text, open, value]);

  function choose(hit) {
    const code = hit?.code || '';
    committed.current = code;
    setHits([]);
    setEmpty(false);
    setOpen(false);
    setText(code);
    onChange(code);
  }

  return (
    <div className="relative">
      <span className="mb-1 block text-sm text-slate-600">CABYS</span>
      <input
        value={text}
        disabled={disabled}
        placeholder="Busque por código o nombre"
        className={INPUT_CLASS}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          const typed = text.trim();
          window.setTimeout(async () => {
            setOpen(false);
            setHits([]);
            setEmpty(false);
            if (/^\d{13}$/.test(typed) && typed !== committed.current) {
              try {
                const rows = await searchCabys(typed);
                const exact = (Array.isArray(rows) ? rows : []).find((row) => row.code === typed);
                if (exact) {
                  choose(exact);
                  return;
                }
              } catch {
                /* se conserva el código anterior */
              }
            }
            setText(committed.current);
          }, 180);
        }}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          setOpen(true);
          if (!next.trim()) {
            committed.current = '';
            onChange('');
          }
        }}
      />
      {open && hits.length ? (
        <div className="absolute z-30 mt-1 max-h-52 w-[min(28rem,80vw)] overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {hits.map((hit) => (
            <button
              key={hit.id}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(hit)}
              className="block w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-lime-50"
            >
              <span className="font-medium">{hit.code}</span>
              {hit.name ? ` · ${hit.name}` : ''}
            </button>
          ))}
        </div>
      ) : null}
      {open && empty ? <p className="mt-1 text-xs text-slate-500">No hay códigos con ese texto.</p> : null}
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function PlaceFields({ value, onChange, provinces, disabled }) {
  const [cantons, setCantons] = useState([]);
  const [districts, setDistricts] = useState([]);

  useEffect(() => {
    if (!value.province_id) {
      setCantons([]);
      return undefined;
    }
    let cancelled = false;
    listCantons(value.province_id).then((rows) => {
      if (!cancelled) setCantons(Array.isArray(rows) ? rows : []);
    }).catch(() => {
      if (!cancelled) setCantons([]);
    });
    return () => { cancelled = true; };
  }, [value.province_id]);

  useEffect(() => {
    if (!value.canton_id) {
      setDistricts([]);
      return undefined;
    }
    let cancelled = false;
    listDistricts(value.canton_id).then((rows) => {
      if (!cancelled) setDistricts(Array.isArray(rows) ? rows : []);
    }).catch(() => {
      if (!cancelled) setDistricts([]);
    });
    return () => { cancelled = true; };
  }, [value.canton_id]);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Field label="Provincia">
        <select
          value={value.province_id}
          disabled={disabled}
          onChange={(event) => onChange({ province_id: event.target.value, canton_id: '', district_id: '' })}
          className={INPUT_CLASS}
        >
          <option value="">Seleccione</option>
          {provinces.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </Field>
      <Field label="Cantón">
        <select
          value={value.canton_id}
          disabled={disabled || !value.province_id}
          onChange={(event) => onChange({ canton_id: event.target.value, district_id: '' })}
          className={INPUT_CLASS}
        >
          <option value="">Seleccione</option>
          {cantons.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </Field>
      <Field label="Distrito">
        <select
          value={value.district_id}
          disabled={disabled || !value.canton_id}
          onChange={(event) => onChange({ district_id: event.target.value })}
          className={INPUT_CLASS}
        >
          <option value="">Seleccione</option>
          {districts.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </Field>
    </div>
  );
}

function CustomerForm({ initial, saving, onCancel, onSubmit }) {
  const [form, setForm] = useState(initial);
  const [provinces, setProvinces] = useState([]);
  const [error, setError] = useState('');
  const [lookup, setLookup] = useState(null);
  const [looking, setLooking] = useState(false);
  const [rateNote, setRateNote] = useState(initial.credit_exchange_rate_applied
    ? `Tipo de cambio guardado: ${initial.credit_exchange_rate_applied}`
    : '');
  const [loadingCalibers, setLoadingCalibers] = useState(false);

  useEffect(() => {
    listProvinces().then((rows) => setProvinces(Array.isArray(rows) ? rows : [])).catch(() => setProvinces([]));
  }, []);

  function setField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function patchCaliber(index, field, value) {
    setForm((current) => ({
      ...current,
      calibers: (current.calibers || []).map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    }));
  }

  function addCaliber() {
    setForm((current) => ({
      ...current,
      calibers: [...(current.calibers || []), { id: '', name: '', description: '', cabys_code: DEFAULT_CABYS }],
    }));
  }

  function removeCaliber(index) {
    setForm((current) => ({
      ...current,
      calibers: (current.calibers || []).filter((_, i) => i !== index),
    }));
  }

  async function loadAssociateCalibersIntoForm() {
    const named = (form.calibers || []).some((row) => String(row.name || '').trim());
    if (named && !window.confirm('Se reemplazan los calibres de esta ficha por los de los asociados. Después puede quitar filas o agregar otras.')) return;
    setLoadingCalibers(true);
    setError('');
    try {
      const rows = await listAssociateCalibers();
      const list = Array.isArray(rows) ? rows : [];
      if (!list.length) {
        setError('No hay calibres vigentes de los asociados.');
        return;
      }
      setForm((current) => ({
        ...current,
        calibers: list.map((row) => ({
          id: '',
          name: row.name,
          description: row.description || '',
          cabys_code: DEFAULT_CABYS,
        })),
      }));
    } catch (err) {
      setError(err?.message || 'No se pudieron cargar los calibres de los asociados.');
    } finally {
      setLoadingCalibers(false);
    }
  }

  async function convertCredit(source, rawValue) {
    const amount = String(rawValue ?? '').trim().replace(',', '.');
    setField('credit_source', source);
    if (!amount || Number(amount) === 0) {
      setForm((current) => ({
        ...current,
        credit_touched: true,
        credit_source: source,
        max_credit_crc: source === 'crc' ? rawValue : '',
        max_credit_usd: source === 'usd' ? rawValue : '',
        credit_exchange_rate_applied: '',
      }));
      setRateNote('');
      return;
    }
    try {
      const quote = await fetchUsdBccr({ date: todayCostaRicaIso(), kind: 'venta' });
      const rate = Number(quote.rate);
      if (!rate) throw new Error('El tipo de cambio no es válido.');
      const number = Number(amount);
      const other = source === 'crc' ? (number / rate) : (number * rate);
      setForm((current) => ({
        ...current,
        credit_touched: true,
        credit_source: source,
        max_credit_crc: source === 'crc' ? amount : other.toFixed(2),
        max_credit_usd: source === 'usd' ? amount : other.toFixed(2),
        credit_exchange_rate_applied: String(rate),
      }));
      setRateNote(`Tipo de cambio de venta BCCR: ${rate}`);
      setError('');
    } catch (err) {
      setError(err?.message || 'No se pudo consultar el tipo de cambio del BCCR.');
    }
  }

  async function verify() {
    setLooking(true);
    setError('');
    setLookup(null);
    try {
      const result = await lookupCustomerHacienda({
        identification: form.identification,
        idType: form.id_type,
      });
      setLookup(result);
    } catch (err) {
      setError(err?.message || 'No se pudo consultar Hacienda.');
    } finally {
      setLooking(false);
    }
  }

  function applyLookup() {
    const suggestion = lookup?.applySuggestion;
    if (!suggestion) return;
    setForm((current) => ({
      ...current,
      name: suggestion.name || current.name,
      economic_activity_code: suggestion.economicActivityCode || '',
      economic_activity_name: suggestion.economicActivityName || '',
      is_mag_producer: suggestion.isMagProducer === true,
      mag_producer_status: suggestion.magProducerStatus || '',
      mag_producer_name: suggestion.magProducerName || '',
      mag_producer_checked_at: suggestion.magProducerCheckedAt || '',
    }));
  }

  function submit(event) {
    event.preventDefault();
    onSubmit(form);
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      <section className="space-y-3">
        <h4 className="text-sm font-semibold text-lime-800">Identificación</h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Código">
            <input value={form.code} onChange={(event) => setField('code', event.target.value)} placeholder="Se genera si se deja vacío" className={INPUT_CLASS} />
          </Field>
          <Field label="Tipo de identificación *">
            <select value={form.id_type} onChange={(event) => setField('id_type', event.target.value)} className={INPUT_CLASS}>
              <option value="fisica">Física</option>
              <option value="juridica">Jurídica</option>
            </select>
          </Field>
        </div>
        <Field label="Identificación *">
          <div className="flex gap-2">
            <input value={form.identification} onChange={(event) => setField('identification', event.target.value)} className={INPUT_CLASS} />
            <button type="button" onClick={verify} disabled={looking || !String(form.identification).trim()} className={OUTLINE_BUTTON_CLASS}>
              {looking ? 'Consultando...' : 'Verificar'}
            </button>
          </div>
        </Field>
        {lookup ? (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <p>{lookup.taxpayer?.found ? `Hacienda: ${lookup.taxpayer.data?.name || 'Encontrado'}` : 'Hacienda no devolvió el contribuyente.'}</p>
            <p>
              {lookup.agroProducer?.data
                ? `MAG: ${lookup.agroProducer.data.name || 'Registrado'} · ${lookup.applySuggestion?.magProducerStatus || ''}`
                : 'MAG: no registrado.'}
            </p>
            {lookup.suggestedEconomicActivity?.description ? (
              <p>Actividad: {lookup.suggestedEconomicActivity.code} · {lookup.suggestedEconomicActivity.description}</p>
            ) : null}
            <button type="button" onClick={applyLookup} className={OUTLINE_BUTTON_CLASS}>Aplicar</button>
          </div>
        ) : null}
        <div className="space-y-2 text-sm text-slate-600">
          <p>Si Hacienda no responde, puede consultar y marcar el resultado a mano.</p>
          <p className="flex flex-wrap gap-3">
            <a href={HACIENDA_URL} target="_blank" rel="noreferrer" className="font-medium text-lime-800">Consulta pública de Hacienda</a>
            <a href={MAG_URL} target="_blank" rel="noreferrer" className="font-medium text-lime-800">Consulta de productores del MAG</a>
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.is_mag_producer === true}
              onChange={(event) => setForm((current) => ({
                ...current,
                is_mag_producer: event.target.checked,
                mag_producer_status: event.target.checked ? (current.mag_producer_status && current.mag_producer_status !== 'No registrado' ? current.mag_producer_status : 'Verificación manual') : 'No registrado',
                mag_producer_checked_at: '',
              }))}
            />
            Es productor MAG
          </label>
          {form.mag_producer_status ? <p>Estado MAG: {form.mag_producer_status}{form.mag_producer_name ? ` · ${form.mag_producer_name}` : ''}</p> : null}
        </div>
      </section>

      <section className="space-y-3">
        <h4 className="text-sm font-semibold text-lime-800">Datos del cliente</h4>
        <Field label="Nombre *">
          <input value={form.name} onChange={(event) => setField('name', event.target.value.toLocaleUpperCase('es-CR'))} className={INPUT_CLASS} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.contact_same_as_customer} onChange={(event) => setField('contact_same_as_customer', event.target.checked)} />
          La persona de contacto es el mismo cliente
        </label>
        {form.contact_same_as_customer ? null : (
          <Field label="Persona de contacto">
            <input value={form.contact_name || ''} onChange={(event) => setField('contact_name', event.target.value)} className={INPUT_CLASS} />
          </Field>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Teléfono"><input value={form.phone || ''} onChange={(event) => setField('phone', event.target.value)} className={INPUT_CLASS} /></Field>
          <Field label="Celular"><input value={form.mobile || ''} onChange={(event) => setField('mobile', event.target.value)} className={INPUT_CLASS} /></Field>
          <Field label="Correo"><input value={form.email || ''} onChange={(event) => setField('email', event.target.value)} className={INPUT_CLASS} /></Field>
          <Field label="Otro correo"><input value={form.other_email || ''} onChange={(event) => setField('other_email', event.target.value)} className={INPUT_CLASS} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.whatsapp_same_as_mobile} onChange={(event) => setField('whatsapp_same_as_mobile', event.target.checked)} />
          Usar el mismo celular para WhatsApp
        </label>
        {form.whatsapp_same_as_mobile ? null : (
          <Field label="WhatsApp"><input value={form.whatsapp || ''} onChange={(event) => setField('whatsapp', event.target.value)} className={INPUT_CLASS} /></Field>
        )}
        <PlaceFields
          value={form}
          provinces={provinces}
          onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Código postal"><input value={form.postal_code || ''} onChange={(event) => setField('postal_code', event.target.value)} className={INPUT_CLASS} /></Field>
          <Field label="Otras señas"><input value={form.exact_address || ''} onChange={(event) => setField('exact_address', event.target.value)} className={INPUT_CLASS} /></Field>
        </div>
      </section>

      <section className="space-y-3">
        <h4 className="text-sm font-semibold text-lime-800">Condiciones comerciales</h4>
        <Field label="Kilos netos por caja">
          <select value={form.box_net_kg || ''} onChange={(event) => setField('box_net_kg', event.target.value)} className={INPUT_CLASS}>
            <option value="">A granel</option>
            <option value="10">10 kg</option>
            <option value="15">15 kg</option>
          </select>
        </Field>
        <p className="text-sm text-slate-600">Opcional. Con 10 kg el llenado es 11,5 kg brutos y con 15 kg, 16,5 kg. A granel, el alistado pide las cajas y el peso bruto sin ese llenado.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="text-sm sm:col-span-2">
            <span className="mb-1 block text-slate-600">Actividad económica</span>
            <EconomicActivitySearch
              code={form.economic_activity_code || ''}
              name={form.economic_activity_name || ''}
              inputClassName={INPUT_CLASS}
              onSelect={({ code, name }) => setForm((current) => ({
                ...current,
                economic_activity_code: code,
                economic_activity_name: name,
              }))}
            />
          </div>
          <Field label="Días de crédito">
            <input inputMode="numeric" value={form.credit_days} onChange={(event) => setField('credit_days', event.target.value)} className={INPUT_CLASS} />
          </Field>
          <Field label="Crédito máximo en colones">
            <input inputMode="decimal" value={form.max_credit_crc} onChange={(event) => setField('max_credit_crc', event.target.value)} onBlur={(event) => convertCredit('crc', event.target.value)} className={INPUT_CLASS} />
          </Field>
          <Field label="Crédito máximo en dólares">
            <input inputMode="decimal" value={form.max_credit_usd} onChange={(event) => setField('max_credit_usd', event.target.value)} onBlur={(event) => convertCredit('usd', event.target.value)} className={INPUT_CLASS} />
          </Field>
        </div>
        {rateNote ? <p className="text-sm text-slate-600">{rateNote}</p> : <p className="text-sm text-slate-600">Al salir de un monto, el otro se calcula con el tipo de cambio de venta del BCCR.</p>}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={form.block_if_overdue === true} onChange={(event) => setField('block_if_overdue', event.target.checked)} />
          <span>Bloquear ventas si tiene mora. Se aplicará cuando existan cuentas por cobrar.</span>
        </label>
        <Field label="Observaciones">
          <textarea value={form.observations || ''} onChange={(event) => setField('observations', event.target.value)} rows={3} className={INPUT_CLASS} />
        </Field>
      </section>

      <section className="space-y-3">
        <h4 className="text-sm font-semibold text-lime-800">Facturación electrónica</h4>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.requires_electronic_invoice !== false}
            onChange={(event) => setField('requires_electronic_invoice', event.target.checked)}
          />
          <span>Requiere factura electrónica. Si lo quita, el cliente es informal: el alistado y la venta no llevan IVA y solo se emite el tiquete.</span>
        </label>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-lime-800">Calibres</h4>
          <div className="flex flex-wrap gap-2">
            {form.requires_electronic_invoice === false ? (
              <button type="button" onClick={loadAssociateCalibersIntoForm} disabled={saving || loadingCalibers} className={OUTLINE_BUTTON_CLASS}>
                {loadingCalibers ? 'Cargando…' : 'Cargar los mismos de los asociados'}
              </button>
            ) : null}
            <button type="button" onClick={addCaliber} disabled={saving} className={OUTLINE_BUTTON_CLASS}>Agregar calibre</button>
          </div>
        </div>
        <p className="text-sm text-slate-600">
          Nombres con los que este cliente compra. En el alistado aparecen en «Calibre que se entrega». El calibre de la cámara sigue siendo el del inventario.
        </p>
        {(form.calibers || []).length ? (
          <div className="space-y-3">
            {(form.calibers || []).map((row, index) => (
              <div key={row.id || `caliber-${index}`} className="grid gap-2 rounded-lg border border-slate-200 p-3 md:grid-cols-[minmax(8rem,1fr)_minmax(8rem,1.4fr)_11rem_auto] md:items-end">
                <Field label="Nombre">
                  <input value={row.name} onChange={(event) => patchCaliber(index, 'name', event.target.value)} className={INPUT_CLASS} />
                </Field>
                <Field label="Descripción">
                  <input value={row.description} onChange={(event) => patchCaliber(index, 'description', event.target.value)} className={INPUT_CLASS} />
                </Field>
                <CabysCodeField
                  value={row.cabys_code}
                  disabled={saving}
                  onChange={(code) => patchCaliber(index, 'cabys_code', code)}
                />
                <button type="button" onClick={() => removeCaliber(index)} className="text-sm font-medium text-rose-700 hover:underline">Quitar</button>
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-slate-500">Todavía no hay calibres de venta.</p>}
      </section>

      <section className="space-y-3">
        <h4 className="text-sm font-semibold text-lime-800">Datos de facturación</h4>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.use_customer_billing_data} onChange={(event) => setField('use_customer_billing_data', event.target.checked)} />
          Usar los mismos datos del cliente
        </label>
        {form.use_customer_billing_data ? null : (
          <div className="space-y-3 rounded-lg border border-slate-200 p-3">
            <Field label="Nombre de facturación *">
              <input value={form.billing.name} onChange={(event) => setForm((current) => ({ ...current, billing: { ...current.billing, name: event.target.value } }))} className={INPUT_CLASS} />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Tipo de identificación *">
                <select value={form.billing.id_type} onChange={(event) => setForm((current) => ({ ...current, billing: { ...current.billing, id_type: event.target.value } }))} className={INPUT_CLASS}>
                  <option value="fisica">Física</option>
                  <option value="juridica">Jurídica</option>
                </select>
              </Field>
              <Field label="Identificación *">
                <input value={form.billing.identification} onChange={(event) => setForm((current) => ({ ...current, billing: { ...current.billing, identification: event.target.value } }))} className={INPUT_CLASS} />
              </Field>
              <Field label="Correo"><input value={form.billing.email} onChange={(event) => setForm((current) => ({ ...current, billing: { ...current.billing, email: event.target.value } }))} className={INPUT_CLASS} /></Field>
              <Field label="Teléfono"><input value={form.billing.phone} onChange={(event) => setForm((current) => ({ ...current, billing: { ...current.billing, phone: event.target.value } }))} className={INPUT_CLASS} /></Field>
            </div>
            <PlaceFields
              value={form.billing}
              provinces={provinces}
              onChange={(patch) => setForm((current) => ({ ...current, billing: { ...current.billing, ...patch } }))}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Código postal"><input value={form.billing.postal_code} onChange={(event) => setForm((current) => ({ ...current, billing: { ...current.billing, postal_code: event.target.value } }))} className={INPUT_CLASS} /></Field>
              <Field label="Otras señas"><input value={form.billing.exact_address} onChange={(event) => setForm((current) => ({ ...current, billing: { ...current.billing, exact_address: event.target.value } }))} className={INPUT_CLASS} /></Field>
            </div>
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>{saving ? 'Guardando...' : 'Guardar cliente'}</button>
        <button type="button" onClick={onCancel} className={OUTLINE_BUTTON_CLASS}>Cancelar</button>
      </div>
    </form>
  );
}

function CustomerDetail({ customer }) {
  const billing = customer.billing;
  return (
    <div className="space-y-5 text-sm">
      <section>
        <h4 className="mb-2 font-semibold text-lime-800">Identificación</h4>
        <p>{customer.code} · {customer.id_type === 'juridica' ? 'Jurídica' : 'Física'} · {customer.identification}</p>
        <p className="mt-1">{customer.is_mag_producer ? 'Productor MAG' : 'No es productor MAG'}{customer.mag_producer_status ? ` · ${customer.mag_producer_status}` : ''}</p>
        {customer.mag_producer_name ? <p>{customer.mag_producer_name}</p> : null}
        {customer.mag_producer_checked_at ? <p className="text-slate-500">Verificado: {customer.mag_producer_checked_at}</p> : null}
      </section>
      <section>
        <h4 className="mb-2 font-semibold text-lime-800">Datos del cliente</h4>
        <p className="font-medium">{customer.name}</p>
        <p>Contacto: {customer.contact_same_as_customer ? customer.name : (customer.contact_name || '—')}</p>
        <p>Teléfono: {customer.phone || '—'} · Celular: {customer.mobile || '—'} · WhatsApp: {customer.whatsapp || '—'}</p>
        <p>Correo: {customer.email || '—'}{customer.other_email ? ` · ${customer.other_email}` : ''}</p>
        <p>{placeName(customer.province_name, customer.canton_name, customer.district_name) || 'Sin ubicación'}</p>
        <p>{[customer.postal_code, customer.exact_address].filter(Boolean).join(' · ') || ''}</p>
      </section>
      <section>
        <h4 className="mb-2 font-semibold text-lime-800">Condiciones comerciales</h4>
        <p>
          {Number(customer.box_net_kg) === 10
            ? 'Cajas de alistado: 10 kg netos, llenado de 11,5 kg brutos.'
            : Number(customer.box_net_kg) === 15
              ? 'Cajas de alistado: 15 kg netos, llenado de 16,5 kg brutos.'
              : 'Venta a granel. En el alistado se indican las cajas y el peso bruto, sin un llenado de 10 kg ni de 15 kg.'}
        </p>
        <p>Actividad: {[customer.economic_activity_code, customer.economic_activity_name].filter(Boolean).join(' · ') || '—'}</p>
        <p>Crédito: {customer.credit_days} días · ₡{customer.max_credit_crc} · USD {customer.max_credit_usd}</p>
        <p>Tipo de cambio aplicado: {customer.credit_exchange_rate_applied || '—'}</p>
        <p>{customer.block_if_overdue ? 'Se bloquearán las ventas si tiene mora.' : 'No se bloquean las ventas por mora.'}</p>
        {customer.observations ? <p>{customer.observations}</p> : null}
      </section>
      <section>
        <h4 className="mb-2 font-semibold text-lime-800">Facturación electrónica</h4>
        <p>{customer.requires_electronic_invoice === false
          ? 'No requiere factura electrónica. La venta no lleva IVA y solo se emite el tiquete.'
          : 'Requiere factura electrónica.'}</p>
        {customer.use_customer_billing_data || !billing ? <p>Usa los mismos datos del cliente.</p> : (
          <>
            <p>{billing.name} · {billing.identification}</p>
            <p>{billing.email || '—'} · {billing.phone || '—'}</p>
            <p>{placeName(billing.province_name, billing.canton_name, billing.district_name) || 'Sin ubicación'}</p>
          </>
        )}
      </section>
      <section>
        <h4 className="mb-2 font-semibold text-lime-800">Calibres</h4>
        {(customer.calibers || []).length ? customer.calibers.map((row) => (
          <p key={row.id || row.name}>{row.name}{row.description ? ` · ${row.description}` : ''}{row.cabys_code ? ` · CABYS ${row.cabys_code}` : ''}</p>
        )) : <p>Sin calibres de venta.</p>}
      </section>
    </div>
  );
}

export default function CustomersPage({ user }) {
  const canWrite = isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [creating, setCreating] = useState(false);

  async function refresh(nextSearch = search, nextStatus = status, nextPage = page) {
    setLoading(true);
    setError('');
    try {
      const data = await listCustomers({
        search: nextSearch,
        status: nextStatus,
        limit: 50,
        offset: nextPage * 50,
      });
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setTotal(Number(data?.total || 0));
    } catch (err) {
      setError(err?.message || 'No se pudieron cargar los clientes.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh('', 'active');
  }, []);

  function closePanel() {
    setCreating(false);
    setEditing(null);
    setViewing(null);
  }

  async function openCustomer(row, mode) {
    setSaving(true);
    setError('');
    try {
      const detail = await getCustomer(row.id);
      if (mode === 'edit') {
        setViewing(null);
        setCreating(false);
        setEditing(detail);
      } else {
        setEditing(null);
        setCreating(false);
        setViewing(detail);
      }
    } catch (err) {
      setError(err?.message || 'No se pudo abrir el cliente.');
    } finally {
      setSaving(false);
    }
  }

  async function save(form) {
    setSaving(true);
    setError('');
    try {
      if (editing?.id) await updateCustomer(editing.id, form);
      else await createCustomer(form);
      closePanel();
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo guardar el cliente.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(row) {
    setError('');
    try {
      await updateCustomer(row.id, { is_active: !row.is_active });
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo cambiar el estado del cliente.');
    }
  }

  async function exportExcel() {
    const listed = await listAllCustomers({ search: search.trim(), status, detail: true });
    if (!listed.length) throw new Error('No hay clientes con los filtros actuales.');
    const calibers = listed.flatMap((row) => (row.calibers || []).map((caliber) => ({ customer: row, caliber })));
    return exportTableToExcel({
      filename: 'clientes',
      sheets: [
        {
          name: 'Clientes',
          columns: [
            { header: 'Código', value: (row) => row.code || '' },
            { header: 'Nombre', value: (row) => row.name || '' },
            { header: 'Tipo', value: (row) => (row.id_type === 'juridica' ? 'Jurídica' : 'Física') },
            { header: 'Identificación', value: (row) => row.identification || '' },
            { header: 'Contacto', value: (row) => (row.contact_same_as_customer ? row.name : row.contact_name) || '' },
            { header: 'Teléfono', value: (row) => row.phone || '' },
            { header: 'Celular', value: (row) => row.mobile || '' },
            { header: 'WhatsApp', value: (row) => row.whatsapp || '' },
            { header: 'Correo', value: (row) => row.email || '' },
            { header: 'Otro correo', value: (row) => row.other_email || '' },
            { header: 'Ubicación', value: (row) => placeName(row.province_name, row.canton_name, row.district_name) },
            { header: 'Dirección', value: (row) => [row.postal_code, row.exact_address].filter(Boolean).join(' · ') },
            { header: 'Actividad', value: (row) => [row.economic_activity_code, row.economic_activity_name].filter(Boolean).join(' · ') },
            { header: 'Días de crédito', value: (row) => row.credit_days ?? '' },
            { header: 'Crédito CRC', value: (row) => row.max_credit_crc ?? '' },
            { header: 'Crédito USD', value: (row) => row.max_credit_usd ?? '' },
            { header: 'Caja neta kg', value: (row) => row.box_net_kg ?? '' },
            { header: 'Merma de caja kg', value: (row) => row.box_shrink_kg ?? '' },
            { header: 'Productor MAG', value: (row) => (row.is_mag_producer ? 'Sí' : 'No') },
            { header: 'Estado MAG', value: (row) => row.mag_producer_status || '' },
            { header: 'Factura electrónica', value: (row) => (row.requires_electronic_invoice === false ? 'No' : 'Sí') },
            { header: 'Facturación', value: (row) => (row.billing ? `${row.billing.name || ''} · ${row.billing.identification || ''}` : 'Mismos datos del cliente') },
            { header: 'Observaciones', value: (row) => row.observations || '' },
            { header: 'Estado', value: (row) => activeLabel(row.is_active) },
          ],
          rows: listed,
        },
        {
          name: 'Calibres',
          columns: [
            { header: 'Código', value: (row) => row.customer.code || '' },
            { header: 'Cliente', value: (row) => row.customer.name || '' },
            { header: 'Calibre', value: (row) => row.caliber.name || '' },
            { header: 'Descripción', value: (row) => row.caliber.description || '' },
            { header: 'CABYS', value: (row) => row.caliber.cabys_code || '' },
          ],
          rows: calibers,
        },
      ],
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Clientes</h3>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <ExportExcelButton onExport={exportExcel} disabled={loading} />
            <button type="button" onClick={() => { setCreating(true); setEditing(null); setViewing(null); }} className={PRIMARY_BUTTON_CLASS}>
              Nuevo cliente
            </button>
          </div>
        ) : null}
      </header>

      {error && !creating && !editing ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block text-xs text-slate-500">Buscar</span>
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              refresh(event.target.value, status, 0);
              setPage(0);
            }}
            placeholder="Código, nombre o identificación"
            className={INPUT_CLASS}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-xs text-slate-500">Estado</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              refresh(search, event.target.value, 0);
              setPage(0);
            }}
            className={INPUT_CLASS}
          >
            <option value="active">Activos</option>
            <option value="inactive">Inactivos</option>
            <option value="all">Todos</option>
          </select>
        </label>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-left text-slate-700">
            <tr>
              <th className="px-3 py-2 font-semibold">Código</th>
              <th className="px-3 py-2 font-semibold">Nombre</th>
              <th className="px-3 py-2 font-semibold">Identificación</th>
              <th className="px-3 py-2 font-semibold">Estado</th>
              <th className="px-3 py-2 text-right font-semibold">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">Cargando...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">No hay clientes.</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="px-3 py-2 font-medium">{row.code}</td>
                <td className="px-3 py-2">{row.name}</td>
                <td className="px-3 py-2">{row.identification}</td>
                <td className="px-3 py-2">{row.is_active ? 'Activo' : 'Inactivo'}</td>
                <td className="px-3 py-2 text-right">
                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={() => openCustomer(row, 'view')} className={OUTLINE_BUTTON_CLASS}>Ver</button>
                    {canWrite ? <button type="button" onClick={() => openCustomer(row, 'edit')} className={OUTLINE_BUTTON_CLASS}>Editar</button> : null}
                    {canWrite ? (
                      <button type="button" onClick={() => toggleActive(row)} className={OUTLINE_BUTTON_CLASS}>
                        {row.is_active ? 'Inactivar' : 'Activar'}
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListPager page={page} pageSize={50} total={total} onPage={(next) => { setPage(next); refresh(search, status, next); }} />

      {creating || editing ? (
        <SidePanel
          title={editing ? `Editar ${editing.code}` : 'Nuevo cliente'}
          subtitle={editing ? editing.name : 'El código se genera si se deja vacío.'}
          onClose={closePanel}
        >
          {error ? <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
          <CustomerForm
            key={editing?.id || 'nuevo'}
            initial={editing ? formFromCustomer(editing) : EMPTY_FORM}
            saving={saving}
            onCancel={closePanel}
            onSubmit={save}
          />
        </SidePanel>
      ) : null}

      {viewing ? (
        <SidePanel title={viewing.name} subtitle={`${viewing.code} · ${viewing.is_active ? 'Activo' : 'Inactivo'}`} onClose={closePanel}>
          <CustomerDetail customer={viewing} />
          {canWrite ? (
            <button type="button" onClick={() => openCustomer(viewing, 'edit')} className={`${PRIMARY_BUTTON_CLASS} mt-4`}>Editar</button>
          ) : null}
        </SidePanel>
      ) : null}
    </section>
  );
}
