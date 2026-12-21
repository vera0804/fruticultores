import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import EconomicActivitySearch from '../components/EconomicActivitySearch.jsx';
import ListPager from '../components/ListPager.jsx';
import { listCantons, listDistricts, listProvinces } from '../services/geo.js';
import { formatAreaInput, hectaresToManzanas, HECTARES_PER_MANZANA, manzanasToHectares } from '../utils/landArea.js';
import AssociateAffiliationPanel from './AssociateAffiliationPanel.jsx';
import {
  createAssociate,
  listAllAssociates,
  listAssociateVarieties,
  listAssociates,
  setAssociateActive,
  updateAssociate,
} from '../services/associates.js';
import ExportExcelButton from '../components/ExportExcelButton.jsx';
import { activeLabel, exportTableToExcel } from '../utils/tableExport.js';

const EMPTY_FARM = {
  id: null,
  is_active: true,
  name: '',
  province_id: '',
  canton_id: '',
  district_id: '',
  other_signs: '',
  area_ha: '',
  area_mz: '',
  tree_count: '',
  height_m: '',
  variety_ids: [],
};

const EMPTY_FORM = {
  person_type: 'fisico',
  full_name: '',
  national_id: '',
  legal_name: '',
  legal_id: '',
  legal_representative: '',
  contact_person: '',
  phone: '',
  email: '',
  economic_activity_code: '',
  economic_activity_name: '',
  not_associate: false,
  associate_number: '',
  affiliated_on: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date()),
  affiliation_choice: 'owes',
  affiliation_payments: [],
  farms: [],
};

function display(value) {
  const v = value != null ? String(value).trim() : '';
  return v || '—';
}

function contactLabel(row) {
  const parts = [row.phone, row.email].map((value) => String(value || '').trim()).filter(Boolean);
  return parts.length ? parts.join(' · ') : '—';
}

function associateToForm(row) {
  if (!row) return { ...EMPTY_FORM, farms: [] };
  const farms = Array.isArray(row.farms)
    ? row.farms.map((farm) => ({
        id: farm.id || null,
        is_active: farm.is_active !== false,
        name: farm.name || '',
        province_id: farm.province_id != null ? String(farm.province_id) : '',
        canton_id: farm.canton_id != null ? String(farm.canton_id) : '',
        district_id: farm.district_id != null ? String(farm.district_id) : '',
        other_signs: farm.other_signs || '',
        area_ha: farm.area_ha != null && farm.area_ha !== '' ? String(farm.area_ha) : '',
        area_mz:
          farm.area_mz != null && farm.area_mz !== ''
            ? String(farm.area_mz)
            : farm.area_ha != null && farm.area_ha !== ''
              ? formatAreaInput(hectaresToManzanas(Number(farm.area_ha)))
              : '',
        tree_count: farm.tree_count != null && farm.tree_count !== '' ? String(farm.tree_count) : '',
        height_m: farm.height_m != null && farm.height_m !== '' ? String(farm.height_m) : '',
        variety_ids: Array.isArray(farm.variety_ids) ? farm.variety_ids : [],
      }))
    : [];
  return {
    person_type: row.person_type === 'juridico' ? 'juridico' : 'fisico',
    full_name: row.full_name || '',
    national_id: row.national_id || '',
    legal_name: row.legal_name || '',
    legal_id: row.legal_id || '',
    legal_representative: row.legal_representative || '',
    contact_person: row.contact_person || '',
    phone: row.phone || '',
    email: row.email || '',
    economic_activity_code: row.economic_activity_code || '',
    economic_activity_name: row.economic_activity_name || '',
    not_associate: row.not_associate === true,
    associate_number: row.associate_number || '',
    farms,
  };
}

function optionalNumber(value, integer) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) return undefined;
  return n;
}

