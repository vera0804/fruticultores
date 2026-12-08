const BUTTON_CLASS =
  'rounded-lg border border-lime-700 bg-white px-3 py-1.5 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-50';

export default function ListPager({ page, pageSize, total, onPage }) {
  const count = Number(total) || 0;
  const size = Number(pageSize) || 1;
  if (count <= size) return null;
  const pages = Math.ceil(count / size);
  const current = Math.min(Math.max(Number(page) || 0, 0), pages - 1);
  const from = current * size + 1;
  const to = Math.min(count, (current + 1) * size);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm text-slate-600">
      <span>
        {from}–{to} de {count}
      </span>
      <div className="flex gap-2">
        <button type="button" className={BUTTON_CLASS} disabled={current <= 0} onClick={() => onPage(current - 1)}>
          Anterior
        </button>
        <button
          type="button"
          className={BUTTON_CLASS}
          disabled={current + 1 >= pages}
          onClick={() => onPage(current + 1)}
        >
          Siguiente
        </button>
      </div>
    </div>
  );
}
