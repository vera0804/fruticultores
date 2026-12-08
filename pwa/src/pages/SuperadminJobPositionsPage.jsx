import { useCallback, useEffect, useState } from 'react';
import SuperadminShell from '../layouts/SuperadminShell.jsx';
import {
  createSuperadminJobPosition,
  fetchSuperadminJobPositions,
  setSuperadminJobPositionActive,
  updateSuperadminJobPosition,
} from '../services/superadminApi.js';

const EMPTY_FORM = { name: '', sort_order: '' };

export default function SuperadminJobPositionsPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRows(await fetchSuperadminJobPositions());
    } catch (e) {
      setError(e?.message || 'No se pudieron cargar los puestos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalError('');
    setShowModal(true);
  }

  function openEdit(row) {
    setEditingId(row.id);
    setForm({ name: row.name || '', sort_order: row.sort_order ?? '' });
    setModalError('');
    setShowModal(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) {
      setModalError('El nombre del puesto es obligatorio.');
      return;
    }
    const payload = { name };
    if (String(form.sort_order).trim() !== '') payload.sort_order = Number(form.sort_order);
    setSaving(true);
    setModalError('');
    try {
      if (editingId) await updateSuperadminJobPosition(editingId, payload);
      else await createSuperadminJobPosition(payload);
      setShowModal(false);
      await load();
    } catch (err) {
      setModalError(err?.message || 'No se pudo guardar el puesto.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(row) {
    const action = row.is_active ? 'inactivar' : 'activar';
    if (!window.confirm(`¿Deseas ${action} este puesto?`)) return;
    setSaving(true);
    setError('');
    try {
      await setSuperadminJobPositionActive(row.id, !row.is_active);
      await load();
    } catch (err) {
      setError(err?.message || 'No se pudo actualizar el puesto.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SuperadminShell
      title="Posiciones de trabajo"
      subtitle="Catálogo de puestos para todas las organizaciones. Un puesto inactivo deja de ofrecerse en fichas nuevas."
    >
      <section className="space-y-4 rounded-2xl bg-white p-5 shadow">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-lime-900">Puestos</h2>
          <button
            type="button"
            onClick={openCreate}
            disabled={saving}
            className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60"
          >
            Crear puesto
          </button>
        </div>
        {error ? (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>
        ) : null}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="px-3 py-2 text-left">Orden</th>
                <th className="px-3 py-2 text-left">Puesto</th>
                <th className="px-3 py-2 text-left">Estado</th>
                <th className="px-3 py-2 text-left">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                    Cargando puestos...
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-200">
                    <td className="px-3 py-2">{row.sort_order}</td>
                    <td className="px-3 py-2 font-medium">{row.name}</td>
                    <td className="px-3 py-2">{row.is_active ? 'Activo' : 'Inactivo'}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          disabled={saving}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleActive(row)}
                          disabled={saving}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          {row.is_active ? 'Inactivar' : 'Activar'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <form onSubmit={handleSubmit} className="w-full max-w-md space-y-3 rounded-xl bg-white p-4 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-800">{editingId ? 'Editar puesto' : 'Crear puesto'}</h3>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Nombre *</span>
              <input
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Orden</span>
              <input
                inputMode="numeric"
                value={form.sort_order}
                onChange={(e) => setForm((prev) => ({ ...prev, sort_order: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            {modalError ? (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{modalError}</p>
            ) : null}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-800 disabled:opacity-60"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                disabled={saving}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm"
              >
                Cancelar
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </SuperadminShell>
  );
}
