import { useEffect, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  createFruitType,
  listFruitTypes,
  setFruitTypeActive,
  updateFruitType,
} from '../services/fruitTypes.js';

const PRIMARY_BUTTON_CLASS =
  'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';

const INPUT_CLASS = 'rounded-lg border border-slate-300 px-3 py-2 text-sm';

function modeLabel(mode) {
  if (mode === 'kilos') return 'Por kilogramos';
  if (mode === 'units') return 'Por unidades';
  if (mode === 'boxes') return 'Por cajas';
  return 'Por calibres';
}

function priceUnitLabel(unit) {
  if (unit === 'unit') return 'Por unidad';
  if (unit === 'box') return 'Por caja';
  return 'Por kg';
}

export default function FruitTypesSettingsSection({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [modeLocked, setModeLocked] = useState(false);
  const [name, setName] = useState('');
  const [storageMode, setStorageMode] = useState('calibers');
  const [priceUnit, setPriceUnit] = useState('kg');
  const [priceLocked, setPriceLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function refresh() {
    setLoading(true);
    setError('');
    try {
      const data = await listFruitTypes({ active: 'all' });
      setRows(data || []);
    } catch (e) {
      setError(e?.message || 'No se pudieron cargar las frutas.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, [user?.clientId]);

  function resetForm() {
    setName('');
    setStorageMode('calibers');
    setPriceUnit('kg');
    setEditingId(null);
    setModeLocked(false);
    setPriceLocked(false);
    setShowForm(false);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (readOnly) return;
    if (!name.trim()) {
      setError('El nombre de la fruta es obligatorio.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = { name: name.trim(), storage_mode: storageMode, price_unit: priceUnit };
      if (editingId) await updateFruitType(editingId, payload);
      else await createFruitType(payload);
      resetForm();
      await refresh();
    } catch (e2) {
      setError(e2?.message || 'No se pudo guardar la fruta.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(row) {
    if (readOnly || row.is_system) return;
    setSaving(true);
    setError('');
    try {
      await setFruitTypeActive(row.id, !row.is_active);
      await refresh();
    } catch (e) {
      setError(e?.message || 'No se pudo cambiar el estado de la fruta.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Tipos de fruta</h3>
          <p className="text-sm text-slate-600">
            Indique si se clasifica por calibres o si se guarda por kilogramos, unidades o cajas, y cómo se cobra.
          </p>
        </div>
        {!readOnly ? (
          <button
            type="button"
            onClick={() => {
              if (!showForm) resetForm();
              setShowForm((open) => !open);
            }}
            className={PRIMARY_BUTTON_CLASS}
          >
            {showForm ? 'Ocultar formulario' : 'Nueva fruta'}
          </button>
        ) : null}
      </header>

      {error ? <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      {showForm && !readOnly ? (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-3 md:grid-cols-3">
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Nombre</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Por ejemplo Limón"
              maxLength={80}
              className={`${INPUT_CLASS} w-full`}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Cómo se guarda</span>
            <select
              value={storageMode}
              onChange={(e) => setStorageMode(e.target.value)}
              disabled={modeLocked}
              className={`${INPUT_CLASS} w-full disabled:bg-slate-50`}
            >
              <option value="calibers">Se clasifica por calibres</option>
              <option value="kilos">Se guarda por kilogramos</option>
              <option value="units">Se guarda por unidades</option>
              <option value="boxes">Se guarda por cajas</option>
            </select>
            {modeLocked ? (
              <span className="mt-1 block text-xs text-slate-500">El modo no cambia porque ya tiene lotes o calibres.</span>
            ) : null}
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Precio</span>
            <select
              value={priceUnit}
              onChange={(e) => setPriceUnit(e.target.value)}
              disabled={priceLocked}
              className={`${INPUT_CLASS} w-full disabled:bg-slate-50`}
            >
              <option value="kg">Por kilogramo</option>
              <option value="unit">Por unidad</option>
              <option value="box">Por caja</option>
            </select>
            {priceLocked ? (
              <span className="mt-1 block text-xs text-slate-500">La unidad no cambia porque ya hay precios guardados.</span>
            ) : null}
          </label>
          <div className="flex gap-2 md:col-span-3">
            <button type="submit" disabled={saving} className={PRIMARY_BUTTON_CLASS}>
              {saving ? 'Guardando...' : editingId ? 'Guardar' : 'Crear'}
            </button>
            <button type="button" onClick={resetForm} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Fruta</th>
              <th className="px-3 py-2 font-medium">Modo</th>
              <th className="px-3 py-2 font-medium">Precio</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 text-right font-medium">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">Cargando...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">Todavía no hay frutas.</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="px-3 py-2">{row.name}</td>
                <td className="px-3 py-2">{modeLabel(row.storage_mode)}</td>
                <td className="px-3 py-2">{priceUnitLabel(row.price_unit)}</td>
                <td className="px-3 py-2">{row.is_active ? 'Activa' : 'Inactiva'}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-2">
                    {!readOnly && !row.is_system ? (
                      <>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setEditingId(row.id);
                            setName(row.name || '');
                            setStorageMode(row.storage_mode || 'calibers');
                            setPriceUnit(row.price_unit || 'kg');
                            setModeLocked(row.mode_locked === true);
                            setPriceLocked(row.price_locked === true);
                            setShowForm(true);
                          }}
                          className="rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-60"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => toggleActive(row)}
                          className={`rounded px-2 py-1 text-xs font-semibold disabled:opacity-60 ${
                            row.is_active
                              ? 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                              : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                          }`}
                        >
                          {row.is_active ? 'Inactivar' : 'Activar'}
                        </button>
                      </>
                    ) : (
                      <span className="text-xs text-slate-400">{row.is_system ? 'Fruta base' : 'Solo lectura'}</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
