import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { listCantons, listDistricts, listProvinces } from '../services/geo.js';
import { getFeSettings, saveFeSettings, testFeToken } from '../services/fe.js';
import { resolveAppRole } from '../utils/userRole.js';
import EconomicActivitySearch from '../components/EconomicActivitySearch.jsx';

const INPUT = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';

const EMPTY = {
  issuer_id_type: '02',
  issuer_identification: '',
  issuer_name: '',
  issuer_email: '',
  issuer_phone: '',
  province_id: '',
  canton_id: '',
  district_id: '',
  address: '',
  activity_code: '',
  proveedor_sistemas: '',
  establishment_code: '001',
  terminal_code: '00001',
  atv_username: '',
  atv_password: '',
  certificate_pin: '',
  contingency: false,
  email_on_accept: false,
};

export default function FeSettingsSection() {
  const { user } = useAuth();
  const canEditProvider = resolveAppRole(user) === 'superadmin';
  const canWrite = resolveAppRole(user) === 'admin' || canEditProvider;
  const [form, setForm] = useState(EMPTY);
  const [meta, setMeta] = useState({ has_certificate: false, has_atv_password: false, cert_not_after: null });
  const [certificate, setCertificate] = useState('');
  const [provinces, setProvinces] = useState([]);
  const [cantons, setCantons] = useState([]);
  const [districts, setDistricts] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getFeSettings().then((row) => {
      setMeta(row);
      setForm((current) => ({
        ...current,
        ...row,
        province_id: row.province_id || '',
        canton_id: row.canton_id || '',
        district_id: row.district_id || '',
        atv_password: '',
        certificate_pin: '',
      }));
    }).catch((err) => setError(err.message));
    listProvinces().then(setProvinces).catch(() => {});
  }, []);

  useEffect(() => {
    if (!form.province_id) return;
    listCantons(form.province_id).then(setCantons).catch(() => {});
  }, [form.province_id]);

  useEffect(() => {
    if (!form.canton_id) return;
    listDistricts(form.canton_id).then(setDistricts).catch(() => {});
  }, [form.canton_id]);

  function set(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function onFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const data = await file.arrayBuffer();
    const bytes = new Uint8Array(data);
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    setCertificate(btoa(binary));
  }

  async function save(event) {
    event.preventDefault();
    if (!canWrite) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const payload = {
        ...form,
        certificate_p12: certificate || undefined,
      };
      if (!canEditProvider) delete payload.proveedor_sistemas;
      const saved = await saveFeSettings(payload);
      setMeta(saved);
      setCertificate('');
      set('atv_password', '');
      set('certificate_pin', '');
      setMessage('La configuración quedó guardada. El envío sigue en STAG.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function testToken() {
    setError('');
    setMessage('');
    try {
      await testFeToken();
      setMessage('ATV de STAG aceptó el usuario y la clave.');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-slate-800">
      <div>
        <h3 className="text-lg font-semibold text-lime-800">Facturación electrónica</h3>
        <p className="mt-1 text-sm text-slate-600">
          Ambiente de pruebas STAG. Producción no está habilitada. El certificado, el PIN y la clave de ATV se guardan cifrados en el servidor.
        </p>
      </div>
      {meta.cert_not_after ? <p className="text-sm">Certificado vigente hasta {String(meta.cert_not_after).slice(0, 10)}.</p> : null}
      {meta.has_certificate ? <p className="text-sm text-slate-600">Ya hay un certificado guardado. Cargue otro solo si va a reemplazarlo.</p> : null}
      {error ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}
      {message ? <p className="rounded-lg bg-lime-50 px-3 py-2 text-sm text-lime-900">{message}</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">Tipo de identificación
          <select className={INPUT} value={form.issuer_id_type || '02'} onChange={(event) => set('issuer_id_type', event.target.value)}>
            <option value="01">Cédula física</option>
            <option value="02">Cédula jurídica</option>
            <option value="03">DIMEX</option>
            <option value="04">NITE</option>
          </select>
        </label>
        <label className="text-sm">Identificación
          <input className={INPUT} value={form.issuer_identification || ''} onChange={(event) => set('issuer_identification', event.target.value)} />
        </label>
        <label className="text-sm">Nombre o razón social
          <input className={INPUT} value={form.issuer_name || ''} onChange={(event) => set('issuer_name', event.target.value)} />
        </label>
        <label className="text-sm">Correo de facturación electrónica
          <input className={INPUT} value={form.issuer_email || ''} onChange={(event) => set('issuer_email', event.target.value)} />
          <span className="mt-1 block text-xs text-slate-500">Es el mismo dato de la ficha de empresa. Puede coincidir con el correo general.</span>
        </label>
        <label className="text-sm">Teléfono
          <input className={INPUT} value={form.issuer_phone || ''} onChange={(event) => set('issuer_phone', event.target.value)} />
        </label>
        <div className="text-sm md:col-span-2">Actividad económica
          <EconomicActivitySearch
            code={form.activity_code || ''}
            name=""
            disabled={saving}
            inputClassName={INPUT}
            onSelect={({ code }) => set('activity_code', code)}
          />
        </div>
        {canEditProvider ? (
          <label className="text-sm">Cédula del proveedor de sistemas
            <input className={INPUT} value={form.proveedor_sistemas || ''} onChange={(event) => set('proveedor_sistemas', event.target.value)} />
            <span className="mt-1 block text-xs text-slate-500">Solo la ve el superadministrador. El comprobante la envía como proveedor de sistemas.</span>
          </label>
        ) : null}
        <label className="text-sm">Sucursal y terminal
          <span className="mt-1 flex gap-2">
            <input className={INPUT} value={form.establishment_code || ''} onChange={(event) => set('establishment_code', event.target.value)} />
            <input className={INPUT} value={form.terminal_code || ''} onChange={(event) => set('terminal_code', event.target.value)} />
          </span>
        </label>
        <label className="text-sm md:col-span-2">Otras señas
          <input className={INPUT} value={form.address || ''} onChange={(event) => set('address', event.target.value)} />
        </label>
        <label className="text-sm">Provincia
          <select className={INPUT} value={form.province_id || ''} onChange={(event) => setForm((current) => ({ ...current, province_id: event.target.value, canton_id: '', district_id: '' }))}>
            <option value="">Seleccione</option>
            {provinces.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label className="text-sm">Cantón
          <select className={INPUT} value={form.canton_id || ''} onChange={(event) => setForm((current) => ({ ...current, canton_id: event.target.value, district_id: '' }))}>
            <option value="">Seleccione</option>
            {cantons.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label className="text-sm">Distrito
          <select className={INPUT} value={form.district_id || ''} onChange={(event) => set('district_id', event.target.value)}>
            <option value="">Seleccione</option>
            {districts.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label className="text-sm">Usuario ATV de STAG
          <input className={INPUT} value={form.atv_username || ''} onChange={(event) => set('atv_username', event.target.value)} />
        </label>
        <label className="text-sm">Clave ATV {meta.has_atv_password ? '(ya guardada)' : ''}
          <input type="password" className={INPUT} value={form.atv_password || ''} onChange={(event) => set('atv_password', event.target.value)} />
        </label>
        <label className="text-sm">Certificado .p12
          <input type="file" accept=".p12,.pfx" className={INPUT} onChange={onFile} />
        </label>
        <label className="text-sm">PIN del certificado
          <input type="password" className={INPUT} value={form.certificate_pin || ''} onChange={(event) => set('certificate_pin', event.target.value)} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.contingency === true} onChange={(event) => set('contingency', event.target.checked)} />
        Contingencia: las claves nuevas salen con situación 2.
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.email_on_accept === true} onChange={(event) => set('email_on_accept', event.target.checked)} />
        Enviar el XML al correo del receptor cuando Hacienda acepte.
      </label>
      {canWrite ? (
        <div className="flex gap-2">
          <button type="submit" disabled={saving} className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white">Guardar</button>
          <button type="button" onClick={testToken} className="rounded-lg border border-lime-700 px-4 py-2 text-sm text-lime-800">Probar ATV</button>
        </div>
      ) : null}
    </form>
  );
}
