import FruitInventoryTab from './FruitInventoryTab.jsx';
import BccrUsdReference from '../shared/BccrUsdReference.jsx';

export default function InventoryPage({ user }) {
  return (
    <section className="space-y-4 rounded-2xl border border-white/50 bg-white/90 p-5 text-slate-800 shadow">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-lime-800">Inventario</h3>
          <p className="text-sm text-slate-600">Fruta por tipo, cantidad, cámara y lote.</p>
        </div>
        <BccrUsdReference className="shrink-0 sm:mt-0.5" />
      </header>
      <FruitInventoryTab user={user} />
    </section>
  );
}
