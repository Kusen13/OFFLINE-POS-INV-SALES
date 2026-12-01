import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  getAllSuppliers,
  createSupplier,
  updateSupplier,
  deleteSupplier,
} from '../../db/supplierRepository';
import type { Supplier, SupplierFormData } from '../../types/supplier';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';

// ============================================================
// Suppliers Page
// ============================================================

export function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedBusiness, setSelectedBusiness] = useState<string>('all');
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // Departments for dynamic business labeling
  const [departments, setDepartments] = useState(() => getAllBusinessDepartments());
  useEffect(() => {
    const handleDeptChange = () => setDepartments(getAllBusinessDepartments());
    window.addEventListener('pos_departments_updated', handleDeptChange);
    return () => window.removeEventListener('pos_departments_updated', handleDeptChange);
  }, []);

  const deptMap = useMemo(() => new Map(departments.map(d => [d.id, d])), [departments]);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getAllSuppliers();
      setSuppliers(data);
    } catch {
      showToast('Failed to load suppliers.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);

  // Business badge counts
  const businessCounts = useMemo(() => {
    const counts: Record<string, number> = { all: suppliers.length };
    suppliers.forEach(s => {
      const bt = s.business_type || 'all';
      counts[bt] = (counts[bt] || 0) + 1;
    });
    return counts;
  }, [suppliers]);

  const filtered = useMemo(() =>
    suppliers.filter(s => {
      if (selectedBusiness !== 'all') {
        const sBiz = s.business_type || 'all';
        if (sBiz !== 'all' && sBiz !== selectedBusiness) return false;
      }
      return (
        s.name.toLowerCase().includes(search.toLowerCase()) ||
        s.contact_person.toLowerCase().includes(search.toLowerCase()) ||
        s.phone.includes(search)
      );
    }),
    [suppliers, search, selectedBusiness]
  );

  const activeCount = useMemo(() => filtered.filter(s => s.is_active).length, [filtered]);

  const handleSave = async (data: SupplierFormData) => {
    try {
      if (editing) {
        await updateSupplier(editing.id, data);
        showToast(`Updated supplier "${data.name}"!`);
      } else {
        await createSupplier(data);
        showToast(`Added supplier "${data.name}"!`);
      }
      await load();
      setShowForm(false);
      setEditing(null);
    } catch {
      showToast('Save failed. Please try again.', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteSupplier(id);
      showToast('Supplier deleted successfully.');
      setDeletingId(null);
      await load();
    } catch {
      showToast('Delete failed.', 'error');
    }
  };

  const openNew = () => { setEditing(null); setShowForm(true); };
  const openEdit = (s: Supplier) => { setEditing(s); setShowForm(true); };


  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-1.5 sm:space-y-2 animate-fade-in">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-4 right-4 z-[100] px-4 py-2.5 rounded-xl text-sm font-semibold shadow-xl animate-fade-in border
          ${toast.type === 'success' ? 'bg-emerald-900/90 border-emerald-500/50 text-emerald-200' : 'bg-red-900/90 border-red-500/50 text-red-200'}`}>
          {toast.msg}
        </div>
      )}

      {/* ── ROW 1: Title + Add Supplier ── */}
      <div className="flex-shrink-0 flex items-center justify-between gap-1.5 flex-wrap">
        <span className="text-sm font-bold text-surface-100 whitespace-nowrap shrink-0 flex items-center gap-1.5">
          <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
          </svg>
          <span>Suppliers Directory</span>
        </span>
        <button
          onClick={openNew}
          className="h-7 px-3 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-[11px] font-semibold shadow-xs flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
        >
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Supplier
        </button>
      </div>

      {/* Business Department Filter Ribbon */}
      <div className="flex-shrink-0">
        <BusinessFilterRibbon
          selectedBusiness={selectedBusiness}
          onSelectBusiness={setSelectedBusiness}
          counts={businessCounts}
        />
      </div>

      {/* ── ROW 2: Search + KPI Ribbon ── */}
      <div className="flex-shrink-0 flex items-center gap-1.5 flex-wrap">
        <div className="relative flex-1 min-w-[130px] max-w-xs">
          <svg className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search suppliers..."
            className="w-full h-7 pl-7 pr-3 text-[11px] rounded-lg bg-surface-900/80 border border-surface-800/50 text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
          />
        </div>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Total</span>
          <span className="text-surface-100">{filtered.length}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Active</span>
          <span className="text-emerald-400">{activeCount}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden sm:flex">
          <span className="text-surface-400">Inactive</span>
          <span className="text-surface-400">{filtered.length - activeCount}</span>
        </span>
      </div>

      {/* Main Table Container */}
      <div className="flex-1 min-h-[240px] sm:min-h-0 bg-surface-850/60 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-xs">
        {/* Content Container */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
          {loading ? (
            <div className="flex-1 min-h-0 flex items-center justify-center py-16">
              <div className="flex flex-col items-center gap-2">
                <div className="w-8 h-8 border-3 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
                <p className="text-xs text-surface-400">Loading supplier records...</p>
              </div>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-12 text-center">
              <div className="w-12 h-12 rounded-2xl bg-surface-800/80 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-2 shadow-xs">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                </svg>
              </div>
              <p className="text-surface-300 font-medium text-xs sm:text-sm">
                {search ? 'No matching suppliers found' : 'No suppliers registered'}
              </p>
              <p className="text-surface-500 text-[11px] mt-0.5 mb-3">
                {search ? 'Try using a different keyword or reset business filter' : 'Add suppliers to organize product sourcing and reorders'}
              </p>
              {!search && (
                <button
                  onClick={openNew}
                  className="px-3.5 py-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-semibold cursor-pointer shadow-xs transition-colors"
                >
                  Add Supplier
                </button>
              )}
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-surface-900/95 border-b border-surface-800/60 z-10 backdrop-blur-xs shadow-xs">
                <tr>
                  <th className="px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap">Supplier Name</th>
                  <th className="px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap hidden lg:table-cell">Department</th>
                  <th className="px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap hidden sm:table-cell">Contact Person</th>
                  <th className="px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap">Phone</th>
                  <th className="px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap hidden lg:table-cell">Address</th>
                  <th className="px-3 py-2 text-[11px] font-bold text-surface-400 uppercase text-center whitespace-nowrap hidden sm:table-cell">Status</th>
                  <th className="px-3 py-2 text-[11px] font-bold text-surface-400 uppercase text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-700/30">
                {filtered.map(s => {
                  const dept = deptMap.get(s.business_type || 'all');
                  return (
                    <tr key={s.id} className="hover:bg-surface-700/20 transition-colors">
                      <td className="px-2.5 sm:px-3 py-2 text-xs font-semibold text-surface-100 max-w-[135px] sm:max-w-none">
                        <div className="flex items-center gap-1.5">
                          <svg className="w-3.5 h-3.5 text-surface-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                          </svg>
                          <span className="truncate">{s.name}</span>
                        </div>
                        <p className="lg:hidden text-[10px] font-normal text-surface-400 mt-0.5 truncate">
                          {dept ? dept.name : 'All'} • {s.is_active ? 'Active' : 'Inactive'}
                        </p>
                        {s.notes && <p className="text-[10px] text-surface-500 truncate max-w-xs hidden sm:block">{s.notes}</p>}
                      </td>
                      <td className="px-3 py-2 text-xs whitespace-nowrap hidden lg:table-cell">
                        <span className="text-[10px] px-2 py-0.5 rounded bg-surface-800 text-surface-300 border border-surface-800/60 font-semibold whitespace-nowrap">
                          {dept ? dept.name : 'All Businesses'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs text-surface-300 whitespace-nowrap hidden sm:table-cell">
                        {s.contact_person || '—'}
                      </td>
                      <td className="px-3 py-2 text-xs text-surface-300 whitespace-nowrap">
                        {s.phone ? (
                          <a href={`tel:${s.phone}`} className="hover:text-primary-400 text-primary-300 transition-colors">
                            {s.phone}
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-surface-400 whitespace-nowrap hidden lg:table-cell">
                        {s.address || '—'}
                      </td>
                      <td className="px-3 py-2 text-xs text-center whitespace-nowrap hidden sm:table-cell">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          s.is_active
                            ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                            : 'bg-surface-700 text-surface-400 border-surface-600'
                        }`}>
                          {s.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => openEdit(s)}
                            className="px-2 py-1 rounded bg-surface-700 hover:bg-surface-600 text-surface-200 text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1"
                            title="Edit"
                          >
                            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                            <span>Edit</span>
                          </button>
                          <button
                            onClick={() => setDeletingId(s.id)}
                            className="p-1 rounded bg-danger-500/10 hover:bg-danger-500/20 text-danger-400 text-xs font-semibold transition-colors cursor-pointer border border-danger-500/20"
                            title="Delete"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Pinned Bottom Summary Footer */}
        <div className="flex-shrink-0 px-3 py-2 bg-surface-900/90 border-t border-surface-800/60 flex items-center justify-between text-xs text-surface-400">
          <span>Total suppliers: <strong className="text-surface-100">{filtered.length}</strong></span>
          <span className="text-[11px] text-surface-500 hidden sm:inline">Active suppliers appear in inventory reorder suggestions</span>
        </div>
      </div>

      {/* Form Modal */}
      {showForm && (
        <SupplierFormModal
          supplier={editing}
          initialBusiness={selectedBusiness}
          departments={departments}
          onSave={handleSave}
          onClose={() => { setShowForm(false); setEditing(null); }}
        />
      )}

      {/* Delete Confirm Modal */}
      {deletingId && (() => {
        const target = suppliers.find(s => s.id === deletingId);
        return (
          <AnchoredPopover
            isOpen={true}
            onClose={() => setDeletingId(null)}
            width={310}
            className="space-y-3"
          >
              <h3 className="text-sm font-bold text-surface-100">Delete Supplier?</h3>
              <p className="text-xs text-surface-400">
                Are you sure you want to delete <strong className="text-surface-200">"{target?.name}"</strong>?
                This action cannot be undone.
              </p>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeletingId(null)}
                  className="flex-1 px-3 py-1.5 rounded-xl bg-surface-700 text-surface-200 text-xs font-medium hover:bg-surface-600 cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(deletingId)}
                  className="flex-1 px-3 py-1.5 rounded-xl bg-danger-600 text-white text-xs font-semibold hover:bg-danger-500 cursor-pointer transition-colors"
                >
                  Delete
                </button>
              </div>
          </AnchoredPopover>
        );
      })()}
    </div>
  );
}


