import { useEffect, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  listMagCategories,
  listProducts,
  listTaxes,
  nextProductCode,
  saveProduct,
  searchCabys,
  searchMagAnnex,
  suggestCabysTax,
} from '../services/products.js';

const INPUT_CLASS = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';
const PRIMARY_BUTTON_CLASS = 'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';
const OUTLINE_BUTTON_CLASS = 'rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60';

const SCOPES = [
  { id: 'both', label: 'Ventas y compras' },
  { id: 'sales', label: 'Ventas' },
  { id: 'purchases', label: 'Compras' },
  { id: 'none', label: 'No aplica' },
];

const EMPTY_FORM = {
  code: '',
  name: '',
  description: '',
  unit_of_measure: 'kg',
  is_active: true,
  tax_scope: 'both',
  cabys_id: '',
  cabys_label: '',
  tax_name: '',
  tax_percentage: '',
  list_tax_id: '',
  mag_decree_category_id: '',
};

function formatRate(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return `${number.toLocaleString('es-CR', { maximumFractionDigits: 2 })}%`;
}

function taxLabel(name, percentage) {
  if (!name) return 'Sin impuesto';
  const rate = formatRate(percentage);
  return rate ? `${name} (${rate})` : name;
}

export default function ProductsSettingsSection({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('active');
  const [missingCabys, setMissingCabys] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [listTaxTouched, setListTaxTouched] = useState(false);
  const [cabysQuery, setCabysQuery] = useState('');
  const [cabysHits, setCabysHits] = useState([]);
  const [taxes, setTaxes] = useState([]);
  const [categories, setCategories] = useState([]);
  const [annexQuery, setAnnexQuery] = useState('');
  const [annexHits, setAnnexHits] = useState([]);
  const [nextCode, setNextCode] = useState('');

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const data = await listProducts({ q: query, status, missingCabys });
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los productos.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [status, missingCabys]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listTaxes(), listMagCategories()])
      .then(([taxRows, categoryRows]) => {
        if (cancelled) return;
        setTaxes(Array.isArray(taxRows) ? taxRows : []);
        setCategories(Array.isArray(categoryRows) ? categoryRows : []);
      })
      .catch(() => {
        if (!cancelled) setError('No se pudieron cargar los catálogos de impuesto.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!form || form.tax_scope === 'none') {
      setCabysHits([]);
      return undefined;
    }
    const text = cabysQuery.trim();
    if (text.length < 2) {
      setCabysHits([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      searchCabys(text)
        .then((hits) => setCabysHits(Array.isArray(hits) ? hits : []))
        .catch(() => setCabysHits([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [cabysQuery, form?.tax_scope]);

  useEffect(() => {
    const categoryId = form?.mag_decree_category_id;
    const text = annexQuery.trim();
    if (!categoryId || text.length < 2) {
      setAnnexHits([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      searchMagAnnex(categoryId, text)
        .then((hits) => setAnnexHits(Array.isArray(hits) ? hits : []))
        .catch(() => setAnnexHits([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [annexQuery, form?.mag_decree_category_id]);

  async function openNew() {
    setError('');
    setEditingId(null);
    setListTaxTouched(false);
    setCabysQuery('');
    setAnnexQuery('');
    setForm({ ...EMPTY_FORM });
    try {
      const data = await nextProductCode();
      setNextCode(data?.code || '');
    } catch {
      setNextCode('');
    }
  }

  function openEdit(row) {
    setError('');
    setEditingId(row.id);
    setListTaxTouched(Boolean(row.list_tax_id));
    setCabysQuery('');
    setAnnexQuery('');
    setNextCode('');
    setForm({
      code: row.code || '',
      name: row.name || '',
      description: row.description || '',
      unit_of_measure: row.unit_of_measure || 'kg',
      is_active: row.is_active !== false,
      tax_scope: row.tax_scope || 'none',
      cabys_id: row.cabys_id || '',
      cabys_label: row.cabys_code ? `${row.cabys_code} — ${row.cabys_name || ''}` : '',
      tax_name: row.tax_name || '',
      tax_percentage: row.tax_percentage || '',
      list_tax_id: row.list_tax_id || '',
      mag_decree_category_id: row.mag_decree_category_id ? String(row.mag_decree_category_id) : '',
    });
  }

  async function chooseCabys(hit) {
    setCabysHits([]);
    setCabysQuery('');
    setForm((current) => ({
      ...current,
      cabys_id: hit.id,
      cabys_label: `${hit.code} — ${hit.name}`,
      tax_name: '',
      tax_percentage: '',
    }));
    try {
      const suggestion = await suggestCabysTax(hit.id);
      setForm((current) => ({
        ...current,
        cabys_id: hit.id,
        tax_name: suggestion.tax?.name || '',
        tax_percentage: suggestion.tax?.percentage || '',
        list_tax_id: listTaxTouched ? current.list_tax_id : suggestion.tax?.id || '',
      }));
    } catch (err) {
      setError(err.message || 'Este código CABYS no tiene tarifa de IVA.');
    }
  }

  async function handleSave(event) {
    event.preventDefault();
    if (!form || readOnly) return;
    setSaving(true);
    setError('');
    const taxed = form.tax_scope !== 'none';
    try {
      await saveProduct({
        code: form.code,
        name: form.name,
        description: form.description,
        unit_of_measure: form.unit_of_measure,
        is_active: form.is_active,
        tax_scope: form.tax_scope,
        cabys_id: taxed ? form.cabys_id : null,
        list_tax_id: taxed ? form.list_tax_id || null : null,
        mag_decree_category_id: form.mag_decree_category_id || null,
      }, editingId);
      setForm(null);
      await reload();
    } catch (err) {
      setError(err.message || 'No se pudo guardar el producto.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-white/50 bg-white/85 p-5 text-slate-800 shadow">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Productos</h3>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            El nombre del producto es el del calibre. Aquí se asigna el CABYS. El precio por kilo se sigue definiendo en cada período de calibres.
          </p>
        </div>
        {!form && !readOnly ? (
          <button type="button" onClick={openNew} className={PRIMARY_BUTTON_CLASS}>Nuevo producto</button>
        ) : null}
      </div>

      {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}

      {form ? (
        <form onSubmit={handleSave} className="mt-4 space-y-4">
          <button type="button" onClick={() => setForm(null)} className={OUTLINE_BUTTON_CLASS}>
            Volver al listado
          </button>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="text-sm font-semibold text-slate-800">Datos generales</h4>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="text-sm text-slate-700">
                Código interno
                <input
                  className={`${INPUT_CLASS} mt-1`}
                  value={form.code}
                  placeholder={editingId ? '' : nextCode ? `Siguiente: ${nextCode}` : 'Se asigna al guardar'}
                  onChange={(event) => setForm({ ...form, code: event.target.value })}
                  disabled={readOnly}
                />
              </label>
              <label className="text-sm text-slate-700">
                Nombre
                <input
                  className={`${INPUT_CLASS} mt-1`}
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  required
                  disabled={readOnly}
                />
              </label>
              <label className="text-sm text-slate-700 md:col-span-2">
                Descripción
                <textarea
                  className={`${INPUT_CLASS} mt-1`}
                  rows={2}
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  disabled={readOnly}
                />
              </label>
              <label className="text-sm text-slate-700">
                Unidad
                <input
                  className={`${INPUT_CLASS} mt-1`}
                  value={form.unit_of_measure}
                  maxLength={32}
                  onChange={(event) => setForm({ ...form, unit_of_measure: event.target.value })}
                  required
                  disabled={readOnly}
                />
              </label>
              <label className="flex items-center gap-2 self-end text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
                  disabled={readOnly}
                />
                Activo
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="text-sm font-semibold text-slate-800">Impuesto</h4>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="text-sm text-slate-700">
                Alcance
                <select
                  className={`${INPUT_CLASS} mt-1`}
                  value={form.tax_scope}
                  onChange={(event) => setForm({ ...form, tax_scope: event.target.value })}
                  disabled={readOnly}
                >
                  {SCOPES.map((scope) => (
                    <option key={scope.id} value={scope.id}>{scope.label}</option>
                  ))}
                </select>
              </label>
              {form.tax_scope !== 'none' ? (
                <>
                  <label className="text-sm text-slate-700">
                    Código CABYS
                    <input
                      className={`${INPUT_CLASS} mt-1`}
                      value={cabysQuery}
                      placeholder={form.cabys_label || 'Busque por código o nombre'}
                      onChange={(event) => setCabysQuery(event.target.value)}
                      disabled={readOnly}
                    />
                  </label>
                  {cabysHits.length ? (
                    <div className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white md:col-span-2">
                      {cabysHits.map((hit) => (
                        <button
                          key={hit.id}
                          type="button"
                          className="block w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-lime-50"
                          onClick={() => chooseCabys(hit)}
                        >
                          {hit.code} — {hit.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <p className="text-sm text-slate-600 md:col-span-2">
                    Impuesto del CABYS: {taxLabel(form.tax_name, form.tax_percentage)}
                  </p>
                  <label className="text-sm text-slate-700 md:col-span-2">
                    Impuesto de lista
                    <select
                      className={`${INPUT_CLASS} mt-1`}
                      value={form.list_tax_id}
                      onChange={(event) => {
                        setListTaxTouched(true);
                        setForm({ ...form, list_tax_id: event.target.value });
                      }}
                      disabled={readOnly}
                    >
                      <option value="">El mismo del CABYS</option>
                      {taxes.map((tax) => (
                        <option key={tax.id} value={tax.id}>{taxLabel(tax.name, tax.percentage)}</option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <p className="text-sm text-slate-600">Sin impuesto. El CABYS se pide cuando el producto lleva impuesto.</p>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="text-sm font-semibold text-slate-800">Categoría del MAG</h4>
            <div className="mt-3 grid grid-cols-1 gap-3">
              <label className="text-sm text-slate-700">
                Anexo
                <select
                  className={`${INPUT_CLASS} mt-1`}
                  value={form.mag_decree_category_id}
                  onChange={(event) => {
                    setAnnexQuery('');
                    setAnnexHits([]);
                    setForm({ ...form, mag_decree_category_id: event.target.value });
                  }}
                  disabled={readOnly}
                >
                  <option value="">Sin categoría</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </label>
              {form.mag_decree_category_id ? (
                <>
                  <label className="text-sm text-slate-700">
                    Buscar en el anexo
                    <input
                      className={`${INPUT_CLASS} mt-1`}
                      value={annexQuery}
                      placeholder="Escriba para confirmar si el producto califica"
                      onChange={(event) => setAnnexQuery(event.target.value)}
                      disabled={readOnly}
                    />
                  </label>
                  {annexHits.length ? (
                    <ul className="max-h-40 overflow-auto rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-700">
                      {annexHits.map((item) => (
                        <li key={item.id} className="border-b border-slate-100 px-3 py-2 last:border-0">
                          {item.item_number}. {item.name}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>

          {!readOnly ? (
            <button type="submit" className={PRIMARY_BUTTON_CLASS} disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar producto'}
            </button>
          ) : null}
        </form>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="text-sm text-slate-700">
              Buscar
              <input
                className={`${INPUT_CLASS} mt-1 w-64`}
                value={query}
                placeholder="Código o nombre"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') reload();
                }}
              />
            </label>
            <label className="text-sm text-slate-700">
              Estado
              <select className={`${INPUT_CLASS} mt-1`} value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="active">Activos</option>
                <option value="inactive">Inactivos</option>
                <option value="all">Todos</option>
              </select>
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
              <input type="checkbox" checked={missingCabys} onChange={(event) => setMissingCabys(event.target.checked)} />
              Sin CABYS
            </label>
            <button type="button" onClick={reload} className={OUTLINE_BUTTON_CLASS}>Buscar</button>
          </div>

          <div className="mt-4 overflow-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-left text-sm text-slate-800">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Código</th>
                  <th className="px-3 py-2 font-medium">Nombre</th>
                  <th className="px-3 py-2 font-medium">Unidad</th>
                  <th className="px-3 py-2 font-medium">CABYS</th>
                  <th className="px-3 py-2 font-medium">Impuesto</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td className="px-3 py-3 text-slate-500" colSpan={7}>Cargando…</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td className="px-3 py-3 text-slate-500" colSpan={7}>No hay productos con ese filtro.</td></tr>
                ) : rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">{row.code}</td>
                    <td className="px-3 py-2">{row.name}</td>
                    <td className="px-3 py-2">{row.unit_of_measure}</td>
                    <td className="px-3 py-2">{row.cabys_code || 'Sin CABYS'}</td>
                    <td className="px-3 py-2">{row.tax_scope === 'none' ? 'No aplica' : taxLabel(row.tax_name, row.tax_percentage)}</td>
                    <td className="px-3 py-2">{row.is_active ? 'Activo' : 'Inactivo'}</td>
                    <td className="px-3 py-2 text-right">
                      <button type="button" className="text-sm font-medium text-lime-800 hover:underline" onClick={() => openEdit(row)}>
                        {readOnly ? 'Ver' : 'Editar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
