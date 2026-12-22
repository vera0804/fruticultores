import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { isTenantAdmin } from '../layouts/dashboardMenuData.js';
import {
  createCaliber,
  createCaliberPeriod,
  deleteCaliber,
  listCaliberCatalog,
  listCaliberPeriods,
  listCalibers,
  preloadCaliberCatalog,
  setCaliberActive,
  updateCaliber,
  updateCaliberPeriod,
} from '../services/calibers.js';
import { listFruitTypes } from '../services/fruitTypes.js';

const DEFAULT_CALIBER_FORM = {
  name: '',
  description: '',
  price_per_kg: '',
};

const CELL_INPUT_CLASS =
  'w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800 disabled:bg-slate-50';

function draftFromRow(row) {
  return {
    name: row?.name || '',
    description: row?.description || '',
    price_per_kg:
      row?.price_per_kg != null && row.price_per_kg !== '' ? String(row.price_per_kg) : '',
  };
}

function foldCaliberName(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function linkedPriceName(name) {
  const key = foldCaliberName(name);
  const pairs = {
    'extra 1 feo': 'rona pequena',
    'rona pequena': 'extra 1 feo',
    segunda: 'rona grande',
    'rona grande': 'segunda',
    morado: 'extra 1',
    'extra 1': 'morado',
  };
  return pairs[key] || null;
}

function samePrice(left, right) {
  const a = String(left ?? '').trim();
  const b = String(right ?? '').trim();
  if (a === b) return true;
  if (!a || !b) return false;
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

function draftsMatch(a, b) {
  if (!a || !b) return false;
  return (
    String(a.name || '').trim() === String(b.name || '').trim()
    && String(a.description || '').trim() === String(b.description || '').trim()
    && samePrice(a.price_per_kg, b.price_per_kg)
  );
}

const DEFAULT_PERIOD_FORM = {
  starts_on: '',
  ends_on: '',
};

function formatDate(iso) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-');
  if (!y || !m || !d) return '';
  return `${d}/${m}/${y}`;
}

function priceUnitCopy(unit) {
  if (unit === 'unit') {
    return {
      short: 'Precio/unidad',
      field: 'Precio por unidad (₡)',
      hint: 'Colones por unidad. Puede quedar vacío.',
      error: 'El precio por unidad debe ser un número mayor o igual a 0, o quedar vacío.',
    };
  }
  if (unit === 'box') {
    return {
      short: 'Precio/caja',
      field: 'Precio por caja (₡)',
      hint: 'Colones por caja. Puede quedar vacío.',
      error: 'El precio por caja debe ser un número mayor o igual a 0, o quedar vacío.',
    };
  }
  return {
    short: 'Precio/kg',
    field: 'Precio por kg (₡)',
    hint: 'Colones por kilogramo. Puede quedar vacío.',
    error: 'El precio por kilogramo debe ser un número mayor o igual a 0, o quedar vacío.',
  };
}

function periodRangeLabel(period) {
  if (!period) return '';
  const start = formatDate(period.starts_on);
  const end = period.ends_on ? formatDate(period.ends_on) : 'Actual';
  return `${start} – ${end}`;
}

export default function CalibersSettingsSection() {
  const { user } = useAuth();
  const readOnly = !isTenantAdmin(user);
  const [fruits, setFruits] = useState([]);
  const [fruitId, setFruitId] = useState(null);
  const [periods, setPeriods] = useState([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState(null);
  const [calibers, setCalibers] = useState([]);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showPeriodForm, setShowPeriodForm] = useState(false);
  const [showCaliberForm, setShowCaliberForm] = useState(false);
  const [loadingPeriods, setLoadingPeriods] = useState(false);
  const [loadingCalibers, setLoadingCalibers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [periodForm, setPeriodForm] = useState(DEFAULT_PERIOD_FORM);
  const [editingPeriodId, setEditingPeriodId] = useState(null);
  const [caliberForm, setCaliberForm] = useState(DEFAULT_CALIBER_FORM);
  const [editingCaliberId, setEditingCaliberId] = useState(null);
  const [catalogNames, setCatalogNames] = useState([]);
  const [missingCatalog, setMissingCatalog] = useState([]);
  const [drafts, setDrafts] = useState({});

  const selectedPeriod = useMemo(
    () => periods.find((period) => period.id === selectedPeriodId) || null,
    [periods, selectedPeriodId]
  );
  const selectedFruit = fruits.find((fruit) => fruit.id === fruitId) || null;
  const priceCopy = priceUnitCopy(selectedFruit?.price_unit);
  const orderedCalibers = useMemo(() => {
    if (!catalogNames.length) return calibers;
    const rank = new Map(catalogNames.map((name, index) => [name.toLowerCase(), index]));
    return [...calibers].sort((a, b) => {
      const left = rank.has(String(a.name || '').trim().toLowerCase())
        ? rank.get(String(a.name || '').trim().toLowerCase())
        : catalogNames.length;
      const right = rank.has(String(b.name || '').trim().toLowerCase())
        ? rank.get(String(b.name || '').trim().toLowerCase())
        : catalogNames.length;
      if (left !== right) return left - right;
      return String(a.name).localeCompare(String(b.name), 'es');
    });
  }, [calibers, catalogNames]);
  const dirtyCount = useMemo(
    () => Object.values(drafts).filter((draft) => (
      draft
      && String(draft.periodId) === String(selectedPeriodId)
      && !draftsMatch(draft, draft.base)
    )).length,
    [drafts, selectedPeriodId]
  );

  async function refreshPeriods(nextFruitId, preferId) {
    if (!nextFruitId) {
      setPeriods([]);
      setSelectedPeriodId(null);
      return;
    }
    setLoadingPeriods(true);
    setError('');
    try {
      const rows = await listCaliberPeriods(nextFruitId);
      const list = Array.isArray(rows) ? rows : [];
      setPeriods(list);
      setSelectedPeriodId((current) => {
        const wanted = preferId === undefined ? current : preferId;
        if (wanted && list.some((period) => period.id === wanted)) return wanted;
        return null;
      });
    } catch (e) {
      setError(e?.message || 'No se pudieron cargar los períodos.');
    } finally {
      setLoadingPeriods(false);
    }
  }

  async function refreshCalibers(periodId = selectedPeriodId) {
    if (!periodId) {
      setCalibers([]);
      return;
    }
    setLoadingCalibers(true);
    setError('');
    try {
      const rows = await listCalibers({
        includeInactive,
        search: searchTerm.trim(),
        periodId,
      });
      setCalibers(rows || []);
    } catch (e) {
      setError(e?.message || 'No se pudieron cargar los calibres.');
    } finally {
      setLoadingCalibers(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    listFruitTypes({ active: 'true', storage_mode: 'calibers' })
      .then((rows) => {
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        setFruits(list);
        const first = list[0]?.id || null;
        setFruitId(first);
        refreshPeriods(first, null);
      })
      .catch((e) => {
        if (!cancelled) setError(e?.message || 'No se pudieron cargar las frutas.');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshCatalog(periodId = selectedPeriodId) {
    if (!periodId || selectedFruit?.is_system !== true) {
      setCatalogNames([]);
      setMissingCatalog([]);
      return;
    }
    try {
      const catalog = await listCaliberCatalog(periodId);
      setCatalogNames(catalog?.names || []);
      setMissingCatalog(catalog?.missing || []);
    } catch (e) {
      setCatalogNames([]);
      setMissingCatalog([]);
    }
  }

  useEffect(() => {
    refreshCalibers(selectedPeriodId);
    refreshCatalog(selectedPeriodId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPeriodId, includeInactive, selectedFruit?.is_system]);

  useEffect(() => {
    const t = setTimeout(() => refreshCalibers(selectedPeriodId), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm]);

  useEffect(() => {
    setDrafts((prev) => {
      const next = {};
      for (const row of calibers) {
        if (selectedPeriodId && String(row.period_id) !== String(selectedPeriodId)) continue;
        const base = draftFromRow(row);
        const existing = prev[row.id];
        if (
          existing
          && String(existing.periodId) === String(selectedPeriodId)
          && !draftsMatch(existing, existing.base)
        ) {
          next[row.id] = { ...existing, base, periodId: selectedPeriodId };
        } else {
          next[row.id] = { ...base, base, periodId: selectedPeriodId };
        }
      }
      for (const [id, draft] of Object.entries(prev)) {
        if (next[id]) continue;
        if (
          draft
          && String(draft.periodId) === String(selectedPeriodId)
          && !draftsMatch(draft, draft.base)
        ) {
          next[id] = draft;
        }
      }
      return next;
    });
  }, [calibers, selectedPeriodId]);

  function openNewPeriod() {
    if (readOnly) return;
    setEditingPeriodId(null);
    setPeriodForm(DEFAULT_PERIOD_FORM);
    setShowPeriodForm(true);
    setShowCaliberForm(false);
    setError('');
  }

  function openEditPeriod(period) {
    if (readOnly) return;
    setEditingPeriodId(period.id);
    setPeriodForm({
      starts_on: String(period.starts_on || '').slice(0, 10),
      ends_on: period.ends_on ? String(period.ends_on).slice(0, 10) : '',
    });
    setShowPeriodForm(true);
    setShowCaliberForm(false);
    setError('');
  }

  function validatePeriod() {
    if (!periodForm.starts_on) return 'La fecha de inicio es obligatoria.';
    if (periodForm.ends_on && periodForm.ends_on < periodForm.starts_on) {
      return 'La fecha de vencimiento no puede ser anterior a la fecha de inicio.';
    }
    return null;
  }

  async function handlePeriodSubmit(e) {
    e.preventDefault();
    if (readOnly) return;
    const validation = validatePeriod();
    if (validation) {
      setError(validation);
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (!fruitId) {
        setError('Seleccione la fruta.');
        setSaving(false);
        return;
      }
      const payload = {
        fruit_type_id: fruitId,
        starts_on: periodForm.starts_on,
        ends_on: periodForm.ends_on || null,
      };
      const saved = editingPeriodId
        ? await updateCaliberPeriod(editingPeriodId, payload)
        : await createCaliberPeriod(payload);
      setShowPeriodForm(false);
      setEditingPeriodId(null);
      setPeriodForm(DEFAULT_PERIOD_FORM);
      await refreshPeriods(fruitId, saved?.id || editingPeriodId);
    } catch (e2) {
      setError(e2?.message || 'No se pudo guardar el período.');
    } finally {
      setSaving(false);
    }
  }

  function openCalibers(period) {
    setSelectedPeriodId(period.id);
    setShowCaliberForm(false);
    setEditingCaliberId(null);
    setCaliberForm(DEFAULT_CALIBER_FORM);
    setError('');
  }

  function validateCaliber() {
    if (!selectedPeriodId) return 'Primero elija o cree un período.';
    if (!String(caliberForm.name || '').trim()) return 'El nombre del calibre es obligatorio.';
    if (String(caliberForm.name || '').trim().length > 50) return 'El nombre no puede superar 50 caracteres.';
    if (String(caliberForm.price_per_kg || '').trim()) {
      const price = Number(caliberForm.price_per_kg);
      if (!Number.isFinite(price) || price < 0) {
        return priceCopy.error;
      }
    }
    return null;
  }

  async function handleCaliberSubmit(e) {
    e.preventDefault();
    if (readOnly) return;
    const validation = validateCaliber();
    if (validation) {
      setError(validation);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: caliberForm.name.trim(),
        description: caliberForm.description.trim() || null,
        price_per_kg: String(caliberForm.price_per_kg || '').trim() === '' ? null : Number(caliberForm.price_per_kg),
        period_id: selectedPeriodId,
      };
      if (editingCaliberId) {
        await updateCaliber(editingCaliberId, payload);
      } else {
        await createCaliber(payload);
      }
      setCaliberForm(DEFAULT_CALIBER_FORM);
      setEditingCaliberId(null);
      setShowCaliberForm(false);
      await refreshCalibers(selectedPeriodId);
      await refreshCatalog(selectedPeriodId);
      await refreshPeriods(fruitId, selectedPeriodId);
    } catch (e2) {
      setError(e2?.message || 'No se pudo guardar el calibre.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePreloadCatalog() {
    if (readOnly) return;
    if (!selectedPeriodId) return;
    setSaving(true);
    setError('');
    try {
      await preloadCaliberCatalog(selectedPeriodId);
      await refreshCalibers(selectedPeriodId);
      await refreshCatalog(selectedPeriodId);
      await refreshPeriods(fruitId, selectedPeriodId);
    } catch (e) {
      setError(e?.message || 'No se pudo cargar el catálogo.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCaliber(row) {
    if (readOnly) return;
    if (!window.confirm(`¿Quitar ${row.name} de este período?`)) return;
    setSaving(true);
    setError('');
    try {
      await deleteCaliber(row.id);
      await refreshCalibers(selectedPeriodId);
      await refreshCatalog(selectedPeriodId);
      await refreshPeriods(fruitId, selectedPeriodId);
    } catch (e) {
      setError(e?.message || 'No se pudo quitar el calibre.');
    } finally {
      setSaving(false);
    }
  }

  function useSuggestedName(name) {
    setEditingCaliberId(null);
    setShowCaliberForm(true);
    setCaliberForm({ ...DEFAULT_CALIBER_FORM, name });
    setError('');
  }

  async function handleToggleActive(row) {
    if (readOnly) return;
    setSaving(true);
    setError('');
    try {
      await setCaliberActive(row.id, !row.is_active);
      await refreshCalibers(selectedPeriodId);
    } catch (e) {
      setError(e?.message || 'No se pudo actualizar el estado del calibre.');
    } finally {
      setSaving(false);
    }
  }

  function setDraftField(id, field, value) {
    setDrafts((prev) => {
      const current = prev[id] || (() => {
        const row = calibers.find((item) => item.id === id);
        const base = draftFromRow(row);
        return { ...base, base, periodId: selectedPeriodId };
      })();
      const next = {
        ...prev,
        [id]: { ...current, [field]: value },
      };
      if (field === 'price_per_kg') {
        const row = calibers.find((item) => item.id === id);
        const pairName = linkedPriceName(row?.name || current.name);
        const pair = pairName
          ? calibers.find((item) => foldCaliberName(item.name) === pairName && String(item.period_id) === String(selectedPeriodId))
          : null;
        if (pair) {
          const pairCurrent = next[pair.id] || (() => {
            const base = draftFromRow(pair);
            return { ...base, base, periodId: selectedPeriodId };
          })();
          next[pair.id] = { ...pairCurrent, price_per_kg: value };
        }
      }
      return next;
    });
  }

  async function handleSaveDrafts() {
    if (readOnly) return;
    const orderedIds = orderedCalibers.map((row) => String(row.id));
    const pending = Object.entries(drafts)
      .filter(([, draft]) => (
        draft
        && String(draft.periodId) === String(selectedPeriodId)
        && !draftsMatch(draft, draft.base)
      ))
      .sort(([a], [b]) => {
        const ia = orderedIds.indexOf(String(a));
        const ib = orderedIds.indexOf(String(b));
        if (ia === -1 && ib === -1) return 0;
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      });
    if (!pending.length) return;

    for (const [, draft] of pending) {
      const label = String(draft.name || draft.base?.name || '').trim() || 'calibre';
      if (!String(draft.name || '').trim()) {
        setError(`El nombre de ${label} es obligatorio.`);
        return;
      }
      if (String(draft.name).trim().length > 50) {
        setError(`El nombre de ${label} no puede superar 50 caracteres.`);
        return;
      }
      if (String(draft.description || '').trim().length > 1000) {
        setError(`La descripción de ${label} no puede superar 1000 caracteres.`);
        return;
      }
      const priceText = String(draft.price_per_kg ?? '').trim();
      if (priceText) {
        const price = Number(priceText);
        if (!Number.isFinite(price) || price < 0) {
          setError(priceCopy.error);
          return;
        }
      }
    }

    setSaving(true);
    setError('');
    let saveError = '';
    try {
      for (const [id, draft] of pending) {
        const priceText = String(draft.price_per_kg ?? '').trim();
        await updateCaliber(id, {
          name: draft.name.trim(),
          description: draft.description.trim() || null,
          price_per_kg: priceText === '' ? null : Number(priceText),
        });
      }
    } catch (e) {
      saveError = e?.message || 'No se pudieron guardar los calibres.';
    }
    try {
      await refreshCalibers(selectedPeriodId);
      await refreshCatalog(selectedPeriodId);
      await refreshPeriods(fruitId, selectedPeriodId);
    } catch (e2) {
      if (!saveError) saveError = e2?.message || 'No se pudieron recargar los calibres.';
    }
    if (saveError) setError(saveError);
    setSaving(false);
  }

  return (
    <section className="mt-5 space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="space-y-3">
        <div>
          <h3 className="text-base font-semibold text-lime-800">Calibres</h3>
          <p className="text-sm text-slate-600">
            Cada fruta que se clasifica por calibres tiene sus propios períodos. Las fechas no se superponen dentro de esa fruta.
          </p>
        </div>
        {fruits.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {fruits.map((fruit) => {
              const selected = fruit.id === fruitId;
              return (
                <button
                  key={fruit.id}
                  type="button"
                  onClick={() => {
                    if (fruit.id === fruitId) return;
                    setFruitId(fruit.id);
                    setShowPeriodForm(false);
                    setShowCaliberForm(false);
                    setEditingPeriodId(null);
                    setEditingCaliberId(null);
                    setCalibers([]);
                    refreshPeriods(fruit.id, null);
                  }}
                  className={selected
                    ? 'rounded-lg bg-lime-700 px-3 py-1.5 text-sm font-semibold text-white'
                    : 'rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-sm font-medium text-lime-800 hover:bg-lime-50'}
                >
                  {fruit.name}
                </button>
              );
            })}
          </div>
        ) : null}
      </header>

      {error ? (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-slate-800">Períodos</h4>
        {!readOnly ? (
          <button
            type="button"
            onClick={openNewPeriod}
            disabled={saving}
            className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            Nuevo período
          </button>
        ) : null}
      </div>

      {showPeriodForm ? (
        <form
          onSubmit={handlePeriodSubmit}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
        >
          <label className="text-sm">
            <span className="mb-1 block font-medium">Fecha de inicio *</span>
            <input
              type="date"
              value={periodForm.starts_on}
              onChange={(e) => setPeriodForm((prev) => ({ ...prev, starts_on: e.target.value }))}
              disabled={saving}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">Fecha de vencimiento</span>
            <input
              type="date"
              value={periodForm.ends_on}
              onChange={(e) => setPeriodForm((prev) => ({ ...prev, ends_on: e.target.value }))}
              disabled={saving}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            />
            <span className="mt-1 block text-xs text-slate-600">
              Déjela vacía solo si este es el período actual. No puede haber dos períodos abiertos.
            </span>
          </label>
          <div className="flex items-center gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {saving ? 'Guardando...' : editingPeriodId ? 'Guardar período' : 'Crear período'}
            </button>
            <button
              type="button"
              onClick={() => setShowPeriodForm(false)}
              disabled={saving}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-left text-slate-700">
            <tr>
              <th className="px-3 py-2 font-semibold">Inicio</th>
              <th className="px-3 py-2 font-semibold">Vencimiento</th>
              <th className="px-3 py-2 font-semibold">Calibres</th>
              <th className="px-3 py-2 text-right font-semibold">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loadingPeriods ? (
              <tr>
                <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                  Cargando períodos...
                </td>
              </tr>
            ) : periods.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                  No hay períodos. Cree uno para poder definir calibres.
                </td>
              </tr>
            ) : (
              periods.map((period) => (
                <tr
                  key={period.id}
                  className={`border-t border-slate-100 ${
                    period.id === selectedPeriodId ? 'bg-lime-50' : ''
                  }`}
                >
                  <td className="px-3 py-2">{formatDate(period.starts_on)}</td>
                  <td className="px-3 py-2">
                    {period.ends_on ? (
                      formatDate(period.ends_on)
                    ) : (
                      <span className="rounded-full bg-lime-100 px-2 py-0.5 text-xs font-semibold text-lime-800">
                        Actual
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">{period.caliber_count ?? 0}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openCalibers(period)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
                      >
                        Calibres
                      </button>
                      {!readOnly ? (
                        <button
                          type="button"
                          onClick={() => openEditPeriod(period)}
                          disabled={saving}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60"
                        >
                          Editar fechas
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selectedPeriod ? (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h4 className="text-sm font-semibold text-slate-800">
                Calibres del período {periodRangeLabel(selectedPeriod)}
              </h4>
              <p className="text-xs text-slate-600">
                {selectedFruit?.is_system
                  ? 'Escriba el precio y la descripción en la tabla y pulse Guardar cambios. Roña pequeña queda con el precio de Extra 1 feo, Roña grande con el de Segunda y Extra 1 con el de Morado. Quite los que no usará en este período. Si quiere devolver uno, elíjalo entre los sugeridos.'
                  : 'Escriba el precio y la descripción en la tabla y pulse Guardar cambios. Estos calibres aplican solo dentro de esas fechas.'}
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:items-end">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={includeInactive}
                  onChange={(e) => setIncludeInactive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                Incluir inactivos
              </label>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filtrar por nombre o descripción"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-80"
              />
            </div>
          </div>

          {!readOnly ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingCaliberId(null);
                setCaliberForm(DEFAULT_CALIBER_FORM);
                setShowCaliberForm((open) => !open);
              }}
              disabled={saving}
              className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {showCaliberForm ? 'Ocultar formulario' : 'Agregar calibre'}
            </button>
            <button
              type="button"
              onClick={handleSaveDrafts}
              disabled={saving || dirtyCount === 0}
              className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {saving ? 'Guardando...' : dirtyCount > 0 ? `Guardar cambios (${dirtyCount})` : 'Guardar cambios'}
            </button>
            {selectedFruit?.is_system && missingCatalog.length > 0 ? (
              <button
                type="button"
                onClick={handlePreloadCatalog}
                disabled={saving}
                className="rounded-lg border border-lime-700 bg-white px-4 py-2 text-sm font-medium text-lime-800 disabled:opacity-60"
              >
                Cargar catálogo
              </button>
            ) : null}
          </div>
          ) : null}

          {showCaliberForm ? (
            <form
              onSubmit={handleCaliberSubmit}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:grid-cols-2"
            >
              <label className="text-sm lg:col-span-2">
                <span className="mb-1 block font-medium">Nombre *</span>
                <input
                  value={caliberForm.name}
                  onChange={(e) => setCaliberForm((prev) => ({ ...prev, name: e.target.value }))}
                  disabled={saving}
                  maxLength={50}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
                {!editingCaliberId && missingCatalog.length > 0 ? (
                  <span className="mt-2 flex flex-wrap gap-2">
                    {missingCatalog.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => useSuggestedName(name)}
                        className={`rounded-full border px-3 py-1 text-xs ${
                          caliberForm.name === name
                            ? 'border-lime-700 bg-lime-700 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-lime-50'
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </span>
                ) : null}
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-medium">{priceCopy.field}</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={caliberForm.price_per_kg}
                  onChange={(e) => setCaliberForm((prev) => ({ ...prev, price_per_kg: e.target.value }))}
                  disabled={saving}
                  placeholder="Opcional"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
                <span className="mt-1 block text-xs text-slate-600">{priceCopy.hint}</span>
              </label>
              <label className="text-sm lg:col-span-2">
                <span className="mb-1 block font-medium">Descripción</span>
                <textarea
                  value={caliberForm.description}
                  onChange={(e) => setCaliberForm((prev) => ({ ...prev, description: e.target.value }))}
                  disabled={saving}
                  rows={3}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
              <div className="flex items-center gap-2 lg:col-span-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : editingCaliberId ? 'Guardar cambios' : 'Crear calibre'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCaliberForm(false);
                    setEditingCaliberId(null);
                    setCaliberForm(DEFAULT_CALIBER_FORM);
                  }}
                  disabled={saving}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700 disabled:opacity-60"
                >
                  Cancelar
                </button>
              </div>
            </form>
          ) : null}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-left text-slate-700">
                <tr>
                  <th className="px-3 py-2 font-semibold">Nombre</th>
                  <th className="px-3 py-2 font-semibold">Descripción</th>
                  <th className="px-3 py-2 font-semibold">{priceCopy.short}</th>
                  <th className="px-3 py-2 font-semibold">Estado</th>
                  <th className="px-3 py-2 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loadingCalibers ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                      Cargando...
                    </td>
                  </tr>
                ) : calibers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                      Este período no tiene calibres.
                    </td>
                  </tr>
                ) : (
                  orderedCalibers.map((row) => {
                    const draft = drafts[row.id] || {
                      ...draftFromRow(row),
                      base: draftFromRow(row),
                      periodId: selectedPeriodId,
                    };
                    const dirty = !draftsMatch(draft, draft.base);
                    return (
                      <tr key={row.id} className={`border-t border-slate-100 ${dirty ? 'bg-amber-50' : ''}`}>
                        <td className="min-w-[10rem] px-3 py-2">
                          <input
                            value={draft.name}
                            onChange={(e) => setDraftField(row.id, 'name', e.target.value)}
                            disabled={saving || readOnly}
                            maxLength={50}
                            aria-label={`Nombre de ${row.name}`}
                            className={CELL_INPUT_CLASS}
                          />
                        </td>
                        <td className="min-w-[12rem] px-3 py-2">
                          <input
                            value={draft.description}
                            onChange={(e) => setDraftField(row.id, 'description', e.target.value)}
                            disabled={saving || readOnly}
                            maxLength={1000}
                            placeholder="Opcional"
                            aria-label={`Descripción de ${row.name}`}
                            className={CELL_INPUT_CLASS}
                          />
                        </td>
                        <td className="w-36 px-3 py-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={draft.price_per_kg}
                            onChange={(e) => setDraftField(row.id, 'price_per_kg', e.target.value)}
                            disabled={saving || readOnly}
                            placeholder="Opcional"
                            aria-label={`${priceCopy.short} de ${row.name}`}
                            className={CELL_INPUT_CLASS}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                              row.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {row.is_active ? 'Activo' : 'Inactivo'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {!readOnly ? (
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleActive(row)}
                              disabled={saving}
                              className="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                            >
                              {row.is_active ? 'Inactivar' : 'Activar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCaliber(row)}
                              disabled={saving}
                              className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-60"
                            >
                              Quitar
                            </button>
                          </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {orderedCalibers.length > 0 && !readOnly ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleSaveDrafts}
                disabled={saving || dirtyCount === 0}
                className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {saving ? 'Guardando...' : dirtyCount > 0 ? `Guardar cambios (${dirtyCount})` : 'Guardar cambios'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
