import { useCallback, useEffect, useState } from 'react';
import { getEmpresa, updateEmpresa } from '../services/farms.js';
import { listCantons, listDistricts, listProvinces } from '../services/geo.js';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';

const EMPTY_FORM = {
  name: '',
  member_count: '',
  legal_name: '',
  legal_id_number: '',
  phone: '',
  email: '',
  fe_email: '',
  address: '',
  province_id: '',
  canton_id: '',
  district_id: '',
  community: '',
};

function empresaToForm(empresa) {
  if (!empresa) return { ...EMPTY_FORM };
  return {
    name: empresa.name || '',
    member_count: empresa.member_count != null && empresa.member_count !== '' ? String(empresa.member_count) : '',
    legal_name: empresa.legal_name || '',
    legal_id_number: empresa.legal_id_number || '',
    phone: empresa.phone || '',
    email: empresa.email || '',
    fe_email: empresa.fe_email || '',
    address: empresa.address || '',
    province_id: empresa.province_id != null ? String(empresa.province_id) : '',
    canton_id: empresa.canton_id != null ? String(empresa.canton_id) : '',
    district_id: empresa.district_id != null ? String(empresa.district_id) : '',
    community: empresa.community || '',
  };
}

function validEmail(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  return text.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
}

function displayValue(value) {
  const v = value != null ? String(value).trim() : '';
  return v || '—';
}

function InfoRow({ label, value, className = '' }) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-800">{value}</dd>
    </div>
  );
}

function EmpresaInfoCard({ empresa }) {
  return (
    <div className="space-y-4">
      <article className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
        <h4 className="mb-3 text-sm font-semibold text-lime-800">Identificación</h4>
        <dl className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <InfoRow label="Nombre de la empresa" value={displayValue(empresa.name)} className="lg:col-span-2" />
          <InfoRow
            label="Cantidad de socios"
            value={empresa.member_count != null && empresa.member_count !== '' ? String(empresa.member_count) : '—'}
          />
        </dl>
      </article>

      <article className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
        <h4 className="mb-3 text-sm font-semibold text-lime-800">Persona jurídica (opcional)</h4>
        <dl className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <InfoRow label="Razón social" value={displayValue(empresa.legal_name)} />
          <InfoRow label="Cédula jurídica" value={displayValue(empresa.legal_id_number)} />
        </dl>
      </article>

      <article className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
        <h4 className="mb-3 text-sm font-semibold text-lime-800">Contacto</h4>
        <dl className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <InfoRow label="Teléfono" value={displayValue(empresa.phone)} />
          <InfoRow label="Correo electrónico" value={displayValue(empresa.email)} />
          <InfoRow label="Correo de facturación electrónica" value={displayValue(empresa.fe_email)} className="lg:col-span-2" />
          <InfoRow label="Dirección" value={displayValue(empresa.address)} className="lg:col-span-2" />
        </dl>
      </article>

      <article className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
        <h4 className="mb-3 text-sm font-semibold text-lime-800">Ubicación de oficina (opcional)</h4>
        <dl className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <InfoRow
            label="Ubicación"
            value={displayValue(empresa.location_display)}
            className="lg:col-span-3"
          />
          {empresa.community ? (
            <InfoRow label="Poblado o comunidad" value={displayValue(empresa.community)} className="lg:col-span-3" />
          ) : null}
        </dl>
      </article>

    </div>
  );
}

