import { useState } from 'react';

export default function ExportExcelButton({
  onExport,
  disabled = false,
  label = 'Exportar Excel',
  className = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-60',
}) {
  const [busy, setBusy] = useState(false);

  async function handleClick() {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await onExport();
    } catch (e) {
      window.alert(e?.message || 'No se pudo exportar a Excel.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" onClick={handleClick} disabled={disabled || busy} className={className}>
      {busy ? 'Exportando…' : label}
    </button>
  );
}
