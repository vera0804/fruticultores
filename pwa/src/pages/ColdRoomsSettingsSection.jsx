import { useEffect, useState } from 'react';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  createColdRoom,
  listColdRooms,
  setColdRoomActive,
  updateColdRoom,
} from '../services/coldRooms.js';

const PRIMARY_BUTTON_CLASS =
  'rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60';

export default function ColdRoomsSettingsSection({ user }) {
  const readOnly = !isTenantAdmin(user);
  const [rows, setRows] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function refresh() {
    setLoading(true);
    setError('');
    try {
      const data = await listColdRooms({ active: 'all' });
      setRows(data || []);
    } catch (e) {
      setError(e?.message || 'No se pudieron cargar las cámaras.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, [user?.clientId]);

  function resetForm() {
    setName('');
    setEditingId(null);
    setShowForm(false);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (readOnly) return;
    if (!name.trim()) {
      setError('El nombre de la cámara es obligatorio.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (editingId) await updateColdRoom(editingId, { name: name.trim() });
      else await createColdRoom({ name: name.trim() });
      resetForm();
      await refresh();
    } catch (e2) {
      setError(e2?.message || 'No se pudo guardar la cámara.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(row) {
    if (readOnly) return;
    setSaving(true);
    setError('');
    try {
      await setColdRoomActive(row.id, !row.is_active);
      await refresh();
    } catch (e) {
      setError(e?.message || 'No se pudo cambiar el estado de la cámara.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Cámaras de frío</h3>
          <p className="text-sm text-slate-600">
            Registre las cámaras que tiene la asociación. Puede agregar otra cuando compren una más.
          </p>
        </div>
        {!readOnly ? (
          <button
            type="button"
            onClick={() => {
              if (!showForm) {
                setEditingId(null);
                setName('');
              }
              setShowForm((open) => !open);
            }}
            className={PRIMARY_BUTTON_CLASS}
          >
            {showForm ? 'Ocultar formulario' : 'Nueva cámara'}
          </button>
        ) : null}
      </header>

      {error ? <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

      {showForm && !readOnly ? (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[1fr_auto]">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nombre, por ejemplo Cámara 1"
            maxLength={80}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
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
              <th className="px-3 py-2 font-medium">Nombre</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 text-right font-medium">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={3} className="px-3 py-4 text-center text-slate-500">Cargando...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={3} className="px-3 py-4 text-center text-slate-500">Todavía no hay cámaras.</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="px-3 py-2">{row.name}</td>
                <td className="px-3 py-2">{row.is_active ? 'Activa' : 'Inactiva'}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-2">
                    {!readOnly ? (
                      <>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setEditingId(row.id);
                            setName(row.name || '');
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
                      <span className="text-xs text-slate-400">Solo lectura</span>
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
