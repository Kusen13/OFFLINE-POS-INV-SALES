/**
 * Enterprise Business Setup Wizard & Management Hub
 * 
 * 3-in-1 Guided Onboarding & Full In-Place Editing:
 * - Mode 'wizard': Step 1 (Profile) -> Step 2 (Categories) -> Step 3 (Products) -> Launch
 * - Mode 'edit': In-place editing of existing business profile (Name, Icon, Theme Color, Default Unit, Scale Mode)
 * - Mode 'list': Complete overview with [ Edit ] and [ Delete ] actions
 * 
 * Guarantees:
 * - NO hardcoding: dynamically stores and syncs custom and edited business lines
 * - Safe updates: Editing a business never deletes or breaks linked categories and products
 */

import { useState, useEffect } from 'react';
import { AnchoredPopover } from '../common/AnchoredPopover';
import type { BusinessDepartment, BusinessType } from '../../types/product';
import { getDepartmentTheme, saveCustomBusinessDepartment, deleteCustomBusinessDepartment } from '../../utils/businessStorage';
import { createCategory, createProduct } from '../../api/endpoints';
import { saveLocalCategory, saveLocalProduct } from '../../db/productRepository';
import { addPendingMutation } from '../../db/mutationRepository';
import { useSyncStore } from '../../features/sync/syncStore';
import { CategoryIcon } from '../common/CategoryIcon';
import { showToast, confirmAction } from '../../utils/uiFeedback';

const DEPARTMENT_ICONS = ['bbq', 'rice', 'groceries', 'vegetables', 'cafe', 'bakery', 'meat', 'water', 'canned', 'fish', 'supplies'];

const COLOR_OPTIONS: { id: string; label: string; bg: string }[] = [
  { id: 'emerald', label: 'Emerald Green', bg: 'bg-emerald-600' },
  { id: 'amber',   label: 'Amber Orange',  bg: 'bg-amber-600' },
  { id: 'rose',    label: 'Rose Red',      bg: 'bg-rose-600' },
  { id: 'sky',     label: 'Sky Blue',      bg: 'bg-sky-600' },
  { id: 'indigo',  label: 'Indigo Blue',   bg: 'bg-indigo-600' },
  { id: 'violet',  label: 'Violet Purple', bg: 'bg-violet-600' },
];

interface IndustryTemplate {
  name: string;
  icon: string;
  color: string;
  unit: string;
  sellByWeight: boolean;
  categories: string[];
  initialProducts: { name: string; categoryName: string; cost: number; price: number; stock: number }[];
}

const INDUSTRY_TEMPLATES: Record<string, IndustryTemplate> = {
  cafe: {
    name: 'Kapehan & Drinks',
    icon: 'cafe',
    color: 'amber',
    unit: 'cup',
    sellByWeight: false,
    categories: ['Hot Coffee', 'Iced & Cold Brew', 'Pastries & Snacks'],
    initialProducts: [
      { name: 'Brewed Hot Coffee', categoryName: 'Hot Coffee', cost: 15, price: 45, stock: 50 },
      { name: 'Iced Caramel Macchiato', categoryName: 'Iced & Cold Brew', cost: 35, price: 85, stock: 40 },
    ],
  },
  bakery: {
    name: 'Bakery & Pastry',
    icon: 'bakery',
    color: 'amber',
    unit: 'pcs',
    sellByWeight: false,
    categories: ['Pandesal & Breads', 'Cakes & Pastries', 'Cookies & Biscuits'],
    initialProducts: [
      { name: 'Pandesal (Bag of 10)', categoryName: 'Pandesal & Breads', cost: 15, price: 25, stock: 60 },
      { name: 'Ensaymada Especial', categoryName: 'Cakes & Pastries', cost: 12, price: 25, stock: 30 },
    ],
  },
  meat: {
    name: 'Meat & Poultry',
    icon: 'meat',
    color: 'rose',
    unit: 'kg',
    sellByWeight: true,
    categories: ['Baboy (Pork Cuts)', 'Manok (Chicken)', 'Baka (Beef)'],
    initialProducts: [
      { name: 'Pork Liempo (Fresh)', categoryName: 'Baboy (Pork Cuts)', cost: 280, price: 340, stock: 25 },
      { name: 'Chicken Breast Fillet', categoryName: 'Manok (Chicken)', cost: 180, price: 230, stock: 30 },
    ],
  },
  water: {
    name: 'Water Station',
    icon: 'water',
    color: 'sky',
    unit: 'container',
    sellByWeight: false,
    categories: ['Purified Water', 'Alkaline Water', 'Mineral Bottles'],
    initialProducts: [
      { name: '5-Gallon Slim Refill', categoryName: 'Purified Water', cost: 8, price: 30, stock: 100 },
      { name: '5-Gallon Round Dispenser Refill', categoryName: 'Purified Water', cost: 8, price: 35, stock: 80 },
    ],
  },
  services: {
    name: 'Carwash & Detailing',
    icon: 'supplies',
    color: 'indigo',
    unit: 'service',
    sellByWeight: false,
    categories: ['Body Wash', 'Interior Cleaning', 'Engine & Wax'],
    initialProducts: [
      { name: 'Standard Body Wash (Sedan)', categoryName: 'Body Wash', cost: 30, price: 120, stock: 999 },
      { name: 'Full Detailing + Wax', categoryName: 'Engine & Wax', cost: 120, price: 450, stock: 999 },
    ],
  },
};