// ============================================================
// Supplier Form Modal
// ============================================================

function SupplierFormModal({ supplier, initialBusiness, departments, onSave, onClose }: {
  supplier: Supplier | null;
  initialBusiness: string;
  departments: Array<{ id: string; name: string; icon: string }>;
  onSave: (data: SupplierFormData) => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<SupplierFormData>({
    name: supplier?.name ?? '',
    contact_person: supplier?.contact_person ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    email: supplier?.email ?? '',
    notes: supplier?.notes ?? '',
    business_type: supplier?.business_type ?? (initialBusiness !== 'all' ? initialBusiness : 'all'),
    is_active: supplier?.is_active ?? true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setField = <K extends keyof SupplierFormData>(key: K, value: SupplierFormData[K]) => {
    setForm(f => ({ ...f, [key]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { setError('Supplier name is required.'); return; }
    setSaving(true);
    setError(null);
    try {
      await onSave(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnchoredPopover
      isOpen={true}
      onClose={onClose}
      width={500}
      className="space-y-2.5"
    >
        {/* Header */}
        <div className="flex items-center justify-between mb-3.5">
          <div>
            <h3 className="text-base font-bold text-surface-100">
              {supplier ? 'Edit Supplier' : 'Add New Supplier'}
            </h3>
            <p className="text-[11px] text-surface-400 mt-0.5">Fill in the supplier, distributor, or vendor details</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-surface-400 hover:text-surface-200 hover:bg-surface-700 cursor-pointer">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-danger-500/10 border border-danger-500/30 text-danger-400 text-sm">{error}</div>
        )}

        <form onSubmit={handleSubmit} className="space-y-2.5">
          {/* Name & Department (2-col) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-surface-300 mb-1">
                Supplier Name <span className="text-danger-400">*</span>
              </label>
              <input
                type="text"
                value={form.name}
                onChange={e => setField('name', e.target.value)}
                className="form-input text-xs"
                placeholder="e.g. San Miguel Foods, Ate Rosa"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-surface-300 mb-1">
                Business Department
              </label>
              <select
                value={form.business_type ?? 'all'}
                onChange={e => setField('business_type', e.target.value)}
                className="form-input text-xs"
              >
                <option value="all">All Businesses (General)</option>
                {departments.map(d => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Contact Person */}
            <div>
              <label className="block text-xs font-semibold text-surface-300 mb-1">Contact Person</label>
              <input
                type="text"
                value={form.contact_person}
                onChange={e => setField('contact_person', e.target.value)}
                className="form-input"
                placeholder="e.g. Juan dela Cruz"
              />
            </div>

            {/* Phone */}
            <div>
              <label className="block text-xs font-semibold text-surface-300 mb-1">Phone / Mobile</label>
              <input
                type="tel"
                value={form.phone}
                onChange={e => setField('phone', e.target.value)}
                className="form-input"
                placeholder="e.g. 09XX-XXX-XXXX"
              />
            </div>
          </div>

          {/* Address */}
          <div>
            <label className="block text-xs font-semibold text-surface-300 mb-1">Address</label>
            <input
              type="text"
              value={form.address}
              onChange={e => setField('address', e.target.value)}
              className="form-input"
              placeholder="e.g. Brgy. Sta. Cruz, Marikina City"
            />
          </div>

          {/* Email */}
          <div>
            <label className="block text-xs font-semibold text-surface-300 mb-1">Email (Optional)</label>
            <input
              type="email"
              value={form.email ?? ''}
              onChange={e => setField('email', e.target.value)}
              className="form-input"
              placeholder="e.g. supplier@email.com"
            />
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-surface-300 mb-1">Notes / Terms</label>
            <textarea
              value={form.notes ?? ''}
              onChange={e => setField('notes', e.target.value)}
              className="form-input"
              rows={2}
              placeholder="e.g. Every morning 7am delivery. Payment weekly on Friday."
            />
          </div>

          {/* Active Toggle */}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={e => setField('is_active', e.target.checked)}
              className="w-4 h-4 rounded bg-surface-700 border-surface-600 text-primary-600 focus:ring-primary-500/50"
            />
            <span className="text-sm text-surface-200">Active (visible in Reorder suggestions)</span>
          </label>

          {/* Actions */}
          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 rounded-xl bg-surface-700 text-surface-200 text-sm font-medium hover:bg-surface-600 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 px-4 py-2.5 rounded-xl bg-primary-600 text-white text-sm font-semibold hover:bg-primary-500 disabled:opacity-50 transition-colors cursor-pointer shadow-lg shadow-primary-600/20"
            >
              {saving ? 'Saving...' : supplier ? 'Save Changes' : 'Create Supplier'}
            </button>
          </div>
        </form>
    </AnchoredPopover>
  );
}