export default function FarmsPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [empresa, setEmpresa] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [provinces, setProvinces] = useState([]);
  const [cantons, setCantons] = useState([]);
  const [districts, setDistricts] = useState([]);
  const [geoLoading, setGeoLoading] = useState(false);

  const loadCantons = useCallback(async (provinceId) => {
    if (!provinceId) {
      setCantons([]);
      return;
    }
    setGeoLoading(true);
    try {
      const rows = await listCantons(provinceId);
      setCantons(Array.isArray(rows) ? rows : []);
    } catch {
      setCantons([]);
    } finally {
      setGeoLoading(false);
    }
  }, []);

  const loadDistricts = useCallback(async (cantonId) => {
    if (!cantonId) {
      setDistricts([]);
      return;
    }
    setGeoLoading(true);
    try {
      const rows = await listDistricts(cantonId);
      setDistricts(Array.isArray(rows) ? rows : []);
    } catch {
      setDistricts([]);
    } finally {
      setGeoLoading(false);
    }
  }, []);

  async function loadEmpresa() {
    setLoading(true);
    setError('');
    try {
      const row = await getEmpresa();
      setEmpresa(row);
      const nextForm = empresaToForm(row);
      setForm(nextForm);
      if (nextForm.province_id) await loadCantons(nextForm.province_id);
      if (nextForm.canton_id) await loadDistricts(nextForm.canton_id);
    } catch (e) {
      setEmpresa(null);
      setError(e?.message || 'No se pudo cargar la empresa.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadEmpresa();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await listProvinces();
        if (!cancelled) setProvinces(Array.isArray(rows) ? rows : []);
      } catch {
        if (!cancelled) setProvinces([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!editing || !form.province_id) {
      if (!editing) return;
      if (!form.province_id) setCantons([]);
      return;
    }
    loadCantons(form.province_id);
  }, [form.province_id, loadCantons, editing]);

  useEffect(() => {
    if (!editing || !form.canton_id) {
      if (!editing) return;
      if (!form.canton_id) setDistricts([]);
      return;
    }
    loadDistricts(form.canton_id);
  }, [form.canton_id, loadDistricts, editing]);

  function onChange(field, value) {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'province_id') {
        next.canton_id = '';
        next.district_id = '';
      }
      if (field === 'canton_id') {
        next.district_id = '';
      }
      return next;
    });
  }

  function validateForm() {
    if (!String(form.name || '').trim()) {
      return 'El nombre de la empresa es obligatorio.';
    }
    if (form.member_count !== '') {
      const n = Number(form.member_count);
      if (!Number.isInteger(n) || n < 0) {
        return 'La cantidad de socios debe ser un entero mayor o igual a 0.';
      }
    }
    if (!validEmail(form.email)) return 'El correo electrónico no es válido.';
    if (!validEmail(form.fe_email)) return 'El correo de facturación electrónica no es válido.';
    return null;
  }

  function buildPayload() {
    const payload = {
      name: form.name.trim(),
      member_count: form.member_count === '' ? null : Number(form.member_count),
      legal_name: form.legal_name.trim() || null,
      legal_id_number: form.legal_id_number.trim() || null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      fe_email: form.fe_email.trim() || null,
      address: form.address.trim() || null,
    };

    if (form.province_id) {
      payload.province_id = Number(form.province_id);
      payload.canton_id = form.canton_id ? Number(form.canton_id) : null;
      payload.district_id = form.district_id ? Number(form.district_id) : null;
      payload.community = form.community.trim() || null;
    } else {
      payload.province_id = null;
      payload.canton_id = null;
      payload.district_id = null;
      payload.community = form.community.trim() || null;
    }

    return payload;
  }

  function startEditing() {
    if (readOnly || !empresa) return;
    setForm(empresaToForm(empresa));
    setEditing(true);
    setError('');
  }

  function cancelEditing() {
    setForm(empresaToForm(empresa));
    setEditing(false);
    setError('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (readOnly || !empresa?.id) return;

    const validation = validateForm();
    if (validation) {
      setError(validation);
      return;
    }

    setSaving(true);
    setError('');
    try {
      const updated = await updateEmpresa(empresa.id, buildPayload());
      setEmpresa(updated);
      setForm(empresaToForm(updated));
      setEditing(false);
    } catch (err) {
      setError(err?.message || 'No se pudo guardar la empresa.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Empresa</h3>
          <p className="text-sm text-slate-600">
            Ficha de la organización: identificación, socios y contacto.
          </p>
        </div>
        {!readOnly && empresa && !editing ? (
          <button
            type="button"
            onClick={startEditing}
            className="shrink-0 rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-semibold text-lime-800 hover:bg-lime-50"
          >
            Editar empresa
          </button>
        ) : null}
      </header>

      {error ? (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}

      {readOnly ? (
        <p className="text-sm text-slate-600">Tu rol tiene acceso de solo lectura.</p>
      ) : null}

      {loading ? (
        <p className="text-sm text-slate-500">Cargando empresa...</p>
      ) : !empresa ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          La empresa no está configurada. Si acabas de crear la organización, recarga la página; si
          el problema continúa, contacta soporte.
        </p>
      ) : editing && !readOnly ? (
        <form onSubmit={handleSubmit} className="space-y-6">
          <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 lg:grid-cols-2">
            <legend className="px-1 text-sm font-semibold text-lime-800">Identificación</legend>
            <label className="text-sm lg:col-span-2">
              <span className="mb-1 block font-medium">Nombre de la empresa *</span>
              <input
                value={form.name}
                onChange={(e) => onChange('name', e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Cantidad de socios</span>
              <input
                type="number"
                min="0"
                step="1"
                value={form.member_count}
                onChange={(e) => onChange('member_count', e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 lg:grid-cols-2">
            <legend className="px-1 text-sm font-semibold text-lime-800">Persona jurídica (opcional)</legend>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Razón social</span>
              <input
                value={form.legal_name}
                onChange={(e) => onChange('legal_name', e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Cédula jurídica</span>
              <input
                value={form.legal_id_number}
                onChange={(e) => onChange('legal_id_number', e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 lg:grid-cols-2">
            <legend className="px-1 text-sm font-semibold text-lime-800">Contacto</legend>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Teléfono</span>
              <input
                value={form.phone}
                onChange={(e) => onChange('phone', e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Correo electrónico</span>
              <input
                type="email"
                value={form.email}
                onChange={(e) => onChange('email', e.target.value)}
                disabled={saving}
                autoComplete="email"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            <label className="text-sm lg:col-span-2">
              <span className="mb-1 block font-medium">Correo de facturación electrónica</span>
              <input
                type="email"
                value={form.fe_email}
                onChange={(e) => onChange('fe_email', e.target.value)}
                disabled={saving}
                autoComplete="off"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <span className="mt-1 block text-xs text-slate-500">
                Este correo sale en los comprobantes electrónicos. Puede ser el mismo de la empresa.
              </span>
              <button
                type="button"
                onClick={() => onChange('fe_email', form.email)}
                disabled={saving || !form.email.trim()}
                className="mt-2 rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-xs font-semibold text-lime-800 disabled:opacity-50"
              >
                Usar el mismo correo
              </button>
            </label>
            <label className="text-sm lg:col-span-2">
              <span className="mb-1 block font-medium">Dirección</span>
              <input
                value={form.address}
                onChange={(e) => onChange('address', e.target.value)}
                disabled={saving}
                placeholder="Oficina o contacto"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 lg:grid-cols-3">
            <legend className="px-1 text-sm font-semibold text-lime-800 lg:col-span-3">
              Ubicación de oficina (opcional)
            </legend>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Provincia</span>
              <select
                value={form.province_id}
                onChange={(e) => onChange('province_id', e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="">Sin especificar</option>
                {provinces.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Cantón</span>
              <select
                value={form.canton_id}
                onChange={(e) => onChange('canton_id', e.target.value)}
                disabled={saving || !form.province_id || geoLoading}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:bg-slate-100"
              >
                <option value="">Opcional</option>
                {cantons.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Distrito</span>
              <select
                value={form.district_id}
                onChange={(e) => onChange('district_id', e.target.value)}
                disabled={saving || !form.canton_id || geoLoading}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:bg-slate-100"
              >
                <option value="">Opcional</option>
                {districts.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm lg:col-span-3">
              <span className="mb-1 block font-medium">Poblado o comunidad</span>
              <input
                value={form.community}
                onChange={(e) => onChange('community', e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {saving ? 'Guardando…' : 'Guardar cambios'}
            </button>
            <button
              type="button"
              onClick={cancelEditing}
              disabled={saving}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <EmpresaInfoCard empresa={empresa} />
      )}
    </section>
  );
}
