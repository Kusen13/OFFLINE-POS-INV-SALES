/**
 * Customers & Suki Utang Page (Talaan ng Utang)
 * 
 * Features:
 * - Summary metric cards (Total Receivables, Active Debtors, Collected Today)
 * - Customer list with filter (All, May Utang Lamang, Bayad Na)
 * - Search by name, phone, or address
 * - Partial or Full Debt Payment modal with automatic receipt generation
 * - Transaction Ledger modal showing full history of charges and payments
 * - Add/Edit Suki modal
 * - Offline-capable via IndexedDB with automatic server sync
 */

import { useState, useEffect, useMemo } from 'react';
import { formatCurrency } from '../../utils/currency';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';
import { getAllCustomers, getCustomerWithLedger, saveCustomer, recordCustomerPayment } from '../../db/customerRepository';
import { api } from '../../api/client';
import type { Customer, CustomerLedgerEntry } from '../../types/customer';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import { getAllBusinessDepartments } from '../../utils/businessStorage';

export function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'debtors' | 'settled' | 'overdue'>('all');
  const [selectedBusiness, setSelectedBusiness] = useState<string>('all');

  // Departments for dynamic business labeling
  const [departments, setDepartments] = useState(() => getAllBusinessDepartments());
  useEffect(() => {
    const handleDeptChange = () => setDepartments(getAllBusinessDepartments());
    window.addEventListener('pos_departments_updated', handleDeptChange);
    return () => window.removeEventListener('pos_departments_updated', handleDeptChange);
  }, []);

  const deptMap = useMemo(() => new Map(departments.map(d => [d.id, d])), [departments]);

  // Modals state
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [payingCustomer, setPayingCustomer] = useState<Customer | null>(null);
  const [ledgerCustomer, setLedgerCustomer] = useState<{ customer: Customer; ledger: CustomerLedgerEntry[] } | null>(null);
  const [lastPaymentReceipt, setLastPaymentReceipt] = useState<any | null>(null);

  // Form state
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    address: '',
    credit_limit: '',
    initial_balance: '',
    notes: '',
    business_type: 'all',
  });

  // Payment form state
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'GCash'>('Cash');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notification, setNotification] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 3500);
  };

  useEffect(() => {
    loadCustomers();
    const handleUpdate = () => loadCustomers();
    window.addEventListener('pos_customers_updated', handleUpdate);
    return () => window.removeEventListener('pos_customers_updated', handleUpdate);
  }, []);

  async function loadCustomers() {
    try {
      setLoading(true);
      // Try fetching from server first if online
      if (navigator.onLine) {
        try {
          const res = await api.get<{ success: boolean; data: { customers: Customer[] } }>('/customers');
          if (res.data?.customers) {
            setCustomers(res.data.customers);
            setLoading(false);
            return;
          }
        } catch (_) {}
      }
      // Local fallback
      const local = await getAllCustomers();
      setCustomers(local);
    } finally {
      setLoading(false);
    }
  }

  // Business badge counts
  const businessCounts = useMemo(() => {
    const counts: Record<string, number> = { all: customers.length };
    customers.forEach(c => {
      const bt = c.business_type || 'all';
      counts[bt] = (counts[bt] || 0) + 1;
    });
    return counts;
  }, [customers]);

  // Scoped customers by selected business
  const scopedCustomers = useMemo(() => {
    if (selectedBusiness === 'all') return customers;
    return customers.filter(c => (c.business_type || 'all') === selectedBusiness || c.business_type === 'all');
  }, [customers, selectedBusiness]);

  // Derived summaries (scoped to business)
  const totalReceivables = useMemo(() => {
    return scopedCustomers.reduce((sum, c) => sum + (c.current_balance > 0 ? c.current_balance : 0), 0);
  }, [scopedCustomers]);

  const debtorCount = useMemo(() => {
    return scopedCustomers.filter(c => c.current_balance > 0).length;
  }, [scopedCustomers]);

  const settledCount = useMemo(() => {
    return scopedCustomers.filter(c => c.current_balance <= 0).length;
  }, [scopedCustomers]);

  // Debt Aging Analysis (0-15d Current, 16-30d Attention, 30d+ Overdue)
  const agingAnalysis = useMemo(() => {
    let current = 0;
    let attention = 0;
    let overdue = 0;
    let overdueCount = 0;

    for (const cust of scopedCustomers) {
      if (cust.current_balance > 0) {
        const d = new Date(cust.updated_at || cust.created_at);
        const days = Math.max(0, Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24)));
        if (days > 30) {
          overdue += cust.current_balance;
          overdueCount++;
        } else if (days > 15) {
          attention += cust.current_balance;
        } else {
          current += cust.current_balance;
        }
      }
    }
    return { current, attention, overdue, overdueCount };
  }, [scopedCustomers]);

  // Filtered customer list
  const filteredCustomers = useMemo(() => {
    return scopedCustomers.filter(c => {
      const matchesSearch =
        c.name.toLowerCase().includes(search.toLowerCase()) ||
        (c.phone && c.phone.toLowerCase().includes(search.toLowerCase())) ||
        (c.address && c.address.toLowerCase().includes(search.toLowerCase()));

      if (!matchesSearch) return false;
      if (filter === 'debtors') return c.current_balance > 0;
      if (filter === 'settled') return c.current_balance <= 0;
      if (filter === 'overdue') {
        if (c.current_balance <= 0) return false;
        const d = new Date(c.updated_at || c.created_at);
        const days = Math.max(0, Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24)));
        return days > 30;
      }
      return true;
    });
  }, [scopedCustomers, search, filter]);

  // Open Add/Edit Modal
  function handleOpenAddEdit(c?: Customer) {
    if (c) {
      setEditingCustomer(c);
      setFormData({
        name: c.name,
        phone: c.phone || '',
        address: c.address || '',
        credit_limit: c.credit_limit ? String(c.credit_limit) : '',
        initial_balance: '',
        notes: c.notes || '',
        business_type: c.business_type || 'all',
      });
    } else {
      setEditingCustomer(null);
      setFormData({
        name: '',
        phone: '',
        address: '',
        credit_limit: '2000',
        initial_balance: '',
        notes: '',
        business_type: selectedBusiness !== 'all' ? selectedBusiness : 'all',
      });
    }
    setShowAddModal(true);
  }

  // Save Suki / Customer
  async function handleSaveCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!formData.name.trim()) return;

    try {
      setIsSubmitting(true);
      await saveCustomer({
        id: editingCustomer?.id,
        name: formData.name.trim(),
        phone: formData.phone.trim() || undefined,
        address: formData.address.trim() || undefined,
        credit_limit: parseFloat(formData.credit_limit) || 0,
        initial_balance: parseFloat(formData.initial_balance) || 0,
        notes: formData.notes.trim() || undefined,
        business_type: formData.business_type || 'all',
      });

      setShowAddModal(false);
      showToast(editingCustomer ? 'Customer information updated' : 'Customer successfully registered');
      loadCustomers();
    } catch (err: any) {
      showToast('Error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  // Open Pay Modal
  function handleOpenPay(c: Customer) {
    setPayingCustomer(c);
    setPaymentAmount(String(c.current_balance > 0 ? c.current_balance : ''));
    setPaymentMethod('Cash');
    setPaymentNotes('');
  }

  // Submit Payment
  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payingCustomer) return;
    const amt = parseFloat(paymentAmount);
    if (!amt || amt <= 0) {
      showToast('Please enter a valid payment amount');
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await recordCustomerPayment(payingCustomer.id, amt, paymentMethod, paymentNotes || 'Customer debt payment');
      
      setLastPaymentReceipt({
        receiptNumber: res.paymentReceipt,
        customerName: payingCustomer.name,
        amountPaid: amt,
        previousBalance: payingCustomer.current_balance,
        remainingBalance: res.newBalance,
        method: paymentMethod,
        date: new Date().toLocaleString('en-PH'),
      });

      setPayingCustomer(null);
      showToast(`Payment recorded: ₱${amt.toFixed(2)} for ${payingCustomer.name}!`);
      loadCustomers();
    } catch (err: any) {
      showToast('Payment error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  // Open Ledger Modal
  async function handleOpenLedger(c: Customer) {
    const data = await getCustomerWithLedger(c.id);
    if (data) {
      setLedgerCustomer(data);
    }
  }

  // 1-Click Reminder for SMS / Messenger
  function handleCopyReminder(c: Customer) {
    const formattedBalance = formatCurrency(c.current_balance);
    const text = `Good day ${c.name}!\n\nThis is a friendly reminder regarding your outstanding balance of ${formattedBalance} with our store.\n\nThank you for your continuous patronage!`;
    navigator.clipboard.writeText(text).then(() => {
      showToast(`Payment reminder copied for ${c.name}! Ready to paste into SMS or chat.`);
    }).catch(() => {
      showToast('Could not access clipboard. Please copy manually from the ledger.');
    });
  }

  // 1-Click Detailed Statement for SMS / Messenger
  function handleCopyDetailedStatement(c: Customer, ledger: CustomerLedgerEntry[]) {
    const formattedBalance = formatCurrency(c.current_balance);
    const dateStr = new Date().toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
    
    let text = `CUSTOMER LEDGER STATEMENT\n`;
    text += `Customer: ${c.name}\n`;
    text += `Date: ${dateStr}\n`;
    text += `Current Balance: ${formattedBalance}\n`;
    if (c.credit_limit > 0) {
      text += `Credit Limit: ${formatCurrency(c.credit_limit)}\n`;
    }
    text += `\nRecent Transactions:\n`;

    const recent = ledger.slice(0, 5);
    if (recent.length === 0) {
      text += `(No transaction history found)\n`;
    } else {
      recent.forEach(e => {
        const typeStr = e.transaction_type === 'CHARGE' ? '[CHARGE] Receivable Charge' : '[PAYMENT] Payment Received';
        const dStr = new Date(e.created_at).toLocaleDateString('en-PH', { month: 'numeric', day: 'numeric' });
        text += `• ${dStr} - ${typeStr}: ${formatCurrency(e.amount)} (${e.notes || e.reference_id})\n`;
      });
    }

    text += `\nThank you for your continuous patronage!`;

    navigator.clipboard.writeText(text).then(() => {
      showToast(`Account statement copied for ${c.name}! Ready to paste.`);
    }).catch(() => {
      showToast('Could not access clipboard. Please try again.');
    });
  }

  // 1-Click Payment Receipt Copy for Messenger / SMS
  function handleCopyPaymentReceipt() {
    if (!lastPaymentReceipt) return;
    let storeName = 'OFFLINE POS STORE';
    try {
      const cfg = JSON.parse(localStorage.getItem('pos_app_settings') || '{}');
      if (cfg.store_name) storeName = cfg.store_name;
    } catch {}

    let text = `OFFICIAL PAYMENT RECEIPT\n`;
    text += `Store: ${storeName}\n`;
    text += `Date: ${lastPaymentReceipt.date}\n`;
    text += `Receipt #: ${lastPaymentReceipt.receiptNumber}\n`;
    text += `Customer: ${lastPaymentReceipt.customerName}\n`;
    text += `--------------------------------\n`;
    text += `Amount Paid: ${formatCurrency(lastPaymentReceipt.amountPaid)} (${lastPaymentReceipt.method})\n`;
    if (lastPaymentReceipt.previousBalance != null) {
      text += `Previous Balance: ${formatCurrency(lastPaymentReceipt.previousBalance)}\n`;
    }
    text += `Remaining Balance: ${formatCurrency(lastPaymentReceipt.remainingBalance)}\n`;
    text += `--------------------------------\n`;
    text += `Thank you for your payment!`;

    navigator.clipboard.writeText(text).then(() => {
      showToast(`Payment receipt copied to clipboard!`);
    }).catch(() => {
      showToast('Could not access clipboard. Please try again.');
    });
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-1.5 sm:space-y-2 animate-fade-in">
      {/* Toast Notification */}
      {notification && (
        <div className="fixed top-4 right-4 z-50 bg-emerald-600 text-white font-semibold px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 animate-bounce text-xs sm:text-sm">
          <span>{notification}</span>
        </div>
      )}

      {/* ── ROW 1: Title + Filter Pills + New Customer ── */}
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
        <div className="flex items-center justify-between sm:justify-start gap-1.5 w-full sm:w-auto min-w-0">
          <span className="text-sm font-bold text-surface-100 whitespace-nowrap shrink-0 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
            </svg>
            Credit & Receivables
          </span>

          {/* Mobile Primary CTA inline with Title */}
          <button
            type="button"
            onClick={() => handleOpenAddEdit()}
            className="sm:hidden h-7 px-3 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-[11px] font-semibold transition-colors shadow-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>New Customer</span>
          </button>

          {/* Desktop Filter Pills */}
          <div className="hidden sm:flex items-center bg-surface-900/80 border border-surface-800/50 rounded-lg p-0.5 overflow-x-auto no-scrollbar max-w-full">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                filter === 'all' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              All ({customers.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('debtors')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                filter === 'debtors' ? 'bg-rose-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              With Debt ({debtorCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter('settled')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                filter === 'settled' ? 'bg-emerald-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Settled ({settledCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter('overdue')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                filter === 'overdue' ? 'bg-rose-600 text-white shadow-xs' : 'text-rose-400/80 hover:text-rose-300'
              }`}
            >
              Overdue 30d+ ({agingAnalysis.overdueCount})
            </button>
          </div>
        </div>

        {/* Mobile Full-Width Filter Pills */}
        <div className="grid grid-cols-4 sm:hidden items-center bg-surface-900/80 border border-surface-800/50 rounded-lg p-0.5 w-full gap-0.5">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`h-6 px-1 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center truncate ${
              filter === 'all' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            All ({customers.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('debtors')}
            className={`h-6 px-1 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center truncate ${
              filter === 'debtors' ? 'bg-rose-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            Debt ({debtorCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('settled')}
            className={`h-6 px-1 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center truncate ${
              filter === 'settled' ? 'bg-emerald-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            Paid ({settledCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('overdue')}
            className={`h-6 px-1 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center truncate ${
              filter === 'overdue' ? 'bg-rose-600 text-white shadow-xs' : 'text-rose-400/80 hover:text-rose-300'
            }`}
          >
            30d+ ({agingAnalysis.overdueCount})
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleOpenAddEdit()}
            className="h-7 px-3 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-[11px] font-semibold transition-colors shadow-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>New Customer</span>
          </button>
        </div>
      </div>

      {/* Business Department Filter Ribbon */}
      <div className="flex-shrink-0">
        <BusinessFilterRibbon
          selectedBusiness={selectedBusiness}
          onSelectBusiness={setSelectedBusiness}
          counts={businessCounts}
        />
      </div>

      {/* ── ROW 2: Search + Single-Line Scrollable KPI Ribbon ── */}
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center gap-1.5">
        <div className="relative flex-1 min-w-[130px] sm:max-w-xs">
          <svg className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search customer (Name, Mobile, Address)..."
            className="w-full h-7 pl-7 pr-3 text-[11px] rounded-lg bg-surface-900/80 border border-surface-800/50 text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
          />
        </div>
        <div className="flex items-center gap-1 flex-wrap">
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Total Receivables</span>
          <span className="text-rose-400">{formatCurrency(totalReceivables)}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Debtors</span>
          <span className="text-amber-400">{debtorCount}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden sm:flex">
          <span className="text-surface-400">Settled</span>
          <span className="text-emerald-400">{settledCount}</span>
        </span>
        <span className="hidden sm:flex h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 items-center gap-1 text-[10px] font-bold shrink-0" title="Receivables 0-15 days old">
          <span className="text-surface-400">0-15d:</span>
          <span className="text-emerald-400">{formatCurrency(agingAnalysis.current)}</span>
        </span>
        <span className="hidden sm:flex h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 items-center gap-1 text-[10px] font-bold shrink-0" title="Receivables 16-30 days old">
          <span className="text-surface-400">16-30d:</span>
          <span className="text-amber-400">{formatCurrency(agingAnalysis.attention)}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-rose-500/30 bg-rose-500/10 flex items-center gap-1 text-[10px] font-bold shrink-0" title="Receivables more than 30 days overdue">
          <span className="text-rose-400">30d+ Overdue:</span>
          <span className="text-rose-300 font-extrabold">{formatCurrency(agingAnalysis.overdue)}</span>
        </span>
        </div>
      </div>

      {/* Main Table Container */}
      <div className="flex-1 min-h-[240px] sm:min-h-0 bg-surface-850/60 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-xs">
        {loading ? (
          <div className="flex-1 min-h-0 flex items-center justify-center py-16">
            <div className="flex flex-col items-center gap-2">
              <div className="w-8 h-8 border-3 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
              <p className="text-xs text-surface-400">Loading customer directory...</p>
            </div>
          </div>
        ) : filteredCustomers.length === 0 ? (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-12 text-center">
            <div className="w-10 h-10 rounded-full bg-surface-800 text-surface-400 flex items-center justify-center mb-2">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
              </svg>
            </div>
            <p className="text-surface-300 font-medium text-xs sm:text-sm">No customers found</p>
            <p className="text-surface-500 text-[11px] mt-0.5">Try searching with a different keyword or reset filters</p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-surface-900 border-b border-surface-800/60 z-10 shadow-xs">
                <tr className="text-[11px] font-bold text-surface-400 uppercase tracking-wider">
                  <th className="py-2 px-2.5 sm:px-3">Customer Name</th>
                  <th className="py-2 px-3 hidden lg:table-cell">Department</th>
                  <th className="py-2 px-3 hidden sm:table-cell">Contact & Address</th>
                  <th className="py-2 px-2 sm:px-3 text-right">Balance</th>
                  <th className="py-2 px-3 text-right hidden lg:table-cell">Credit Limit</th>
                  <th className="py-2 px-3 hidden lg:table-cell">Notes</th>
                  <th className="py-2 px-2 sm:px-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800/60 text-sm">
                  {filteredCustomers.map(c => {
                    const hasDebt = c.current_balance > 0;
                    const percentUsed = c.credit_limit > 0 ? (c.current_balance / c.credit_limit) * 100 : 0;
                    const isOverLimit = c.credit_limit > 0 && c.current_balance > c.credit_limit;
                    const dept = deptMap.get(c.business_type || 'all');

                    return (
                      <tr key={c.id} className="hover:bg-surface-800/30 transition-colors">
                        {/* Name */}
                        <td className="py-2 sm:py-3.5 px-2 sm:px-3 font-bold text-surface-100 max-w-[140px] sm:max-w-[155px] lg:max-w-none">
                          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                            <div className={`w-6 h-6 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-black text-[10px] sm:text-xs shrink-0 ${
                              hasDebt ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            }`}>
                              {c.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <span className="font-bold text-surface-100 text-xs sm:text-sm truncate block">{c.name}</span>
                              <span className="sm:hidden text-[10px] font-normal text-surface-400 truncate block">
                                {c.phone || (dept ? dept.name : 'All')}{c.credit_limit > 0 ? ` • Lim: ${formatCurrency(c.credit_limit)}` : ''}
                              </span>
                              {(c.loyalty_points ?? 0) > 0 && (
                                <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold inline-flex items-center gap-0.5">
                                  {c.loyalty_points} pts
                                </span>
                              )}
                              {isOverLimit && (
                                <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 font-semibold">
                                  Over Limit!
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Department */}
                        <td className="py-3.5 px-3 hidden lg:table-cell">
                          <span className="text-[10px] px-2 py-0.5 rounded bg-surface-800 text-surface-300 border border-surface-800/60 font-semibold whitespace-nowrap">
                            {dept ? dept.name : 'All Businesses'}
                          </span>
                        </td>

                        {/* Phone & Address */}
                        <td className="py-3.5 px-2.5 text-xs text-surface-300 hidden sm:table-cell max-w-[125px] lg:max-w-xs">
                          <div className="truncate">{c.phone || <span className="text-surface-500">—</span>}</div>
                          <div className="text-surface-400 text-[11px] truncate">{c.address || ''}</div>
                        </td>

                        {/* Balance + Aging Badge */}
                        <td className="py-2 sm:py-2.5 px-1.5 sm:px-3 text-right font-mono whitespace-nowrap">
                          <div className="flex flex-col sm:flex-row items-end sm:items-center justify-end gap-0.5 sm:gap-1.5">
                            <span className={`font-black text-xs sm:text-base ${hasDebt ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {formatCurrency(c.current_balance)}
                            </span>
                            {hasDebt && (() => {
                              const d = new Date(c.updated_at || c.created_at);
                              const days = Math.max(0, Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24)));
                              return (
                                <span className={`text-[9px] px-1.5 py-0.2 rounded font-bold border whitespace-nowrap ${
                                  days > 30
                                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 animate-pulse'
                                    : days > 15
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                }`}>
                                  {days > 30 ? `${days}d Overdue` : days > 15 ? `${days}d Due` : `${days}d`}
                                </span>
                              );
                            })()}
                          </div>
                        </td>

                        {/* Credit Limit */}
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-surface-400 hidden md:table-cell">
                          <div>{c.credit_limit > 0 ? formatCurrency(c.credit_limit) : 'No limit'}</div>
                          {c.credit_limit > 0 && (
                            <div className="w-20 ml-auto bg-surface-700 h-1.5 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full ${percentUsed > 90 ? 'bg-rose-500' : percentUsed > 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                style={{ width: `${Math.min(100, percentUsed)}%` }}
                              />
                            </div>
                          )}
                        </td>

                        {/* Notes */}
                        <td className="py-3.5 px-4 text-xs text-surface-400 max-w-[150px] truncate hidden lg:table-cell">
                          {c.notes || <span className="text-surface-600">—</span>}
                        </td>

                        {/* Actions */}
                        <td className="py-2 sm:py-2.5 px-1 sm:px-3">
                          <div className="flex items-center justify-end sm:justify-center gap-1">
                            {hasDebt && (
                              <button
                                onClick={() => handleOpenPay(c)}
                                className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[10px] sm:text-xs shadow-xs transition-all flex items-center gap-0.5 sm:gap-1 cursor-pointer active:scale-95 shrink-0"
                                title="Record Debt Payment"
                              >
                                <svg className="hidden sm:block w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                                </svg>
                                <span>Pay</span>
                              </button>
                            )}
                            {hasDebt && (
                              <button
                                onClick={() => handleCopyReminder(c)}
                                className="hidden sm:flex h-7 px-2 rounded-lg bg-surface-800 hover:bg-surface-700 text-amber-300 border border-amber-500/30 text-xs font-medium transition-all items-center gap-1 cursor-pointer active:scale-95 shrink-0"
                                title="Copy Reminder for SMS / Messenger"
                              >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                                </svg>
                                <span className="hidden xl:inline">Reminder</span>
                              </button>
                            )}
                            <button
                              onClick={() => handleOpenLedger(c)}
                              className="w-7 h-7 sm:w-auto sm:px-2 rounded-lg bg-surface-800 hover:bg-surface-700 text-sky-400 border border-surface-800/80 text-xs font-medium transition-colors flex items-center justify-center gap-1 cursor-pointer active:scale-95 shrink-0"
                              title="Customer Ledger Statement"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                              </svg>
                              <span className="hidden xl:inline">Ledger</span>
                            </button>
                            <button
                              onClick={() => handleOpenAddEdit(c)}
                              className="w-7 h-7 rounded-lg text-surface-400 hover:text-surface-200 hover:bg-surface-800 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                              title="Edit Customer Details"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
        )}
      </div>

      {/* ── ANCHORED POPOVER: RECORD DEBT PAYMENT ────────────────────────────────────── */}
      <AnchoredPopover
        isOpen={Boolean(payingCustomer)}
        onClose={() => setPayingCustomer(null)}
        width={380}
        className="p-0 overflow-hidden"
      >
        {payingCustomer && (
          <div>
            <div className="px-4 py-3 bg-emerald-950/70 border-b border-emerald-500/30 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">Debt Collection</span>
                <h3 className="text-sm font-bold text-surface-50 mt-0.5">Record Payment: {payingCustomer.name}</h3>
              </div>
              <button type="button" onClick={() => setPayingCustomer(null)} className="p-1 rounded-lg text-surface-400 hover:text-surface-200 cursor-pointer">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <form onSubmit={handleSubmitPayment} className="p-5 space-y-4">
              {/* Current Debt Card */}
              <div className="p-3.5 rounded-xl bg-surface-800/80 border border-surface-800/70 flex items-center justify-between">
                <div>
                  <span className="text-xs text-surface-400 block font-medium">Outstanding Balance:</span>
                  <div className="text-2xl font-black text-rose-400 font-mono mt-0.5">
                    {formatCurrency(payingCustomer.current_balance)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPaymentAmount(String(payingCustomer.current_balance))}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 text-xs font-bold hover:bg-emerald-600/30 transition-colors cursor-pointer"
                >
                  Pay Full Balance
                </button>
              </div>

              {/* Payment Amount Input */}
              <div>
                <label className="block text-xs font-bold text-surface-300 uppercase mb-1.5">
                  Payment Amount (₱)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={paymentAmount}
                  onChange={e => setPaymentAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full text-2xl font-bold font-mono text-center py-3 px-4 rounded-xl bg-surface-800 border-2 border-surface-600 focus:border-emerald-500 text-surface-50 focus:outline-none"
                  autoFocus
                />
              </div>

              {/* Quick Preset Buttons */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {[50, 100, 200, 500].map(amt => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setPaymentAmount(String(amt))}
                    className="py-2 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-200 border border-surface-800/80 text-xs font-bold transition-colors cursor-pointer"
                  >
                    ₱{amt}
                  </button>
                ))}
              </div>

              {/* Payment Method */}
              <div>
                <label className="block text-xs font-bold text-surface-300 uppercase mb-1.5">
                  Payment Method
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('Cash')}
                    className={`py-2 rounded-lg font-semibold text-xs border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      paymentMethod === 'Cash'
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                        : 'bg-surface-800 text-surface-300 border-surface-800/60 hover:bg-surface-700'
                    }`}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                    <span>Cash</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('GCash')}
                    className={`py-2 rounded-lg font-semibold text-xs border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      paymentMethod === 'GCash'
                        ? 'bg-sky-600 text-white border-sky-500 shadow-xs'
                        : 'bg-surface-800 text-surface-300 border-surface-800/60 hover:bg-surface-700'
                    }`}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                    </svg>
                    <span>GCash</span>
                  </button>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-bold text-surface-300 uppercase mb-1.5">
                  Notes / Remarks (Optional)
                </label>
                <input
                  type="text"
                  value={paymentNotes}
                  onChange={e => setPaymentNotes(e.target.value)}
                  placeholder="e.g. Partial payment kinsenas..."
                  className="w-full px-3 py-2 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Remaining Balance Preview */}
              {parseFloat(paymentAmount) > 0 && (
                <div className="p-3 rounded-xl bg-surface-800/50 border border-surface-800/60 text-center">
                  <span className="text-xs text-surface-400 font-medium">Remaining Balance After Payment:</span>
                  <div className="text-lg font-black text-surface-100 font-mono mt-0.5">
                    {formatCurrency(Math.max(0, payingCustomer.current_balance - parseFloat(paymentAmount)))}
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingCustomer(null)}
                  className="flex-1 py-3 rounded-xl bg-surface-800 text-surface-300 font-semibold hover:bg-surface-700 transition-colors text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !parseFloat(paymentAmount)}
                  className="flex-[2] py-3 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-500 disabled:opacity-40 transition-all text-sm shadow-lg shadow-emerald-600/30 cursor-pointer"
                >
                  {isSubmitting ? 'Recording...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        )}
      </AnchoredPopover>

      {/* ── ANCHORED POPOVER: PAYMENT RECEIPT ────────────────────────────────────────── */}
      <AnchoredPopover
        isOpen={Boolean(lastPaymentReceipt)}
        onClose={() => setLastPaymentReceipt(null)}
        width={340}
        className="text-center space-y-3"
      >
        {lastPaymentReceipt && (
          <>
            <div className="w-12 h-12 mx-auto rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-2xl font-bold no-print">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
            </div>
            
            {/* Printable Thermal Receipt Container */}
            <div id="thermal-receipt" className="p-3 rounded-xl bg-surface-800/80 border border-surface-800/80 space-y-2 text-left text-xs font-mono">
              <div className="text-center pb-2 border-b border-dashed border-surface-800/70">
                <p className="font-bold text-surface-100 uppercase text-xs">
                  {(() => {
                    try {
                      const cfg = JSON.parse(localStorage.getItem('pos_app_settings') || '{}');
                      return cfg.store_name || 'OFFLINE POS STORE';
                    } catch {
                      return 'OFFLINE POS STORE';
                    }
                  })()}
                </p>
                <p className="text-[11px] text-surface-300 font-sans mt-0.5 font-bold">PAYMENT RECEIPT (CREDIT SETTLEMENT)</p>
                <p className="text-[10px] text-surface-400 mt-0.5">{lastPaymentReceipt.receiptNumber}</p>
                <p className="text-[10px] text-surface-400">{lastPaymentReceipt.date}</p>
              </div>

              <div className="space-y-1.5 pt-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-surface-400">Customer:</span>
                  <span className="font-bold text-surface-100">{lastPaymentReceipt.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-surface-400">Amount Paid:</span>
                  <span className="font-bold text-emerald-400 text-sm">{formatCurrency(lastPaymentReceipt.amountPaid)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-surface-400">Method:</span>
                  <span className="text-surface-200">{lastPaymentReceipt.method}</span>
                </div>
                <div className="flex justify-between border-t border-dashed border-surface-800/70 pt-2">
                  <span className="text-surface-400">Remaining Balance:</span>
                  <span className="font-black text-rose-300 text-sm">{formatCurrency(lastPaymentReceipt.remainingBalance)}</span>
                </div>
              </div>

              <div className="text-center text-[10px] text-surface-400 pt-3 border-t border-dashed border-surface-800/70">
                Thank you for your business!
              </div>
            </div>

            <div className="flex flex-col gap-2 no-print">
              <button
                onClick={handleCopyPaymentReceipt}
                className="w-full py-2.5 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 font-semibold text-xs border border-sky-500/30 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                title="Copy receipt summary to send via SMS or chat"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
                <span>Copy for Messenger / SMS</span>
              </button>
              <div className="flex gap-2">
                <button
                  onClick={() => window.print()}
                  className="flex-1 py-2 rounded-xl bg-surface-800 text-surface-200 font-semibold hover:bg-surface-700 text-xs border border-surface-800/70 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                  </svg>
                  <span>Print</span>
                </button>
                <button
                  onClick={() => setLastPaymentReceipt(null)}
                  className="flex-1 py-2 rounded-xl bg-primary-600 text-white font-semibold hover:bg-primary-500 text-xs shadow-xs cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </>
        )}
      </AnchoredPopover>

      {/* ── MODAL: CUSTOMER STATEMENT & LEDGER ───────────────────── */}
      {ledgerCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-2xl bg-surface-900 border border-surface-800/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 bg-surface-800/80 border-b border-surface-800/70 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-sky-400 uppercase tracking-wider">Ledger Statement</span>
                <h3 className="text-lg font-bold text-surface-50 mt-0.5">{ledgerCustomer.customer.name}</h3>
                <p className="text-xs text-surface-400">
                  Current Balance: <span className="font-bold text-rose-400 font-mono">{formatCurrency(ledgerCustomer.customer.current_balance)}</span>
                  <span className="mx-2">•</span>
                  Loyalty Points: <span className="font-semibold text-amber-300 font-mono">{ledgerCustomer.customer.loyalty_points || 0} pts</span>
                </p>
              </div>
              <button onClick={() => setLedgerCustomer(null)} className="p-1 rounded-lg text-surface-400 hover:text-surface-200 cursor-pointer">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {ledgerCustomer.ledger.length === 0 ? (
                <div className="text-center py-12 text-surface-400">
                  <div className="w-10 h-10 rounded-full bg-surface-800 text-surface-400 flex items-center justify-center mx-auto mb-2">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  </div>
                  <p className="mt-2 text-sm font-medium">No recorded transactions for this customer.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {ledgerCustomer.ledger.map((entry, idx) => {
                    const isCharge = entry.transaction_type === 'CHARGE';
                    return (
                      <div
                        key={entry.uuid || idx}
                        className={`p-3.5 rounded-xl border flex items-center justify-between transition-colors ${
                          isCharge
                            ? 'bg-rose-950/20 border-rose-500/30'
                            : 'bg-emerald-950/20 border-emerald-500/30'
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              isCharge ? 'bg-rose-500/30 text-rose-300' : 'bg-emerald-500/30 text-emerald-300'
                            }`}>
                              {isCharge ? 'CHARGE' : 'PAYMENT'}
                            </span>
                            <span className="text-xs text-surface-400 font-mono">{entry.reference_id}</span>
                          </div>
                          <p className="text-xs text-surface-300 font-medium">{entry.notes || 'No remarks'}</p>
                          <p className="text-[11px] text-surface-500">{new Date(entry.created_at).toLocaleString('en-PH')}</p>
                        </div>

                        <div className="text-right font-mono">
                          <span className={`text-base font-bold ${isCharge ? 'text-rose-400' : 'text-emerald-400'}`}>
                            {isCharge ? '+' : '-'}{formatCurrency(entry.amount)}
                          </span>
                          <div className="text-[11px] text-surface-400 font-sans">
                            Balance: <span className="font-mono text-surface-200">{formatCurrency(entry.balance_after)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="p-4 bg-surface-800/60 border-t border-surface-800/70 flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => handleCopyDetailedStatement(ledgerCustomer.customer, ledgerCustomer.ledger)}
                className="px-3.5 py-2 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/40 text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
                title="Copy statement to paste in Messenger or SMS"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
                <span>Copy Statement (Messenger / SMS)</span>
              </button>
              <button
                onClick={() => setLedgerCustomer(null)}
                className="px-5 py-2 rounded-xl bg-surface-700 text-surface-200 font-semibold hover:bg-surface-600 text-sm transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── ANCHORED POPOVER: BAGONG SUKI O I-EDIT ────────────────────────────────────── */}
      <AnchoredPopover
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        width={480}
        className="p-0 overflow-hidden"
      >
            <div className="px-4 py-3 bg-surface-800/80 border-b border-surface-800/70 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-primary-400 uppercase tracking-wider">Customer Management</span>
                <h3 className="text-sm font-bold text-surface-50 mt-0.5">
                  {editingCustomer ? 'Edit Customer Details' : '+ Register New Customer'}
                </h3>
              </div>
              <button type="button" onClick={() => setShowAddModal(false)} className="p-1 rounded-lg text-surface-400 hover:text-surface-200 cursor-pointer">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="p-4 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-surface-300 uppercase mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g. Aling Nena, Kuya Jun"
                    className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs focus:outline-none focus:border-primary-500"
                    autoFocus
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-surface-300 uppercase mb-1">
                    Business Department
                  </label>
                  <select
                    value={formData.business_type}
                    onChange={e => setFormData({ ...formData, business_type: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs focus:outline-none focus:border-primary-500"
                  >
                    <option value="all">All Businesses (General)</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-surface-300 uppercase mb-1">
                    Mobile Number
                  </label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={e => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="09xx-xxx-xxxx"
                    className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs focus:outline-none focus:border-primary-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-surface-300 uppercase mb-1">
                    Credit Limit (₱)
                  </label>
                  <input
                    type="number"
                    step="50"
                    min="0"
                    value={formData.credit_limit}
                    onChange={e => setFormData({ ...formData, credit_limit: e.target.value })}
                    placeholder="2000"
                    className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs font-mono focus:outline-none focus:border-primary-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-surface-300 uppercase mb-1">
                    Address / Area
                  </label>
                  <input
                    type="text"
                    value={formData.address}
                    onChange={e => setFormData({ ...formData, address: e.target.value })}
                    placeholder="e.g. Kanto St., Purok 2"
                    className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs focus:outline-none focus:border-primary-500"
                  />
                </div>

                {!editingCustomer ? (
                  <div>
                    <label className="block text-[11px] font-bold text-amber-400 uppercase mb-1">
                      Starting Balance (₱)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={formData.initial_balance}
                      onChange={e => setFormData({ ...formData, initial_balance: e.target.value })}
                      placeholder="0.00"
                      className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs font-mono focus:outline-none focus:border-amber-500"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-bold text-surface-300 uppercase mb-1">
                      Notes / Remarks
                    </label>
                    <input
                      type="text"
                      value={formData.notes}
                      onChange={e => setFormData({ ...formData, notes: e.target.value })}
                      placeholder="Optional notes..."
                      className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs focus:outline-none focus:border-primary-500"
                    />
                  </div>
                )}
              </div>

              {!editingCustomer && (
                <div>
                  <label className="block text-[11px] font-bold text-surface-300 uppercase mb-1">
                    Notes / Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    value={formData.notes}
                    onChange={e => setFormData({ ...formData, notes: e.target.value })}
                    placeholder="e.g. Regular wholesale customer, bi-weekly payment..."
                    className="w-full px-3 py-1.5 rounded-xl bg-surface-800 border border-surface-800/80 text-surface-100 text-xs focus:outline-none focus:border-primary-500"
                  />
                </div>
              )}

              <div className="flex gap-2 pt-1.5">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="flex-1 py-3 rounded-xl bg-surface-800 text-surface-300 font-semibold hover:bg-surface-700 text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-[2] py-3 rounded-xl bg-primary-600 text-white font-bold hover:bg-primary-500 text-sm shadow-lg shadow-primary-600/30 cursor-pointer"
                >
                  {isSubmitting ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
      </AnchoredPopover>
    </div>
  );
}
