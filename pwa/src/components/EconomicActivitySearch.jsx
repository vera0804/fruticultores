import { useEffect, useRef, useState } from 'react';
import { searchEconomicActivities } from '../services/products.js';

export default function EconomicActivitySearch({
  code = '',
  name = '',
  onSelect,
  disabled = false,
  inputClassName = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm',
}) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState([]);
  const [empty, setEmpty] = useState(false);
  const [pickedName, setPickedName] = useState(name || '');
  const timer = useRef(null);
  const request = useRef(0);

  useEffect(() => {
    if (name) setPickedName(name);
    else if (!code) setPickedName('');
  }, [code, name]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function onChange(value) {
    setQuery(value);
    clearTimeout(timer.current);
    const text = value.trim();
    if (text.length < 2) {
      setHits([]);
      setEmpty(false);
      return;
    }
    timer.current = setTimeout(async () => {
      const id = request.current + 1;
      request.current = id;
      try {
        const rows = await searchEconomicActivities(text);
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
  }

  function choose(hit) {
    setPickedName(hit.name || '');
    setQuery('');
    setHits([]);
    setEmpty(false);
    onSelect({ code: hit.code || '', name: hit.name || '' });
  }

  function clear() {
    setPickedName('');
    setQuery('');
    setHits([]);
    setEmpty(false);
    onSelect({ code: '', name: '' });
  }

  const shownName = pickedName || name;
  const atvDiffers = (hit) => {
    const official = String(hit.name || '').trim().toLocaleLowerCase('es-CR');
    const atv = String(hit.atv_name || '').trim().toLocaleLowerCase('es-CR');
    return Boolean(atv) && atv !== official;
  };

  return (
    <div>
      {code ? (
        <p className="mb-2 text-sm text-slate-800">
          <span className="font-medium">{code}</span>
          {shownName ? ` · ${shownName}` : ''}
          <button
            type="button"
            onClick={clear}
            disabled={disabled}
            className="ml-2 text-xs font-semibold text-lime-800 disabled:opacity-50"
          >
            Quitar
          </button>
        </p>
      ) : null}
      <input
        value={query}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        placeholder="Busque por código o nombre"
        className={inputClassName}
      />
      <span className="mt-1 block text-xs text-slate-500">
        Escriba al menos 2 letras o el código, por ejemplo fruta o 0122.9.
      </span>
      {hits.length ? (
        <div className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white">
          {hits.map((hit) => (
            <button
              key={hit.id}
              type="button"
              onClick={() => choose(hit)}
              className="block w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-lime-50"
            >
              <span className="font-medium">{hit.code}</span>
              {hit.name ? ` · ${hit.name}` : ''}
              {atvDiffers(hit) ? <span className="mt-0.5 block text-xs text-slate-500">{hit.atv_name}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {empty ? <p className="mt-1 text-xs text-slate-500">No hay actividades con ese texto.</p> : null}
    </div>
  );
}