function detectThemeFromBadge(badgeBg?: string): string {
  if (!badgeBg) return 'amber';
  if (badgeBg.includes('rose')) return 'rose';
  if (badgeBg.includes('sky')) return 'sky';
  if (badgeBg.includes('indigo')) return 'indigo';
  if (badgeBg.includes('violet')) return 'violet';
  if (badgeBg.includes('emerald') || badgeBg.includes('green')) return 'emerald';
  return 'amber';
}

export function BusinessDepartmentModal({
  departments,
  initialDeptToEdit,
  onClose,
  onUpdated,
}: {
  departments: BusinessDepartment[];
  initialDeptToEdit?: BusinessDepartment | null;
  onClose: () => void;
  onUpdated: (newDepts: BusinessDepartment[], activeId?: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<'wizard' | 'edit' | 'list'>('wizard');
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Business Profile Form States (Used for both Wizard & Edit)
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState('cafe');
  const [tagline, setTagline] = useState('');
  const [colorTheme, setColorTheme] = useState('amber');
  const [defaultUnit, setDefaultUnit] = useState('pcs');
  const [sellByWeight, setSellByWeight] = useState(false);

  // Wizard Step 2: Categories
  const [categoryNames, setCategoryNames] = useState<string[]>(['Primary Department Categories']);
  const [newCatInput, setNewCatInput] = useState('');

  // Wizard Step 3: Products
  interface DraftProduct {
    name: string;
    categoryName: string;
    cost: number;
    price: number;
    stock: number;
  }
  const [draftProducts, setDraftProducts] = useState<DraftProduct[]>([]);
  const [newProdName, setNewProdName] = useState('');
  const [newProdCat, setNewProdCat] = useState('');
  const [newProdCost, setNewProdCost] = useState<number>(0);
  const [newProdPrice, setNewProdPrice] = useState<number>(0);
  const [newProdStock, setNewProdStock] = useState<number>(10);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const baseDeptIds = ['barbeque', 'rice', 'groceries', 'vegetables'];

  // Handle direct edit if initialDeptToEdit is passed
  useEffect(() => {
    if (initialDeptToEdit) {
      startEditingDept(initialDeptToEdit);
    }
  }, [initialDeptToEdit]);

  function startEditingDept(dept: BusinessDepartment) {
    setEditingDeptId(dept.id);
    setLabel(dept.label || dept.name);
    setIcon(dept.icon || 'cafe');
    setTagline(dept.tagline || '');
    setDefaultUnit(dept.default_unit || 'pcs');
    setSellByWeight(!!dept.sell_by_weight);
    setColorTheme(detectThemeFromBadge(dept.badgeBg));
    setError(null);
    setActiveTab('edit');
  }

  // Save changes to an existing department
  function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingDeptId) return;
    const cleanLabel = label.trim();
    if (!cleanLabel) {
      setError('Please enter a business department name.');
      return;
    }

    const theme = getDepartmentTheme(colorTheme);
    const existing = departments.find(d => d.id === editingDeptId);

    const updatedDept: BusinessDepartment = {
      id: editingDeptId,
      name: cleanLabel,
      label: cleanLabel,
      icon,
      tagline: tagline.trim() || existing?.tagline || `${cleanLabel} line of products`,
      badgeBg: theme.badgeBg,
      activeColor: theme.activeColor,
      default_unit: defaultUnit,
      sell_by_weight: sellByWeight,
    };

    const updated = saveCustomBusinessDepartment(updatedDept);
    onUpdated(updated, editingDeptId);
    setActiveTab('list');
    setEditingDeptId(null);
  }

  // Apply Industry Template in Wizard
  function applyTemplate(key: string) {
    const t = INDUSTRY_TEMPLATES[key];
    if (!t) return;
    setLabel(t.name);
    setIcon(t.icon);
    setColorTheme(t.color);
    setDefaultUnit(t.unit);
    setSellByWeight(t.sellByWeight);
    setTagline(`${t.name} line of products & services`);
    setCategoryNames([...t.categories]);
    setDraftProducts(t.initialProducts.map(p => ({ ...p })));
    if (t.categories[0]) setNewProdCat(t.categories[0]);
  }

  // Category management in Wizard Step 2
  function addCategory() {
    const trimmed = newCatInput.trim();
    if (!trimmed) return;
    if (categoryNames.includes(trimmed)) {
      setError('This category already exists.');
      return;
    }
    setCategoryNames([...categoryNames, trimmed]);
    setNewCatInput('');
    setError(null);
  }

  function removeCategory(index: number) {
    const catToRemove = categoryNames[index];
    setCategoryNames(categoryNames.filter((_, i) => i !== index));
    setDraftProducts(draftProducts.filter(p => p.categoryName !== catToRemove));
  }

  // Product management in Wizard Step 3
  function addDraftProduct() {
    const name = newProdName.trim();
    if (!name) {
      setError('Please provide a valid item name.');
      return;
    }
    const cat = newProdCat || categoryNames[0] || 'General';
    setDraftProducts([
      ...draftProducts,
      {
        name,
        categoryName: cat,
        cost: Number(newProdCost) || 0,
        price: Number(newProdPrice) || 0,
        stock: Number(newProdStock) || 0,
      },
    ]);
    setNewProdName('');
    setNewProdCost(0);
    setNewProdPrice(0);
    setNewProdStock(10);
    setError(null);
  }

  function removeDraftProduct(index: number) {
    setDraftProducts(draftProducts.filter((_, i) => i !== index));
  }

  // Complete Atomic Setup & Launch from Wizard
  async function handleLaunch() {
    setError(null);
    const cleanLabel = label.trim();
    if (!cleanLabel) {
      setError('Please enter a business department name.');
      setStep(1);
      return;
    }

    const slug = cleanLabel.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 30);
    const existing = departments.find(d => d.id === slug);
    if (existing) {
      setError(`A business department with identifier "${slug}" already exists. Please choose a different name.`);
      setStep(1);
      return;
    }

    setSaving(true);
    try {
      const theme = getDepartmentTheme(colorTheme);

      // 1. Save Business Department
      const newDept: BusinessDepartment = {
        id: slug,
        name: cleanLabel,
        label: cleanLabel,
        icon,
        tagline: tagline.trim() || `${cleanLabel} line of products`,
        badgeBg: theme.badgeBg,
        activeColor: theme.activeColor,
        default_unit: defaultUnit,
        sell_by_weight: sellByWeight,
      };

      const updatedDepts = saveCustomBusinessDepartment(newDept);

      // 2. Create Categories bound to this business
      const catMap = new Map<string, number>();
      const catsToCreate = categoryNames.length > 0 ? categoryNames : ['General'];

      for (let i = 0; i < catsToCreate.length; i++) {
        const catName = catsToCreate[i];
        try {
          const res = await createCategory({
            name: `${cleanLabel} - ${catName}`,
            business_type: slug,
            description: `Category for ${cleanLabel}`,
            sort_order: i + 1,
          });
          if (res.data) {
            await saveLocalCategory(res.data);
            catMap.set(catName, res.data.id);
          }
        } catch {
          const tempId = -(Date.now() + i * 10);
          const offlineCat = {
            id: tempId,
            name: `${cleanLabel} - ${catName}`,
            business_type: slug as BusinessType,
            description: `Category for ${cleanLabel}`,
            sort_order: i + 1,
            is_active: true,
            product_count: 0,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_pending: true,
          };
          await saveLocalCategory(offlineCat);
          await addPendingMutation({
            entity: 'category',
            action: 'create',
            payload: { name: offlineCat.name, business_type: slug, sort_order: i + 1 },
            tempId,
          });
          catMap.set(catName, tempId);
        }
      }

      // 3. Create Draft Products bound to these categories
      for (let j = 0; j < draftProducts.length; j++) {
        const dp = draftProducts[j];
        const catId = catMap.get(dp.categoryName) || Array.from(catMap.values())[0] || 1;
        const prefix = slug.toUpperCase().slice(0, 3) || 'ITM';
        const sku = `${prefix}-${String(j + 1).padStart(5, '0')}`;

        const prodData = {
          name: dp.name,
          sku,
          category_id: catId,
          business_type: slug as BusinessType,
          item_type: 'product' as const,
          cost_price: dp.cost,
          selling_price: dp.price,
          current_stock: dp.stock,
          initial_stock: dp.stock,
          unit: defaultUnit,
          sell_by_weight: sellByWeight,
          low_stock_threshold: 5,
          target_stock: 20,
          is_active: true,
        };

        try {
          const res = await createProduct(prodData);
          if (res.data) {
            await saveLocalProduct({ ...res.data, business_type: slug as BusinessType });
          }
        } catch {
          const tempProdId = -(Date.now() + 100 + j);
          const offlineProd = {
            id: tempProdId,
            ...prodData,
            category_name: dp.categoryName,
            description: null,
            image_path: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_pending: true,
          };
          await saveLocalProduct(offlineProd);
          await addPendingMutation({
            entity: 'product',
            action: 'create',
            payload: prodData,
            tempId: tempProdId,
          });
        }
      }

      useSyncStore.getState().refreshCounts();
      onUpdated(updatedDepts, slug);
      onClose();
    } catch (err) {
      console.error('Launch business line error:', err);
      setError(err instanceof Error ? err.message : 'Failed to save business department.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (baseDeptIds.includes(id)) {
      showToast('Default built-in business departments cannot be deleted.', 'warning');
      return;
    }
    const ok = await confirmAction({
      title: 'Delete Business Department?',
      message: 'Are you sure you want to delete this Business Department?',
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (ok) {
      const updated = deleteCustomBusinessDepartment(id);
      onUpdated(updated);
    }
  }

  return (
    <AnchoredPopover
      isOpen={true}
      onClose={onClose}
      width={820}
      className="p-0 overflow-hidden bg-surface-850"
    >
      <div className="flex flex-col max-h-[88vh] overflow-hidden">
        
        {/* Header */}
        <div className="px-4 py-3 border-b border-surface-800/60 flex items-center justify-between shrink-0 bg-surface-900">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-surface-800 border border-surface-700/60 flex items-center justify-center text-primary-400">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
              </svg>
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-surface-50">
                {activeTab === 'edit'
                  ? `Manage Business Department: ${label || editingDeptId}`
                  : 'Enterprise Business Hub & Onboarding'}
              </h2>
              <p className="text-[11px] text-surface-400">
                {activeTab === 'edit'
                  ? 'Edit profile, icon, accent color, and units safely'
                  : 'Setup Business Department, Categories & Initial Catalog'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-surface-800 p-0.5 rounded-lg border border-surface-800/60 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setEditingDeptId(null);
                  setActiveTab('wizard');
                  setStep(1);
                  setLabel('');
                  setIcon('cafe');
                  setCategoryNames(['Primary Department Categories']);
                  setDraftProducts([]);
                }}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  activeTab === 'wizard' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                + Setup Wizard
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  activeTab === 'list' || activeTab === 'edit' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                List ({departments.length})
              </button>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-surface-400 hover:text-surface-200 hover:bg-surface-750 transition-colors cursor-pointer"
              aria-label="Close"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-4 mt-3 p-2.5 rounded-xl bg-danger-500/10 border border-danger-500/30 text-xs text-danger-400 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <svg className="w-4 h-4 shrink-0 text-danger-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <span>{error}</span>
            </div>
            <button onClick={() => setError(null)} className="text-surface-400 hover:text-white ml-2 p-1 cursor-pointer">
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}

        {/* ── MODE 1: 3-IN-1 SETUP WIZARD ── */}
        {activeTab === 'wizard' ? (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Step Progress Ribbon */}
            <div className="px-4 py-2.5 bg-surface-900/60 border-b border-surface-800/50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1.5 sm:gap-3 w-full">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-xl text-xs font-bold transition-all ${
                    step === 1 ? 'bg-primary-600 text-white shadow-sm' : 'bg-surface-800 text-surface-400 hover:text-surface-200'
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-white/20 text-[10px] flex items-center justify-center">1</span>
                  <span>Profile</span>
                </button>
                <span className="text-surface-600">→</span>
                <button
                  type="button"
                  onClick={() => {
                    if (!label.trim()) { setError('Please enter the department name in Step 1.'); return; }
                    setError(null);
                    setStep(2);
                  }}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-xl text-xs font-bold transition-all ${
                    step === 2 ? 'bg-primary-600 text-white shadow-sm' : 'bg-surface-800 text-surface-400 hover:text-surface-200'
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-white/20 text-[10px] flex items-center justify-center">2</span>
                  <span>Categories ({categoryNames.length})</span>
                </button>
                <span className="text-surface-600">→</span>
                <button
                  type="button"
                  onClick={() => {
                    if (!label.trim()) { setError('Please enter the department name in Step 1.'); return; }
                    setError(null);
                    setStep(3);
                  }}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-xl text-xs font-bold transition-all ${
                    step === 3 ? 'bg-primary-600 text-white shadow-sm' : 'bg-surface-800 text-surface-400 hover:text-surface-200'
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-white/20 text-[10px] flex items-center justify-center">3</span>
                  <span>Products ({draftProducts.length})</span>
                </button>
              </div>
            </div>

            {/* Step Body */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
              
              {/* ── STEP 1: BUSINESS PROFILE (2-Col Zero-Scroll) ── */}
              {step === 1 && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start animate-fade-in">
                  {/* Left: Templates + Name/Unit */}
                  <div className="space-y-3">
                    <div>
                      <span className="block text-[10px] font-bold text-surface-400 uppercase tracking-wider mb-1.5">
                        1-Click Industry Templates:
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {Object.entries(INDUSTRY_TEMPLATES).map(([key, t]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => applyTemplate(key)}
                            className="flex items-center gap-2 p-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 border border-surface-800/60 text-left transition-all cursor-pointer group"
                          >
                            <CategoryIcon name={t.icon} className="w-4 h-4 shrink-0 text-primary-400 group-hover:scale-110 transition-transform" />
                            <div className="min-w-0">
                              <span className="block text-[11px] font-bold text-surface-200 truncate">{t.name}</span>
                              <span className="block text-[9px] text-surface-500">{t.categories.length} categories</span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2">
                        <label className="block text-[11px] font-bold text-surface-300 mb-1">
                          Department Name *
                        </label>
                        <input
                          type="text"
                          value={label}
                          onChange={e => setLabel(e.target.value)}
                          placeholder="e.g. Kapehan, Bakery"
                          className="w-full px-2.5 py-1.5 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-surface-300 mb-1">
                          Default Unit
                        </label>
                        <select
                          value={defaultUnit}
                          onChange={e => setDefaultUnit(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                        >
                          <option value="pcs">pcs</option>
                          <option value="cup">cup</option>
                          <option value="kg">kg</option>
                          <option value="serving">serving</option>
                          <option value="container">container</option>
                          <option value="service">service</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Right: Icon + Color + Scale Mode */}
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-bold text-surface-300 mb-1">
                        Department Icon
                      </label>
                      <div className="flex items-center gap-1.5 flex-wrap p-2 rounded-xl bg-surface-900 border border-surface-800/60">
                        {DEPARTMENT_ICONS.map(e => (
                          <button
                            key={e}
                            type="button"
                            onClick={() => setIcon(e)}
                            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                              icon === e
                                ? 'bg-primary-600 text-white scale-105 shadow-xs'
                                : 'bg-surface-800 hover:bg-surface-700 text-surface-400 hover:text-surface-100'
                            }`}
                          >
                            <CategoryIcon name={e} className="w-4 h-4" />
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-surface-300 mb-1">
                        Theme Accent Color
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {COLOR_OPTIONS.map(c => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setColorTheme(c.id)}
                            className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-xl border text-[11px] font-semibold transition-all cursor-pointer ${
                              colorTheme === c.id
                                ? 'border-white text-white shadow-xs'
                                : 'border-surface-800/80 bg-surface-900 text-surface-400 hover:border-surface-600'
                            }`}
                          >
                            <span className={`w-3 h-3 rounded-full ${c.bg}`} />
                            <span className="truncate">{c.label.split(' ')[0]}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex items-center gap-2 p-2 rounded-xl bg-surface-900 border border-surface-800/60 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sellByWeight}
                        onChange={e => setSellByWeight(e.target.checked)}
                        className="w-4 h-4 rounded text-primary-600 focus:ring-0"
                      />
                      <div>
                        <span className="block text-[11px] font-bold text-surface-200">
                          Sold by Weight (Scale Mode)
                        </span>
                        <span className="block text-[10px] text-surface-500">
                          Opens decimal weight keypad during POS checkout
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              )}

              {/* ── STEP 2: CATEGORY BUILDER ── */}
              {step === 2 && (
                <div className="space-y-3 animate-fade-in">
                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800/60">
                    <span className="text-xs font-bold text-surface-200 flex items-center gap-1.5">
                      <CategoryIcon name={icon} className="w-4 h-4 text-primary-400" />
                      <span>Categories under {label || 'Business Department'}</span>
                    </span>
                    <p className="text-[11px] text-surface-400 mt-0.5">
                      Categories configured here are scoped exclusively to this business department.
                    </p>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newCatInput}
                      onChange={e => setNewCatInput(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCategory(); } }}
                      placeholder="New category name (e.g. Hot Drinks, Pastries)..."
                      className="flex-1 px-3 py-2 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-100 text-xs font-medium focus:outline-none focus:border-primary-500"
                    />
                    <button
                      type="button"
                      onClick={addCategory}
                      className="px-3.5 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold transition-all shrink-0 cursor-pointer"
                    >
                      + Add Category
                    </button>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    {categoryNames.length === 0 ? (
                      <p className="text-center py-6 text-xs text-surface-500 italic">
                        No categories assigned yet. Type a name above or choose a department template in Step 1.
                      </p>
                    ) : (
                      categoryNames.map((cat, idx) => (
                        <div
                          key={cat}
                          className="flex items-center justify-between p-2.5 rounded-xl bg-surface-900 border border-surface-800/50 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-md bg-surface-800 text-[10px] font-mono text-surface-400 flex items-center justify-center font-bold">
                              {idx + 1}
                            </span>
                            <span className="font-bold text-surface-100">{cat}</span>
                            <span className="text-[10px] text-surface-500">({label || 'New Business Line'})</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeCategory(idx)}
                            className="p-1 rounded text-surface-400 hover:text-danger-400 hover:bg-surface-800 transition-colors cursor-pointer"
                            title="Remove category"
                            aria-label="Remove"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* ── STEP 3: INITIAL PRODUCTS ── */}
              {step === 3 && (
                <div className="space-y-3 animate-fade-in">
                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800/60">
                    <span className="text-xs font-bold text-surface-200 flex items-center gap-1.5">
                      <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                      </svg>
                      <span>Initial Products (Optional Quick Setup)</span>
                    </span>
                    <p className="text-[11px] text-surface-400 mt-0.5">
                      You can register initial catalog products now to immediately populate POS and inventory.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800/60 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-surface-400 uppercase mb-1">Product Name</label>
                        <input
                          type="text"
                          value={newProdName}
                          onChange={e => setNewProdName(e.target.value)}
                          placeholder="e.g. Iced Caramel Latte"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-surface-400 uppercase mb-1">Categories</label>
                        <select
                          value={newProdCat || categoryNames[0] || ''}
                          onChange={e => setNewProdCat(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                        >
                          {categoryNames.map(c => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-surface-400 uppercase mb-1">Cost Price (₱)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={newProdCost || ''}
                          onChange={e => setNewProdCost(parseFloat(e.target.value) || 0)}
                          placeholder="0.00"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-surface-400 uppercase mb-1">Presyo / SRP (₱)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={newProdPrice || ''}
                          onChange={e => setNewProdPrice(parseFloat(e.target.value) || 0)}
                          placeholder="0.00"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-800/80 text-surface-100 text-xs font-bold text-emerald-400 focus:outline-none focus:border-primary-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-surface-400 uppercase mb-1">Stock ({defaultUnit})</label>
                        <input
                          type="number"
                          min="0"
                          value={newProdStock || ''}
                          onChange={e => setNewProdStock(parseInt(e.target.value) || 0)}
                          placeholder="10"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={addDraftProduct}
                        className="px-3 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold transition-all cursor-pointer"
                      >
                        + Add to List
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {draftProducts.map((p, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between p-2.5 rounded-xl bg-surface-900 border border-surface-800/50 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-surface-100 truncate">{p.name}</span>
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-surface-800 text-primary-400 border border-surface-800/70">
                              {p.categoryName}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-[11px] text-surface-400 mt-0.5">
                            <span>Cost: <b className="text-surface-300">₱{p.cost}</b></span>
                            <span>SRP: <b className="text-emerald-400">₱{p.price}</b></span>
                            <span>Stock: <b className="text-surface-200">{p.stock} {defaultUnit}</b></span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeDraftProduct(idx)}
                          className="p-1 rounded text-surface-400 hover:text-danger-400 ml-2"
                          aria-label="Remove product"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Step Navigation & Action Footer */}
            <div className="p-3 bg-surface-900 border-t border-surface-800/60 flex items-center justify-between shrink-0">
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => setStep((step - 1) as any)}
                  className="px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-300 text-xs font-semibold cursor-pointer"
                >
                  ← Bumalik
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-400 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              )}

              <div className="flex items-center gap-2">
                {step < 3 ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (!label.trim()) { setError('Please enter the department name in Step 1.'); return; }
                      setError(null);
                      setStep((step + 1) as any);
                    }}
                    className="px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold transition-all cursor-pointer shadow-xs"
                  >
                    Next: {step === 1 ? 'Department Categories →' : 'Products →'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleLaunch}
                    disabled={saving || !label.trim()}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold transition-all cursor-pointer shadow-md shadow-emerald-600/30 disabled:opacity-40"
                  >
                    {saving ? 'Saving Department...' : 'Save & Deploy Business Line'}
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : activeTab === 'edit' ? (
          /* ── MODE 2: IN-PLACE EDIT BUSINESS PROFILE ── */
          <form onSubmit={handleSaveEdit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="p-3 rounded-xl bg-surface-900 border border-amber-500/30 flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                    <span>Edit Business Department: {label || editingDeptId}</span>
                  </span>
                  <p className="text-[11px] text-surface-400 mt-0.5">
                    Safe to update. All categories and products inside this department will remain preserved.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-surface-300 mb-1">
                    Business Department Name *
                  </label>
                  <input
                    type="text"
                    value={label}
                    onChange={e => setLabel(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-surface-300 mb-1">
                    Default Unit
                  </label>
                  <select
                    value={defaultUnit}
                    onChange={e => setDefaultUnit(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
                  >
                    <option value="pcs">pcs (pieces)</option>
                    <option value="cup">cup (inumin)</option>
                    <option value="kg">kg (kilo)</option>
                    <option value="serving">serving (plato)</option>
                    <option value="container">container (galon)</option>
                    <option value="service">service (serbisyo)</option>
                  </select>
                </div>
              </div>

              {/* Tagline */}
              <div>
                <label className="block text-xs font-bold text-surface-300 mb-1">
                  Tagline / Maikling Deskripsyon
                </label>
                <input
                  type="text"
                  value={tagline}
                  onChange={e => setTagline(e.target.value)}
                  placeholder="e.g. Fresh Daily Bakery & Coffee"
                  className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-100 text-xs font-medium focus:outline-none focus:border-primary-500"
                />
              </div>

              {/* Icon Picker */}
              <div>
                <label className="block text-xs font-bold text-surface-300 mb-1">
                  Department Icon
                </label>
                <div className="flex items-center gap-1.5 flex-wrap p-2 rounded-xl bg-surface-900 border border-surface-800/60 max-h-28 overflow-y-auto">
                  {DEPARTMENT_ICONS.map(e => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => setIcon(e)}
                      className={`w-9 h-9 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                        icon === e
                          ? 'bg-primary-600 text-white scale-110 shadow-xs'
                          : 'bg-surface-800 hover:bg-surface-700 text-surface-400 hover:text-surface-100'
                      }`}
                    >
                      <CategoryIcon name={e} className="w-5 h-5" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Color Theme */}
              <div>
                <label className="block text-xs font-bold text-surface-300 mb-1">
                  Theme Accent Color
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {COLOR_OPTIONS.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setColorTheme(c.id)}
                      className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                        colorTheme === c.id
                          ? 'border-white text-white shadow-xs'
                          : 'border-surface-800/80 bg-surface-900 text-surface-400 hover:border-surface-600'
                      }`}
                    >
                      <span className={`w-3.5 h-3.5 rounded-full ${c.bg}`} />
                      <span className="truncate">{c.label.split(' ')[0]}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Sell by Weight Toggle */}
              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-surface-900 border border-surface-800/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sellByWeight}
                  onChange={e => setSellByWeight(e.target.checked)}
                  className="w-4 h-4 rounded text-primary-600 focus:ring-0"
                />
                <div>
                  <span className="block text-xs font-bold text-surface-200">
                    Sold by Weight (Scale Mode)
                  </span>
                  <span className="block text-[11px] text-surface-500">
                    Opens decimal scale modal during POS checkout
                  </span>
                </div>
              </label>
            </div>

            <div className="p-3 bg-surface-900 border-t border-surface-800/60 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className="px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-400 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold transition-all cursor-pointer shadow-md shadow-primary-600/30 flex items-center gap-1.5"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                <span>Save Changes</span>
              </button>
            </div>
          </form>
        ) : (
          /* ── MODE 3: EXISTING BUSINESS LIST WITH EDIT/DELETE ACTIONS ── */
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-surface-400">
                Active Business Departments in POS & Inventory system:
              </p>
              <button
                type="button"
                onClick={() => {
                  setEditingDeptId(null);
                  setActiveTab('wizard');
                  setStep(1);
                  setLabel('');
                }}
                className="px-2.5 py-1 rounded-lg bg-primary-600/20 text-primary-300 border border-primary-500/30 text-xs font-bold hover:bg-primary-600 hover:text-white transition-all cursor-pointer"
              >
                + Add New Business Department
              </button>
            </div>

            <div className="space-y-2">
              {departments.map(d => {
                const isBase = baseDeptIds.includes(d.id);
                return (
                  <div
                    key={d.id}
                    className="p-3 rounded-xl bg-surface-900 border border-surface-800/60 flex items-center justify-between gap-3 group hover:border-surface-600 transition-all"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-surface-800 border border-surface-700/60 flex items-center justify-center shrink-0">
                        <CategoryIcon name={d.icon || d.id} className="w-5 h-5 text-primary-400" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-surface-100 text-xs">{d.label}</span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${d.badgeBg}`}>
                            {d.id}
                          </span>
                          {isBase && (
                            <span className="text-[10px] text-surface-500 font-medium bg-surface-800 px-1.5 py-0.2 rounded">
                              Built-in
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-surface-400 truncate block mt-0.5">
                          {d.tagline} • Unit: <b className="text-surface-300">{d.default_unit || 'pcs'}</b>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditingDept(d)}
                        className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-200 border border-surface-800/80 text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5"
                        title="Edit Department Profile"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                        <span>Edit</span>
                      </button>

                      {!isBase && (
                        <button
                          type="button"
                          onClick={() => handleDelete(d.id)}
                          className="p-1.5 rounded-lg bg-danger-500/10 hover:bg-danger-500/20 text-danger-400 border border-danger-500/30 text-xs font-semibold transition-colors cursor-pointer"
                          title="Remove Business Department"
                          aria-label="Delete"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </AnchoredPopover>
  );
}