function SidePanel({ title, subtitle, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <button type="button" className="h-full flex-1 cursor-default" aria-label="Cerrar panel" onClick={onClose} />
      <aside className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white text-slate-800">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-800">{title}</h3>
            {subtitle ? <p className="mt-1 text-sm text-slate-600">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm">Cerrar</button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </aside>
    </div>
  );
}

function AssociateDetail({ viewing, readOnly, onToggle, onAffiliation }) {
  return (
    <article className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="font-semibold text-slate-900">{display(viewing.display_name)}</h4>
          <p className="text-xs text-slate-500">
            {viewing.person_type === 'juridico' ? 'Persona jurídica' : 'Persona física'}
            {viewing.not_associate ? ' · No asociado' : viewing.associate_number ? ` · Número de asociado ${viewing.associate_number}` : ''}
            {viewing.is_active ? '' : ' · Inactivo'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onAffiliation ? (
            <button type="button" onClick={onAffiliation} className="rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-sm font-medium text-lime-800">
              Afiliación
            </button>
          ) : null}
          {!readOnly ? (
            <button type="button" onClick={onToggle} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm">
              {viewing.is_active ? 'Inactivar' : 'Activar'}
            </button>
          ) : null}
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        {viewing.person_type === 'juridico' ? (
          <>
            <div>
              <dt className="text-xs uppercase text-slate-500">Cédula jurídica</dt>
              <dd>{display(viewing.legal_id)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase text-slate-500">Representante legal</dt>
              <dd>{display(viewing.legal_representative)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase text-slate-500">Persona de contacto</dt>
              <dd>{display(viewing.contact_person)}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt className="text-xs uppercase text-slate-500">Cédula</dt>
            <dd>{display(viewing.national_id)}</dd>
          </div>
        )}
        <div>
          <dt className="text-xs uppercase text-slate-500">Teléfono</dt>
          <dd>{display(viewing.phone)}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase text-slate-500">Correo</dt>
          <dd>{display(viewing.email)}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase text-slate-500">Actividad económica</dt>
          <dd>{[viewing.economic_activity_code, viewing.economic_activity_name].filter(Boolean).join(' · ') || '—'}</dd>
        </div>
        {viewing.not_associate ? null : (
          <div>
            <dt className="text-xs uppercase text-slate-500">Número de asociado</dt>
            <dd>{display(viewing.associate_number)}</dd>
          </div>
        )}
      </dl>
      <div className="text-sm text-slate-700">
        <p className="text-xs font-semibold uppercase text-slate-500">Fincas</p>
        {viewing.farms?.length ? (
          <ul className="mt-1 space-y-1">
            {viewing.farms.map((farm) => (
              <li key={farm.id}>
                <span className="font-medium">{farm.name?.trim() || 'Sin nombre'}</span>
                {farm.is_active === false ? ' · Inactiva' : ''}
                {' · '}
                {display(farm.location_display)}
                {' · Área: '}
                {display(farm.area_ha)} ha
                {farm.area_mz != null && farm.area_mz !== '' ? ` · ${display(farm.area_mz)} mz` : ''}
                {' · Árboles: '}
                {display(farm.tree_count)} · Altura:{' '}
                {display(farm.height_m)} m · Variedades:{' '}
                {farm.varieties?.length ? farm.varieties.map((variety) => variety.name).join(', ') : '—'}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-slate-500">Sin fincas registradas.</p>
        )}
      </div>
    </article>
  );
}

export default function AssociatesPage({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [viewingId, setViewingId] = useState(null);
  const [affiliationId, setAffiliationId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [provinces, setProvinces] = useState([]);
  const [varieties, setVarieties] = useState([]);
  const [openVarietyIndex, setOpenVarietyIndex] = useState(null);
  const [cantonsByProvince, setCantonsByProvince] = useState({});
  const [districtsByCanton, setDistrictsByCanton] = useState({});

  async function refresh() {
    setLoading(true);
    setError('');
    try {
      const data = await listAssociates({
        includeInactive,
        search,
        limit: 50,
        offset: page * 50,
      });
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setTotal(Number(data?.total || 0));
    } catch (e) {
      setError(e?.message || 'No se pudieron cargar los asociados.');
    } finally {
      setLoading(false);
    }
  }

  const loadCantonsFor = useCallback(async (provinceId) => {
    if (!provinceId) return;
    try {
      const rows = await listCantons(provinceId);
      setCantonsByProvince((prev) => ({ ...prev, [provinceId]: Array.isArray(rows) ? rows : [] }));
    } catch {
      setCantonsByProvince((prev) => ({ ...prev, [provinceId]: prev[provinceId] || [] }));
    }
  }, []);

  const loadDistrictsFor = useCallback(async (cantonId) => {
    if (!cantonId) return;
    try {
      const rows = await listDistricts(cantonId);
      setDistrictsByCanton((prev) => ({ ...prev, [cantonId]: Array.isArray(rows) ? rows : [] }));
    } catch {
      setDistrictsByCanton((prev) => ({ ...prev, [cantonId]: prev[cantonId] || [] }));
    }
  }, []);

  useEffect(() => {
    setPage(0);
  }, [includeInactive, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      refresh();
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeInactive, search, page]);

  useEffect(() => {
    listProvinces()
      .then((rows) => setProvinces(Array.isArray(rows) ? rows : []))
      .catch(() => setProvinces([]));
    listAssociateVarieties()
      .then((rows) => setVarieties(Array.isArray(rows) ? rows : []))
      .catch(() => setVarieties([]));
  }, []);

  function toggleVariety(index, varietyId) {
    setForm((prev) => ({
      ...prev,
      farms: prev.farms.map((farm, i) => {
        if (i !== index) return farm;
        const selected = farm.variety_ids.includes(varietyId);
        return {
          ...farm,
          variety_ids: selected
            ? farm.variety_ids.filter((id) => id !== varietyId)
            : [...farm.variety_ids, varietyId],
        };
      }),
    }));
  }

  const farmGeoKey = form.farms.map((farm) => `${farm.province_id}:${farm.canton_id}`).join('|');

  useEffect(() => {
    for (const farm of form.farms) {
      if (farm.province_id) loadCantonsFor(farm.province_id);
      if (farm.canton_id) loadDistrictsFor(farm.canton_id);
    }
  }, [farmGeoKey, loadCantonsFor, loadDistrictsFor]);

  const filtered = rows;

  const viewing = useMemo(
    () => rows.find((row) => row.id === viewingId) || null,
    [rows, viewingId]
  );
  const affiliationAssociate = useMemo(
    () => rows.find((row) => row.id === affiliationId && row.not_associate !== true) || null,
    [rows, affiliationId]
  );

  function openCreate() {
    setEditingId(null);
    setViewingId(null);
    setAffiliationId(null);
    setForm({ ...EMPTY_FORM, farms: [] });
    setShowForm(true);
    setError('');
  }

  function openEdit(row) {
    setEditingId(row.id);
    setViewingId(null);
    setAffiliationId(null);
    setForm(associateToForm(row));
    setShowForm(true);
    setError('');
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setError('');
  }

  function openView(row) {
    setShowForm(false);
    setEditingId(null);
    setViewingId((current) => (current === row.id ? null : row.id));
    setError('');
  }

  function setField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function onFarmAreaChange(index, unit, value) {
    setForm((prev) => ({
      ...prev,
      farms: prev.farms.map((farm, i) => {
        if (i !== index) return farm;
        if (value === '') return { ...farm, area_ha: '', area_mz: '' };
        const n = Number(value);
        if (!Number.isFinite(n)) return { ...farm, [unit]: value };
        if (unit === 'area_ha') {
          return { ...farm, area_ha: value, area_mz: formatAreaInput(hectaresToManzanas(n)) };
        }
        return { ...farm, area_mz: value, area_ha: formatAreaInput(manzanasToHectares(n)) };
      }),
    }));
  }

  function setFarm(index, field, value) {
    setForm((prev) => {
      const farms = prev.farms.map((farm, i) => {
        if (i !== index) return farm;
        const next = { ...farm, [field]: value };
        if (field === 'province_id') {
          next.canton_id = '';
          next.district_id = '';
        }
        if (field === 'canton_id') {
          next.district_id = '';
        }
        return next;
      });
      return { ...prev, farms };
    });
  }

  function validate() {
    if (form.person_type === 'fisico') {
      if (!form.full_name.trim()) return 'El nombre del socio es obligatorio.';
      if (!form.national_id.trim()) return 'La cédula del socio es obligatoria.';
    } else {
      if (!form.legal_name.trim()) return 'La razón social es obligatoria.';
      if (!form.legal_id.trim()) return 'La cédula jurídica es obligatoria.';
      if (!form.legal_representative.trim()) return 'El representante legal es obligatorio.';
      if (!form.contact_person.trim()) return 'La persona de contacto es obligatoria.';
    }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      return 'El correo no tiene un formato válido.';
    }
    if (form.not_associate !== true && form.associate_number.trim().length > 20) {
      return 'El número de asociado admite hasta 20 caracteres.';
    }
    const activity = form.economic_activity_code.trim().replace(',', '.');
    if (activity && !/^\d{4}\.\d$/.test(activity) && !/^\d{6}$/.test(activity)) {
      return 'La actividad económica debe tener 6 caracteres, por ejemplo 0122.9.';
    }
    for (const farm of form.farms) {
      if (optionalNumber(farm.area_ha, false) === undefined || optionalNumber(farm.area_mz, false) === undefined) {
        return 'El área debe ser un número mayor o igual a 0, o quedar vacía.';
      }
      if (optionalNumber(farm.tree_count, true) === undefined) {
        return 'La cantidad de árboles debe ser un entero mayor o igual a 0, o quedar vacía.';
      }
      if (optionalNumber(farm.height_m, false) === undefined) {
        return 'La altura debe ser un número mayor o igual a 0, o quedar vacía.';
      }
    }
    return null;
  }

  function buildPayload() {
    const farms = form.farms.map((farm) => ({
      id: farm.id || null,
      is_active: farm.is_active !== false,
      name: farm.name.trim() || null,
      province_id: farm.province_id ? Number(farm.province_id) : null,
      canton_id: farm.canton_id ? Number(farm.canton_id) : null,
      district_id: farm.district_id ? Number(farm.district_id) : null,
      other_signs: farm.other_signs.trim() || null,
      area_ha: optionalNumber(farm.area_ha, false),
      area_mz: optionalNumber(farm.area_mz, false),
      tree_count: optionalNumber(farm.tree_count, true),
      height_m: optionalNumber(farm.height_m, false),
      variety_ids: farm.variety_ids,
    }));
    return {
      person_type: form.person_type,
      full_name: form.full_name.trim() || null,
      national_id: form.national_id.trim() || null,
      legal_name: form.legal_name.trim() || null,
      legal_id: form.legal_id.trim() || null,
      legal_representative: form.legal_representative.trim() || null,
      contact_person: form.contact_person.trim() || null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      economic_activity_code: form.economic_activity_code.trim().replace(',', '.') || null,
      economic_activity_name: form.economic_activity_name.trim() || null,
      not_associate: form.not_associate === true,
      associate_number: form.not_associate === true ? null : (form.associate_number.trim() || null),
      farms,
      affiliation: form.not_associate || editingId ? undefined : {
        choice: form.affiliation_choice,
        affiliated_on: form.affiliated_on,
        payments: form.affiliation_choice === 'owes'
          ? form.affiliation_payments.filter((payment) => String(payment.amount || '').trim())
          : [],
      },
    };
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (readOnly) return;
    const validation = validate();
    if (validation) {
      setError(validation);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = buildPayload();
      if (editingId) {
        await updateAssociate(editingId, payload);
      } else {
        await createAssociate(payload);
      }
      setShowForm(false);
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo guardar el asociado.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(row) {
    if (readOnly) return;
    setError('');
    try {
      await setAssociateActive(row.id, !row.is_active);
      await refresh();
    } catch (err) {
      setError(err?.message || 'No se pudo cambiar el estado del asociado.');
    }
  }

  async function exportExcel() {
    const listed = await listAllAssociates({ includeInactive, search: search.trim() });
    if (!listed.length) throw new Error('No hay asociados con los filtros actuales.');
    const farms = listed.flatMap((row) => (row.farms || []).map((farm) => ({ associate: row, farm })));
    return exportTableToExcel({
      filename: 'asociados',
      sheets: [
        {
          name: 'Asociados',
          columns: [
            { header: 'Número de asociado', value: (row) => row.associate_number || '' },
            { header: 'Nombre', value: (row) => row.display_name || '' },
            { header: 'Tipo', value: (row) => (row.not_associate ? 'No asociado' : row.person_type === 'juridico' ? 'Jurídico' : 'Físico') },
            { header: 'Identificación', value: (row) => row.person_type === 'juridico' ? (row.legal_id || '') : (row.national_id || '') },
            { header: 'Representante', value: (row) => row.legal_representative || '' },
            { header: 'Contacto', value: (row) => row.contact_person || row.phone || '' },
            { header: 'Teléfono', value: (row) => row.phone || '' },
            { header: 'Correo', value: (row) => row.email || '' },
            { header: 'Actividad', value: (row) => [row.economic_activity_code, row.economic_activity_name].filter(Boolean).join(' · ') },
            { header: 'Fincas', value: (row) => (row.farms || []).length },
            { header: 'Estado', value: (row) => activeLabel(row.is_active) },
          ],
          rows: listed,
        },
        {
          name: 'Fincas',
          columns: [
            { header: 'Número de asociado', value: (row) => row.associate.associate_number || '' },
            { header: 'Asociado', value: (row) => row.associate.display_name || '' },
            { header: 'Finca', value: (row) => row.farm.name || '' },
            { header: 'Ubicación', value: (row) => row.farm.location_display || '' },
            { header: 'Hectáreas', value: (row) => row.farm.area_ha ?? '' },
            { header: 'Manzanas', value: (row) => row.farm.area_mz ?? '' },
            { header: 'Árboles', value: (row) => row.farm.tree_count ?? '' },
            { header: 'Altura m', value: (row) => row.farm.height_m ?? '' },
            { header: 'Variedades', value: (row) => (row.farm.varieties || []).map((variety) => variety.name).join(', ') },
            { header: 'Estado', value: (row) => activeLabel(row.farm.is_active !== false) },
          ],
          rows: farms,
        },
      ],
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Asociados</h3>
          <p className="text-sm text-slate-600">
            Socios físicos o jurídicos. Cada asociado puede tener varias fincas, con nombre y ubicación opcionales.
          </p>
        </div>
        {showForm ? (
          <button
            type="button"
            onClick={closeForm}
            disabled={saving}
            className="shrink-0 rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60"
          >
            Volver al listado
          </button>
        ) : !readOnly ? (
          <button
            type="button"
            onClick={openCreate}
            className="shrink-0 rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800"
          >
            Nuevo asociado
          </button>
        ) : null}
      </header>

      {error ? (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>
      ) : null}

      {showForm ? null : (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nombre, número, cédula o contacto"
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:max-w-md"
        />
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(e) => setIncludeInactive(e.target.checked)}
          />
          Ver inactivos
        </label>
        {!readOnly ? <ExportExcelButton onExport={exportExcel} disabled={loading} /> : null}
      </div>
      )}

      {showForm && !readOnly ? (
        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
          <fieldset>
            <legend className="text-sm font-semibold text-lime-800">Tipo de asociado</legend>
            <div className="mt-2 flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="person_type"
                  checked={form.person_type === 'fisico'}
                  onChange={() => setField('person_type', 'fisico')}
                />
                Persona física
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="person_type"
                  checked={form.person_type === 'juridico'}
                  onChange={() => setField('person_type', 'juridico')}
                />
                Persona jurídica
              </label>
            </div>
          </fieldset>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.not_associate === true}
              onChange={(e) => setField('not_associate', e.target.checked)}
            />
            <span>
              <span className="font-medium">No asociado</span>
              <span className="mt-0.5 block text-xs text-slate-600">
                La persona queda registrada, pero no forma parte de la asociación.
              </span>
            </span>
          </label>

          {form.not_associate ? null : (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Número de asociado</span>
              <input
                value={form.associate_number}
                maxLength={20}
                onChange={(e) => setField('associate_number', e.target.value)}
                placeholder="Si lo deja vacío, se asigna AF01, AF02…"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 sm:max-w-xs"
              />
              <span className="mt-1 block text-xs text-slate-600">
                Es el identificador de la asociación. Si ya lo tienen, escríbalo. Si no, se genera y después se puede cambiar.
              </span>
            </label>
          )}

          {form.not_associate || editingId ? null : (
            <fieldset className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
              <legend className="px-1 text-sm font-semibold text-lime-800">Afiliación</legend>
              <label className="block text-sm">
                Fecha de afiliación
                <input
                  type="date"
                  value={form.affiliated_on}
                  onChange={(event) => setField('affiliated_on', event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  required
                />
              </label>
              <div className="space-y-2 text-sm">
                {[
                  ['paid', 'Ya pagó la afiliación'],
                  ['pay_now', 'Cancela ahora'],
                  ['owes', 'No cancela. Queda por cobrar'],
                ].map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="affiliation_choice"
                      checked={form.affiliation_choice === value}
                      onChange={() => setField('affiliation_choice', value)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {form.affiliation_choice === 'owes' ? (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600">Si ya hizo aportes, regístrelos con su fecha. El saldo será el monto del período menos esos aportes.</p>
                  {form.affiliation_payments.map((payment, index) => (
                    <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="date"
                        value={payment.movement_on}
                        onChange={(event) => {
                          const next = [...form.affiliation_payments];
                          next[index] = { ...payment, movement_on: event.target.value };
                          setField('affiliation_payments', next);
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                      <input
                        value={payment.amount}
                        onChange={(event) => {
                          const next = [...form.affiliation_payments];
                          next[index] = { ...payment, amount: event.target.value };
                          setField('affiliation_payments', next);
                        }}
                        placeholder="Monto del aporte"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setField('affiliation_payments', [...form.affiliation_payments, { movement_on: form.affiliated_on, amount: '' }])}
                    className="rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-sm font-medium text-lime-800 hover:bg-lime-50"
                  >
                    Agregar aporte
                  </button>
                </div>
              ) : null}
            </fieldset>
          )}

          {form.person_type === 'fisico' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block font-medium">Nombre *</span>
                <input
                  value={form.full_name}
                  onChange={(e) => setField('full_name', e.target.value.toLocaleUpperCase('es-CR'))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Cédula *</span>
                <input
                  value={form.national_id}
                  onChange={(e) => setField('national_id', e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block font-medium">Razón social *</span>
                <input
                  value={form.legal_name}
                  onChange={(e) => setField('legal_name', e.target.value.toLocaleUpperCase('es-CR'))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Cédula jurídica *</span>
                <input
                  value={form.legal_id}
                  onChange={(e) => setField('legal_id', e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Representante legal *</span>
                <input
                  value={form.legal_representative}
                  onChange={(e) => setField('legal_representative', e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">Persona de contacto *</span>
                <input
                  value={form.contact_person}
                  onChange={(e) => setField('contact_person', e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium">Teléfono</span>
              <input
                value={form.phone}
                onChange={(e) => setField('phone', e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Correo</span>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setField('email', e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            <div className="text-sm sm:col-span-2">
              <span className="mb-1 block font-medium">Actividad económica (opcional)</span>
              <EconomicActivitySearch
                code={form.economic_activity_code}
                name={form.economic_activity_name}
                disabled={saving}
                onSelect={({ code, name }) => setForm((prev) => ({
                  ...prev,
                  economic_activity_code: code,
                  economic_activity_name: name,
                }))}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-lime-800">Fincas</h4>
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, farms: [...prev.farms, { ...EMPTY_FARM }] }))}
                className="rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-sm font-medium text-lime-800"
              >
                Agregar finca
              </button>
            </div>
            {form.farms.map((farm, index) => (
              <div key={farm.id || `nueva-${index}`} className={`grid grid-cols-1 gap-3 rounded-lg border bg-white p-3 sm:grid-cols-2 ${farm.is_active === false ? 'border-slate-300 opacity-70' : 'border-slate-200'}`}>
                {farm.is_active === false ? (
                  <p className="text-sm font-medium text-slate-500 sm:col-span-2">Finca inactiva</p>
                ) : null}
                <label className="text-sm sm:col-span-2">
                  <span className="mb-1 block font-medium">Nombre</span>
                  <input
                    value={farm.name}
                    onChange={(e) => setFarm(index, 'name', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Provincia</span>
                  <select
                    value={farm.province_id}
                    onChange={(e) => setFarm(index, 'province_id', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  >
                    <option value="">Sin especificar</option>
                    {provinces.map((province) => (
                      <option key={province.id} value={String(province.id)}>
                        {province.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Cantón</span>
                  <select
                    value={farm.canton_id}
                    onChange={(e) => setFarm(index, 'canton_id', e.target.value)}
                    disabled={!farm.province_id}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100"
                  >
                    <option value="">Sin especificar</option>
                    {(cantonsByProvince[farm.province_id] || []).map((canton) => (
                      <option key={canton.id} value={String(canton.id)}>
                        {canton.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Distrito</span>
                  <select
                    value={farm.district_id}
                    onChange={(e) => setFarm(index, 'district_id', e.target.value)}
                    disabled={!farm.canton_id}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100"
                  >
                    <option value="">Sin especificar</option>
                    {(districtsByCanton[farm.canton_id] || []).map((district) => (
                      <option key={district.id} value={String(district.id)}>
                        {district.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Otras señas</span>
                  <input
                    value={farm.other_signs}
                    onChange={(e) => setFarm(index, 'other_signs', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Área total (ha)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.0001"
                    value={farm.area_ha}
                    onChange={(e) => onFarmAreaChange(index, 'area_ha', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Área total (manzanas)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.0001"
                    value={farm.area_mz}
                    onChange={(e) => onFarmAreaChange(index, 'area_mz', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                  <p className="mt-1 text-xs text-slate-600">1 manzana = {HECTARES_PER_MANZANA} ha</p>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Cantidad de árboles</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={farm.tree_count}
                    onChange={(e) => setFarm(index, 'tree_count', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium">Altura (m)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={farm.height_m}
                    onChange={(e) => setFarm(index, 'height_m', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
                <fieldset className="rounded-lg border border-slate-200 bg-slate-50 p-3 sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <legend className="text-sm font-medium text-slate-700">Variedades (opcional)</legend>
                    <button
                      type="button"
                      onClick={() => setOpenVarietyIndex((current) => (current === index ? null : index))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      {openVarietyIndex === index ? 'Ocultar variedades' : 'Seleccionar variedades'}
                    </button>
                  </div>
                  {openVarietyIndex !== index ? (
                    <p className="mt-2 text-sm text-slate-500">
                      {farm.variety_ids.length > 0
                        ? `${farm.variety_ids.length} variedades seleccionadas.`
                        : 'Sin variedades seleccionadas.'}
                    </p>
                  ) : varieties.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-500">No hay variedades activas para seleccionar.</p>
                  ) : (
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {varieties.map((variety) => (
                        <label key={variety.id} className="inline-flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={farm.variety_ids.includes(variety.id)}
                            onChange={() => toggleVariety(index, variety.id)}
                            className="h-4 w-4 rounded border-slate-300"
                          />
                          {variety.name}
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                <div className="sm:col-span-2">
                  {farm.id ? (
                    <button
                      type="button"
                      onClick={() => setFarm(index, 'is_active', farm.is_active === false)}
                      className="text-sm text-lime-800 underline"
                    >
                      {farm.is_active === false ? 'Activar finca' : 'Inactivar finca'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          farms: prev.farms.filter((_, i) => i !== index),
                        }))
                      }
                      className="text-sm text-rose-700 underline"
                    >
                      Quitar finca
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {saving ? 'Guardando…' : 'Guardar asociado'}
            </button>
            <button
              type="button"
              onClick={closeForm}
              disabled={saving}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700"
            >
              Volver al listado
            </button>
          </div>
        </form>
      ) : null}

      {showForm ? null : (
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-slate-700">
            <tr>
              <th className="px-3 py-2 text-left">Nombre</th>
              <th className="px-3 py-2 text-left">Número de asociado</th>
              <th className="px-3 py-2 text-left">Contacto</th>
              <th className="px-3 py-2 text-left">Tipo</th>
              <th className="px-3 py-2 text-left">Cantidad de fincas</th>
              <th className="px-3 py-2 text-left">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                  Cargando asociados…
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-slate-600">
                  No hay asociados para mostrar.
                </td>
              </tr>
            ) : (
              filtered.map((row) => (
                <Fragment key={row.id}>
                  <tr className={`border-t border-slate-200 ${viewingId === row.id ? 'bg-[#f0f9f0]' : ''}`}>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {display(row.display_name)}
                      {row.not_associate ? (
                        <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                          No asociado
                        </span>
                      ) : null}
                      {row.is_active ? null : (
                        <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">
                          Inactivo
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">{row.not_associate ? '—' : display(row.associate_number)}</td>
                    <td className="px-3 py-2">{contactLabel(row)}</td>
                    <td className="px-3 py-2">
                      {row.person_type === 'juridico' ? 'Jurídico' : 'Físico'}
                    </td>
                    <td className="px-3 py-2">{row.farms?.filter((farm) => farm.is_active !== false).length || 0}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => openView(row)}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          Ver
                        </button>
                        {!readOnly ? (
                          <button
                            type="button"
                            onClick={() => openEdit(row)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            Editar
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  {viewingId === row.id && viewing ? (
                    <tr className="border-t border-slate-200 bg-slate-50">
                      <td colSpan={6} className="px-3 py-3">
                        <AssociateDetail
                          viewing={viewing}
                          readOnly={readOnly}
                          onToggle={() => toggleActive(viewing)}
                          onAffiliation={viewing.not_associate ? null : () => setAffiliationId(viewing.id)}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
      )}
      <ListPager page={page} pageSize={50} total={total} onPage={setPage} />

      {affiliationAssociate ? (
        <SidePanel
          title="Afiliación"
          subtitle={display(affiliationAssociate.display_name)}
          onClose={() => setAffiliationId(null)}
        >
          <AssociateAffiliationPanel associateId={affiliationAssociate.id} readOnly={readOnly} />
        </SidePanel>
      ) : null}
    </section>
  );
}
