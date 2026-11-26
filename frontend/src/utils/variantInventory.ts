/**
 * Enterprise Variant & Linked Inventory Utility
 * Manages parent-child multi-unit inventory (e.g. Sako / 5kg Pack / Per Kilo Rice).
 * Automatically converts packaging variants to base weight units so POS checkouts
 * never stall due to manual repacking delays.
 */

import type { Product } from '../types/product';
import { adjustProductStock } from '../db/productRepository';

/**
 * Extracts conversion multiplier (e.g. 5 for 5kg pack, 25 for 25kg sako, 1 for kilo).
 */
export function getProductMultiplier(product: Product): number {
  if (product.conversion_multiplier && product.conversion_multiplier > 0) {
    return product.conversion_multiplier;
  }

  const name = (product.name || '').toLowerCase();
  const unit = (product.unit || '').toLowerCase();

  if (name.includes('50kg') || name.includes('50 kg') || name.includes('50-kg')) return 50.0;
  if (name.includes('25kg') || name.includes('25 kg') || name.includes('25-kg')) return 25.0;
  if (name.includes('10kg') || name.includes('10 kg') || name.includes('10-kg')) return 10.0;
  if (name.includes('5kg') || name.includes('5 kg') || name.includes('5-kg')) return 5.0;
  if (name.includes('sako') || unit === 'sako') return 25.0;

  return 1.0;
}

/**
 * Finds the parent master product (typically the base per-kilo item)
 * if this product is a packaging variant.
 */
export function findParentProduct(product: Product, allProducts: Product[]): Product | null {
  if (product.parent_product_id) {
    const parent = allProducts.find(p => p.id === product.parent_product_id);
    if (parent) return parent;
  }

  const dashIdx = product.name.lastIndexOf(' - ');
  if (dashIdx === -1) return null;

  const baseName = product.name.substring(0, dashIdx).trim().toLowerCase();
  const multiplier = getProductMultiplier(product);

  // If this product itself is the 1.0x base unit, it doesn't need a parent
  if (multiplier === 1.0) return null;

  // Find candidate base product in same department/category with 1.0x multiplier
  const parent = allProducts.find(p => {
    if (p.id === product.id) return false;
    const pDash = p.name.lastIndexOf(' - ');
    const pBase = (pDash !== -1 ? p.name.substring(0, pDash) : p.name).trim().toLowerCase();
    if (pBase !== baseName) return false;

    const pMult = getProductMultiplier(p);
    return pMult === 1.0 && (p.sell_by_weight || p.unit === 'kg' || p.name.toLowerCase().includes('kilo'));
  });

  return parent || null;
}

/**
 * Enterprise Smart Checkout Stock Deduction
 * Deducts pre-packed inventory first. If pre-packed stock is insufficient or 0,
 * it automatically draws the remaining weight from the Parent bulk inventory.
 */
export async function deductProductWithVariantFallback(
  item: { product_id: number; quantity: number },
  allProducts: Product[],
  receiptNumber: string
): Promise<void> {
  const prod = allProducts.find(p => p.id === item.product_id);
  if (!prod) {
    await adjustProductStock(item.product_id, -item.quantity, 'SALE', `POS Receipt #${receiptNumber}`);
    return;
  }

  const multiplier = getProductMultiplier(prod);
  const parent = multiplier > 1.0 ? findParentProduct(prod, allProducts) : null;

  if (parent && multiplier > 1.0) {
    const currentPackStock = Math.max(0, prod.current_stock ?? 0);

    if (currentPackStock >= item.quantity) {
      // Sufficient pre-packed stock: deduct from pack SKU
      await adjustProductStock(
        prod.id,
        -item.quantity,
        'SALE',
        `POS Receipt #${receiptNumber}`
      );
    } else {
      // Partial or zero pre-packed stock: use whatever packs exist, draw balance from parent bulk!
      const packsFromShelf = currentPackStock;
      const packsFromBulk = item.quantity - packsFromShelf;
      const bulkWeightToDeduct = packsFromBulk * multiplier;

      if (packsFromShelf > 0) {
        await adjustProductStock(
          prod.id,
          -packsFromShelf,
          'SALE',
          `POS Receipt #${receiptNumber} (Shelf pack count depleted)`
        );
      }

      await adjustProductStock(
        parent.id,
        -bulkWeightToDeduct,
        'SALE',
        `POS Receipt #${receiptNumber} (Auto-deducted ${bulkWeightToDeduct.toFixed(2)} ${parent.unit || 'kg'} for ${packsFromBulk}x ${prod.name})`
      );
    }
  } else {
    // Normal item: direct inventory adjustment
    await adjustProductStock(
      prod.id,
      -item.quantity,
      'SALE',
      `POS Receipt #${receiptNumber}`
    );
  }
}

/**
 * Calculates total equivalent weight across all packaging variants of a product group or department.
 */
export function calculateEquivalentWeight(products: Product[]): {
  totalKg: number;
  totalCavanes: number;
} {
  let totalKg = 0;
  for (const p of products) {
    const mult = getProductMultiplier(p);
    const stock = Number(p.current_stock) || 0;
    totalKg += stock * mult;
  }

  return {
    totalKg: Math.round(totalKg * 100) / 100,
    totalCavanes: Math.round((totalKg / 25) * 10) / 10,
  };
}

