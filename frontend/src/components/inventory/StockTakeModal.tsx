/**
 * StoreHub Physical Stock Take / Cycle Count Worksheet
 * Allows supervisors to count physical inventory on shelves, inspect variance against system stock,
 * and reconcile inventory with an audited adjustment log.
 */

import { useState, useMemo } from 'react';
import type { Product } from '../../types/product';
import { setProductStock } from '../../db/productRepository';
import { useAuthStore } from '../../features/security/authStore';
import { showToast } from '../../utils/uiFeedback';
import { formatCurrency } from '../../utils/currency';
import { ProductImage } from '../common/ProductImage';

interface StockTakeModalProps {
  products: Product[];
  departmentName: string;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export function StockTakeModal({
  products,
  departmentName,
  onClose,
  onSuccess,
}: StockTakeModalProps) {
  const { currentStaff } = useAuthStore();
  // Map of productId -> counted stock string
  const [counts, setCounts] = useState<Record<number, string>>(() => {
    const initial: Record<number, string> = {};
    for (const p of products) {
      initial[p.id] = String(p.current_stock ?? 0);
    }
    return initial;
  });

  const [searchFilter, setSearchFilter] = useState('');
  const [onlyDiscrepancies, setOnlyDiscrepancies] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Filtered list
  const filteredProducts = useMemo(() => {
    return products.filter(p => {
      if (searchFilter) {
        const query = searchFilter.toLowerCase();
        const matchesName = (p.name || '').toLowerCase().includes(query);
        const matchesSku = (p.sku || '').toLowerCase().includes(query);
        if (!matchesName && !matchesSku) return false;
      }
      if (onlyDiscrepancies) {
        const counted = parseFloat(counts[p.id] ?? String(p.current_stock ?? 0)) || 0;
        const system = Number(p.current_stock) || 0;
        if (Math.abs(counted - system) < 0.001) return false;
      }
      return true;
    });
  }, [products, searchFilter, onlyDiscrepancies, counts]);

  // Aggregate metrics
  const stats = useMemo(() => {
    let balancedCount = 0;
    let shortageCount = 0;
    let overageCount = 0;
    let netVarianceCost = 0;

    for (const p of products) {
      const system = Number(p.current_stock) || 0;
      const counted = parseFloat(counts[p.id] ?? String(system)) || 0;
      const variance = counted - system;
      const unitCost = Number(p.cost_price) || 0;

      if (Math.abs(variance) < 0.001) {
        balancedCount++;
      } else if (variance < 0) {
        shortageCount++;
        netVarianceCost += variance * unitCost;
      } else {
        overageCount++;
        netVarianceCost += variance * unitCost;
      }
    }

    return {
      total: products.length,
      balancedCount,
      shortageCount,
      overageCount,
      netVarianceCost,
    };
  }, [products, counts]);

  const handleCountChange = (productId: number, val: string) => {
    setCounts(prev => ({ ...prev, [productId]: val }));
  };

  const handleApplyReconcile = async () => {
    setSubmitting(true);
    let updatedItemsCount = 0;

    try {
      for (const p of products) {
        const system = Number(p.current_stock) || 0;
        const isWeight = (p as any).sell_by_weight || p.unit === 'kg';
        const rawVal = counts[p.id] ?? String(system);
        const counted = isWeight ? parseFloat(rawVal) || 0 : parseInt(rawVal, 10) || 0;
        const variance = Math.round((counted - system) * 100) / 100;

        if (Math.abs(variance) >= 0.01) {
          const reason = `Stock Take Cycle Count • Counted ${counted} (Variance: ${variance > 0 ? `+${variance}` : variance}) • Audited by ${currentStaff.name}`;
          await setProductStock(p.id, Math.max(0, counted), reason);
          updatedItemsCount++;
        }
      }

      onSuccess(`Stock Take completed: ${updatedItemsCount} item(s) reconciled and audited.`);
      onClose();
    } catch (err) {
      console.error('Stock take reconciliation failed:', err);
      showToast('Failed to reconcile stock take.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-xs animate-fade-in select-none">
      <div className="bg-surface-900 border border-surface-750 rounded-2xl sm:rounded-3xl max-w-4xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden animate-scale-up">
        
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-surface-800 bg-surface-950/70 flex items-center justify-between shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-surface-800 border border-surface-700/60 flex items-center justify-center text-primary-400">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
              </div>
              <h2 className="text-base sm:text-lg font-black text-surface-100">
                StoreHub Physical Stock Take
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-primary-600/20 text-primary-300 border border-primary-500/40 text-[10px] font-bold uppercase">
                {departmentName}
              </span>
            </div>
            <p className="text-xs text-surface-400 mt-0.5">
              Input physical shelf counts to detect inventory shrinkage and reconcile variances.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-surface-100 flex items-center justify-center text-sm cursor-pointer transition-colors"
            aria-label="Close"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Live Variance KPI Ribbon */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 sm:p-4 bg-surface-950/40 border-b border-surface-800/80 text-xs shrink-0">
          <div className="p-2 rounded-xl bg-surface-900 border border-surface-800">
            <span className="text-surface-400 text-[10px] uppercase font-bold block">Total Items</span>
            <span className="text-sm font-black text-surface-100 font-mono">{stats.total} Products</span>
          </div>
          <div className="p-2 rounded-xl bg-surface-900 border border-surface-800">
            <span className="text-surface-400 text-[10px] uppercase font-bold block">Balanced (0 Variance)</span>
            <span className="text-sm font-black text-emerald-400 font-mono">{stats.balancedCount} Items</span>
          </div>
          <div className="p-2 rounded-xl bg-surface-900 border border-surface-800">
            <span className="text-surface-400 text-[10px] uppercase font-bold block">Shortages (Deficit)</span>
            <span className="text-sm font-black text-rose-400 font-mono">{stats.shortageCount} Items</span>
          </div>
          <div className="p-2 rounded-xl bg-surface-900 border border-surface-800">
            <span className="text-surface-400 text-[10px] uppercase font-bold block">Net Variance Impact</span>
            <span className={`text-sm font-black font-mono ${
              stats.netVarianceCost === 0 ? 'text-surface-300' : stats.netVarianceCost > 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}>
              {stats.netVarianceCost === 0
                ? '₱0.00'
                : stats.netVarianceCost > 0
                ? `+${formatCurrency(stats.netVarianceCost)}`
                : `-${formatCurrency(Math.abs(stats.netVarianceCost))}`}
            </span>
          </div>
        </div>

        {/* Controls: Search & Filter */}
        <div className="p-3 border-b border-surface-800/80 flex items-center justify-between gap-2 shrink-0">
          <input
            type="text"
            value={searchFilter}
            onChange={e => setSearchFilter(e.target.value)}
            placeholder="Filter item name or SKU..."
            className="w-full max-w-xs px-3 py-1.5 rounded-xl bg-surface-950 border border-surface-800 text-xs text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-surface-300 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyDiscrepancies}
              onChange={e => setOnlyDiscrepancies(e.target.checked)}
              className="rounded border-surface-700 bg-surface-950 text-primary-600 focus:ring-0 cursor-pointer"
            />
            <span>Show Only Variances ({stats.shortageCount + stats.overageCount})</span>
          </label>
        </div>

        {/* Table Worksheet */}
        <div className="flex-1 overflow-y-auto overflow-x-auto min-h-0">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="bg-surface-950 sticky top-0 border-b border-surface-800 text-[11px] font-bold text-surface-400 uppercase tracking-wider z-10">
              <tr>
                <th className="py-2.5 px-3">Product Name</th>
                <th className="py-2.5 px-3 text-right">System Stock</th>
                <th className="py-2.5 px-3 text-center">Physical Count</th>
                <th className="py-2.5 px-3 text-center">Variance</th>
                <th className="py-2.5 px-3 text-right">Cost Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-800/60 font-mono">
              {filteredProducts.map((p) => {
                const system = Number(p.current_stock) || 0;
                const isWeight = (p as any).sell_by_weight || p.unit === 'kg';
                const currentVal = counts[p.id] ?? String(system);
                const counted = parseFloat(currentVal) || 0;
                const variance = Math.round((counted - system) * 100) / 100;
                const costVariance = variance * (Number(p.cost_price) || 0);

                return (
                  <tr key={p.id} className="hover:bg-surface-800/40 transition-colors">
                    <td className="py-2.5 px-3 font-sans">
                      <div className="flex items-center gap-2.5">
                        <ProductImage
                          src={p.image_path}
                          alt={p.name}
                          category={p.category_name}
                          className="w-8 h-8 rounded-lg"
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-surface-100 truncate">{p.name}</p>
                          <p className="text-[10px] text-surface-400 font-mono">{p.sku || 'No SKU'} • Unit: {p.unit || 'pcs'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right text-surface-300 font-bold">
                      {isWeight ? system.toFixed(2) : system} {p.unit || 'pcs'}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <input
                        type="number"
                        step={isWeight ? "0.01" : "1"}
                        min="0"
                        value={currentVal}
                        onChange={e => handleCountChange(p.id, e.target.value)}
                        onFocus={e => e.target.select()}
                        className="w-24 px-2 py-1 text-center font-black font-mono text-xs rounded-lg bg-surface-950 border border-surface-700 text-surface-100 focus:outline-none focus:border-primary-400"
                      />
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        Math.abs(variance) < 0.001
                          ? 'bg-surface-800 text-surface-400 border border-surface-700'
                          : variance > 0
                          ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                      }`}>
                        {Math.abs(variance) < 0.001
                          ? 'Balanced (0)'
                          : variance > 0
                          ? `▲ +${isWeight ? variance.toFixed(2) : variance}`
                          : `▼ ${isWeight ? variance.toFixed(2) : variance}`}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span className={costVariance === 0 ? 'text-surface-500' : costVariance > 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {costVariance === 0
                          ? '—'
                          : costVariance > 0
                          ? `+${formatCurrency(costVariance)}`
                          : `-${formatCurrency(Math.abs(costVariance))}`}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer Actions */}
        <div className="p-3 sm:p-4 border-t border-surface-800 bg-surface-950/80 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-surface-400 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            </svg>
            <span>Audited By: <strong className="text-surface-200">{currentStaff.name}</strong> ({currentStaff.role.toUpperCase()})</span>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-bold transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyReconcile}
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 disabled:opacity-40 text-white text-xs font-black shadow-lg shadow-primary-600/20 transition-all cursor-pointer flex items-center gap-1.5"
            >
              <span>{submitting ? 'Reconciling...' : 'Reconcile Stock Take'}</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}

