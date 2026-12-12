import React, { useState, useEffect } from 'react';
import { Package, AlertTriangle, CheckCircle, XCircle, Search, ChevronDown, ChevronUp, Save, Plus, Minus } from 'lucide-react';

// ── The bill behind a stock-history entry (purchase order or sale), opened in a window ──────────
const inr = (n: number) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const looksLikeBill = (reason: string) => /\bPO-\d{4}-\d+|\bSALE-\d+|\bTAGSORD-|\border\b|\bsale\b/i.test(reason || '');

function BillModal({ reason, productId, productName, billId, onClose }: { reason: string; productId: string; productName: string; billId?: string; onClose: () => void }) {
  const [state, setState] = useState<{ loading: boolean; error: string; bill: any | null }>({ loading: true, error: '', bill: null });
  useEffect(() => {
    let cancel = false;
    fetch(billId ? `/api/inventory?action=bill&kind=po&id=${encodeURIComponent(billId)}&reason=${encodeURIComponent(reason)}` : `/api/inventory?action=bill&reason=${encodeURIComponent(reason)}`)
      .then(r => r.json())
      .then(d => { if (!cancel) setState({ loading: false, error: d.found ? '' : (d.message || 'Bill not found.'), bill: d.found ? d : null }); })
      .catch(() => { if (!cancel) setState({ loading: false, error: 'Could not load the bill. Please try again.', bill: null }); });
    return () => { cancel = true; };
  }, [reason, billId]);

  const b = state.bill;
  const isPurchase = b?.kind === 'purchase';
  const phoneDigits = String(b?.party?.contact || '').replace(/[^0-9]/g, '');
  const waNumber = phoneDigits.length === 10 ? `91${phoneDigits}` : phoneDigits;
  const dateText = b?.date ? new Date(b.date).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-3" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">{b ? (isPurchase ? 'Purchase order' : 'Sale bill') : 'Bill'}</p>
            <p className="text-lg font-black text-gray-900 truncate">{b?.number || (state.loading ? 'Loading…' : 'Not found')}</p>
            {b && <p className="text-[11px] text-gray-500 font-bold">{dateText}{b.status ? ` · ${b.status}` : ''}</p>}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-xl leading-none">✕</button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          <p className="text-[11px] text-gray-400">From the stock entry: <span className="font-bold text-gray-600">“{reason}”</span></p>
          {state.loading && <p className="text-sm font-bold text-gray-400 animate-pulse py-8 text-center">Loading the bill…</p>}
          {state.error && <p className="text-sm font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-4">{state.error}</p>}

          {b && (
            <>
              <div className={`rounded-xl p-3 border-2 ${isPurchase ? 'border-blue-100 bg-blue-50/50' : 'border-green-100 bg-green-50/50'}`}>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-500">{b.party.role}</p>
                <p className="text-base font-black text-gray-900">{b.party.name || '— name not recorded —'}</p>
                {b.party.contact && (
                  <p className="text-xs font-bold text-gray-600 mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                    <a href={`tel:${phoneDigits}`} className="hover:text-[#FA5600]">📞 {b.party.contact}</a>
                    {phoneDigits.length >= 10 && <a href={`https://wa.me/${waNumber}`} target="_blank" rel="noreferrer" className="text-green-600">WhatsApp</a>}
                  </p>
                )}
                {b.party.email && <p className="text-xs text-gray-500">{b.party.email}</p>}
                {b.party.address && <p className="text-xs text-gray-500 mt-0.5">{b.party.address}</p>}
              </div>

              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="grid grid-cols-12 gap-2 px-3 py-2 bg-gray-50 text-[10px] font-black uppercase tracking-widest text-gray-500">
                  <span className="col-span-6">Item</span><span className="col-span-2 text-right">Qty</span><span className="col-span-2 text-right">{isPurchase ? 'Cost' : 'Price'}</span><span className="col-span-2 text-right">Total</span>
                </div>
                {b.items.map((it: any, i: number) => {
                  const mine = (it.productId && it.productId === productId) || (!it.productId && it.name === productName);
                  return (
                    <div key={i} className={`grid grid-cols-12 gap-2 px-3 py-2 border-t border-gray-100 items-center text-xs ${mine ? 'bg-orange-50' : ''}`}>
                      <span className={`col-span-6 font-bold truncate ${mine ? 'text-[#FA5600]' : 'text-gray-800'}`} title={it.name}>{it.name}{mine ? '  ◀ this item' : ''}</span>
                      <span className="col-span-2 text-right font-black text-gray-800">{it.qty}</span>
                      <span className="col-span-2 text-right text-gray-500">{inr(it.price)}</span>
                      <span className="col-span-2 text-right font-black text-gray-800">{inr(it.total)}</span>
                    </div>
                  );
                })}
              </div>

              <div className="text-xs space-y-1 bg-gray-50 rounded-xl p-3">
                <div className="flex justify-between"><span className="text-gray-500 font-bold">Items total</span><span className="font-black">{inr(b.totals.itemsTotal)}</span></div>
                {isPurchase && b.totals.transport > 0 && <div className="flex justify-between"><span className="text-gray-500 font-bold">Transport{b.transportPaymentMode ? ` (${b.transportPaymentMode})` : ''}</span><span className="font-black">{inr(b.totals.transport)}</span></div>}
                {!isPurchase && b.totals.discount > 0 && <div className="flex justify-between"><span className="text-gray-500 font-bold">Discount</span><span className="font-black text-red-500">−{inr(b.totals.discount)}</span></div>}
                {!isPurchase && b.totals.tax > 0 && <div className="flex justify-between"><span className="text-gray-500 font-bold">Tax</span><span className="font-black">{inr(b.totals.tax)}</span></div>}
                <div className="flex justify-between text-sm border-t border-gray-200 pt-1.5"><span className="font-black">Bill total</span><span className="font-black text-[#FA5600]">{inr(b.totals.total)}</span></div>
                {isPurchase && (
                  <>
                    <div className="flex justify-between"><span className="text-gray-500 font-bold">Paid</span><span className="font-black text-green-600">{inr(b.totals.paid)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500 font-bold">Balance due</span><span className={`font-black ${b.totals.due > 0 ? 'text-red-500' : 'text-gray-500'}`}>{inr(b.totals.due)}</span></div>
                  </>
                )}
                {!isPurchase && b.payment?.mode && (
                  <div className="flex justify-between"><span className="text-gray-500 font-bold">Payment</span><span className="font-black uppercase">{b.payment.mode}{b.payment.mode === 'mixed' ? ` (cash ${inr(b.payment.mixedCash)} + ${b.payment.mixedOtherMode} ${inr(b.payment.mixedOther)})` : ''}</span></div>
                )}
              </div>
              {b.notes && <p className="text-xs text-gray-500 bg-gray-50 rounded-xl p-3"><b>Notes:</b> {b.notes}</p>}
            </>
          )}
        </div>
        <div className="p-3 border-t border-gray-100"><button onClick={onClose} className="w-full py-2.5 bg-gray-100 text-gray-600 font-black text-xs uppercase tracking-widest rounded-xl hover:bg-gray-200">Close</button></div>
      </div>
    </div>
  );
}

interface StockData {
  sku: string;
  currentStock: number;
  reservedStock: number;
  availableStock: number;
  lowStockAlert: number;
  costPrice: number;
  unit: string;
  trackInventory: boolean;
  isInStock: boolean;
  isLowStock: boolean;
  adjustmentLog: { adjustment: number; reason: string; date: string; stockAfter: number }[];
  updatedAt?: string;
}

interface ProductInventory {
  _id: string;
  name: string;
  category: string;
  subCategory?: string;
  price: number;
  originalPrice: number;
  discountedPrice?: number;
  image?: string;
  stock: StockData;
}

type FilterType = 'all' | 'in_stock' | 'out_of_stock' | 'low_stock' | 'untracked';

export function InventoryEmbed() {
  const [products, setProducts] = useState<ProductInventory[]>([]);
  const [loading, setLoading] = useState(true);
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<FilterType>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [billView, setBillView] = useState<{ reason: string; productId: string; productName: string; billId?: string } | null>(null);   // stock entry whose bill is open
  const [showAllHistory, setShowAllHistory] = useState<Set<string>>(new Set());
  // Full history of the open item: sales + edits + manual changes + purchase receipts (the item's own log has no purchases)
  const [history, setHistory] = useState<Record<string, { loading: boolean; entries: any[] | null }>>({});
  const openProduct = products.find(p => p._id === expandedId);
  const openLogLen = openProduct?.stock?.adjustmentLog?.length ?? 0;
  useEffect(() => {
    if (!expandedId) return;
    let cancel = false;
    setHistory(h => ({ ...h, [expandedId]: { loading: true, entries: h[expandedId]?.entries ?? null } }));
    fetch(`/api/inventory?action=stockHistory&productId=${encodeURIComponent(expandedId)}`)
      .then(r => r.json())
      .then(d => { if (!cancel) setHistory(h => ({ ...h, [expandedId]: { loading: false, entries: Array.isArray(d.entries) ? d.entries : null } })); })
      .catch(() => { if (!cancel) setHistory(h => ({ ...h, [expandedId]: { loading: false, entries: null } })); });
    return () => { cancel = true; };
  }, [expandedId, openLogLen]);
  const [editData, setEditData] = useState<Record<string, Partial<StockData>>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [adjustmentValues, setAdjustmentValues] = useState<Record<string, string>>({});
  const [adjustmentReasons, setAdjustmentReasons] = useState<Record<string, string>>({});
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const [message, setMessage] = useState({ text: '', type: '' });
  const [bulkToggling, setBulkToggling] = useState(false);
  const [quickToggling, setQuickToggling] = useState<string | null>(null);
  const [backfilling, setBackfilling] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [pricingScope, setPricingScope] = useState<'all' | 'category' | 'range' | 'individual' | 'po'>('all');
  const [pricingPOs, setPricingPOs] = useState<any[]>([]);
  const [pricingPOsLoading, setPricingPOsLoading] = useState(false);
  const [pricingSelectedPOId, setPricingSelectedPOId] = useState('');
  const [pricingPoRangeMin, setPricingPoRangeMin] = useState('');
  const [pricingPoRangeMax, setPricingPoRangeMax] = useState('');
  const [pricingCategories, setPricingCategories] = useState<Set<string>>(new Set());
  const [pricingRangeField, setPricingRangeField] = useState<'cost' | 'selling'>('cost');
  const [pricingRangeMin, setPricingRangeMin] = useState('');
  const [pricingRangeMax, setPricingRangeMax] = useState('');
  const [pricingSelectedIds, setPricingSelectedIds] = useState<Set<string>>(new Set());
  const [pricingIndividualSearch, setPricingIndividualSearch] = useState('');
  const [originalPercent, setOriginalPercent] = useState('30');
  const [discountedPercent, setDiscountedPercent] = useState('');
  const [pricingPreview, setPricingPreview] = useState<{ items: any[]; skipped: any[]; belowCostCount: number; originalPercent: number | null; discountedPercent: number | null } | null>(null);
  const [showBelowCostModal, setShowBelowCostModal] = useState(false);
  const [manualOverrides, setManualOverrides] = useState<Record<string, { originalPct?: string; discountedPct?: string }>>({});
  const [pricingLoading, setPricingLoading] = useState(false);
  const [pricingApplying, setPricingApplying] = useState(false);

  const fetchInventory = async () => {
    try {
      const res = await fetch('/api/inventory');
      const data = await res.json();
      setProducts(Array.isArray(data) ? data : []);
    } catch {
      showMessage('Failed to load inventory.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchInventory(); }, []);

  const showMessage = (text: string, type: string) => {
    setMessage({ text, type });
    setTimeout(() => setMessage({ text: '', type: '' }), 3000);
  };

  const getEdit = (id: string, product: ProductInventory) => {
    return editData[id] || {
      sku: product.stock.sku,
      currentStock: product.stock.currentStock,
      reservedStock: product.stock.reservedStock,
      lowStockAlert: product.stock.lowStockAlert,
      costPrice: product.stock.costPrice,
      unit: product.stock.unit,
      trackInventory: product.stock.trackInventory,
    };
  };

  const updateEdit = (id: string, field: string, value: any) => {
    setEditData(prev => ({ ...prev, [id]: { ...getEdit(id, products.find(p => p._id === id)!), [field]: value } }));
  };

  const handleSave = async (product: ProductInventory) => {
    setSaving(product._id);
    const data = getEdit(product._id, product);
    try {
      const res = await fetch('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product._id, ...data }),
      });
      if (!res.ok) throw new Error();
      setSaved(product._id);
      setTimeout(() => setSaved(null), 2500);
      showMessage(`✅ ${product.name} inventory saved!`, 'success');
      fetchInventory();
    } catch {
      showMessage('Failed to save. Please try again.', 'error');
    } finally {
      setSaving(null);
    }
  };

  const handleDeleteAdjustment = async (product: ProductInventory, logIndex: number) => {
    if (!confirm('Delete this adjustment entry?')) return;
    // logIndex is from the reversed display — convert back to original array index
    const originalIndex = product.stock.adjustmentLog.length - 1 - logIndex;
    try {
      const res = await fetch('/api/inventory', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product._id, action: 'deleteAdjustment', index: originalIndex }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      showMessage('Adjustment entry deleted.', 'success');
      fetchInventory();
    } catch (err: any) {
      showMessage(err.message || 'Failed to delete.', 'error');
    }
  };

  const handleAdjustment = async (product: ProductInventory, type: 'add' | 'subtract') => {
    const val = parseInt(adjustmentValues[product._id] || '0');
    if (!val || val <= 0) { showMessage('Enter a valid quantity.', 'error'); return; }
    const adjustment = type === 'add' ? val : -val;
    const reason = adjustmentReasons[product._id] || 'Manual adjustment';

    setAdjusting(product._id);
    try {
      const res = await fetch('/api/inventory', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product._id, adjustment, reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      showMessage(`✅ Stock ${type === 'add' ? 'added' : 'removed'}: ${val} ${product.stock.unit || 'pcs'}`, 'success');
      setAdjustmentValues(prev => ({ ...prev, [product._id]: '' }));
      setAdjustmentReasons(prev => ({ ...prev, [product._id]: '' }));
      fetchInventory();
    } catch (err: any) {
      showMessage(err.message || 'Adjustment failed.', 'error');
    } finally {
      setAdjusting(null);
    }
  };

  // Bulk enable/disable tracking on currently filtered products
  const bulkToggleTracking = async (enable: boolean) => {
    const targets = filtered.filter(p => p.stock.trackInventory !== enable);
    if (targets.length === 0) {
      showMessage(`All visible products already have tracking ${enable ? 'enabled' : 'disabled'}.`, 'error');
      return;
    }
    if (!confirm(`${enable ? 'Enable' : 'Disable'} tracking for ${targets.length} product(s)?`)) return;
    setBulkToggling(true);
    try {
      await Promise.all(targets.map(p =>
        fetch('/api/inventory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            productId: p._id,
            sku: p.stock.sku || '',
            currentStock: p.stock.currentStock || 0,
            reservedStock: p.stock.reservedStock || 0,
            lowStockAlert: p.stock.lowStockAlert || 5,
            costPrice: p.stock.costPrice || 0,
            unit: p.stock.unit || 'pcs',
            trackInventory: enable,
          }),
        })
      ));
      showMessage(`✅ Tracking ${enable ? 'enabled' : 'disabled'} for ${targets.length} product(s).`, 'success');
      fetchInventory();
    } catch {
      showMessage('Bulk update failed. Please try again.', 'error');
    } finally {
      setBulkToggling(false);
    }
  };

  // Quick toggle tracking for a single product from the row (no expand needed)
  const quickToggleTracking = async (product: ProductInventory) => {
    setQuickToggling(product._id);
    try {
      await fetch('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: product._id,
          sku: product.stock.sku || '',
          currentStock: product.stock.currentStock || 0,
          reservedStock: product.stock.reservedStock || 0,
          lowStockAlert: product.stock.lowStockAlert || 5,
          costPrice: product.stock.costPrice || 0,
          unit: product.stock.unit || 'pcs',
          trackInventory: !product.stock.trackInventory,
        }),
      });
      showMessage(`✅ Tracking ${!product.stock.trackInventory ? 'enabled' : 'disabled'} for ${product.name}.`, 'success');
      fetchInventory();
    } catch {
      showMessage('Failed to toggle tracking.', 'error');
    } finally {
      setQuickToggling(null);
    }
  };

  // Backfill inventory from past delivered orders
  const backfillDelivered = async () => {
    if (!confirm('This will deduct quantities from all past delivered orders that have not been deducted yet. Continue?')) return;
    setBackfilling(true);
    try {
      const res = await fetch('/api/inventory?action=backfillDelivered');
      const data = await res.json();
      if (data.success) {
        showMessage(`✅ ${data.message}`, 'success');
        fetchInventory();
      } else {
        showMessage('Backfill failed.', 'error');
      }
    } catch {
      showMessage('Backfill failed. Please try again.', 'error');
    } finally {
      setBackfilling(false);
    }
  };

  // Bulk pricing: preview new original/discounted prices as cost price + markup %,
  // for whatever the current scope resolves to — nothing is saved yet.
  const previewBulkPricing = async () => {
    const origPct = originalPercent.trim() === '' ? null : Number(originalPercent);
    const discPct = discountedPercent.trim() === '' ? null : Number(discountedPercent);
    if (origPct === null && discPct === null) { showMessage('Enter at least one markup percentage.', 'error'); return; }
    if (origPct !== null && !Number.isFinite(origPct)) { showMessage('Original price markup % is invalid.', 'error'); return; }
    if (discPct !== null && !Number.isFinite(discPct)) { showMessage('Discounted price markup % is invalid.', 'error'); return; }

    const targets = pricingScopeTargets;
    if (targets.length === 0) { showMessage('No products match the selected scope.', 'error'); return; }

    setPricingLoading(true);
    setPricingPreview(null);
    setManualOverrides({});
    try {
      const res = await fetch('/api/products?bulkPricingPreview=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originalPercent: origPct, discountedPercent: discPct, ids: targets.map(p => p._id) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      setPricingPreview({ items: data.items || [], skipped: data.skipped || [], belowCostCount: data.belowCostCount || 0, originalPercent: data.originalPercent ?? null, discountedPercent: data.discountedPercent ?? null });
    } catch (err: any) {
      showMessage(err.message || 'Failed to calculate prices.', 'error');
    } finally {
      setPricingLoading(false);
    }
  };

  // Apply exactly what was previewed — doesn't recompute, so what you saw is what gets saved.
  // NOTE: the backend now saves all prices in one bulk write and responds
  // immediately — the WhatsApp/Facebook catalog sync happens afterward in the
  // background (via Vercel's waitUntil), so metaSyncedCount/metaErrors are no
  // longer available synchronously here. Any catalog sync issues never affect
  // the prices already saved in the database, and can be re-pushed later from
  // the existing "push to Meta" tooling if ever needed.

  // Resolves a manually-typed override % (from the below-cost modal) into an
  // actual price for one item/field. Returns null if nothing was typed for it.
  const getManualOverridePrice = (it: any, field: 'original' | 'discounted'): number | null => {
    const key = field === 'original' ? 'originalPct' : 'discountedPct';
    const raw = manualOverrides[it._id]?.[key];
    if (raw === undefined || raw === '') return null;
    const pct = Number(raw);
    if (!Number.isFinite(pct)) return null;
    return Math.round(it.costPrice * (1 + pct / 100));
  };

  // Does the actual write. Below-cost items that got a manual override in the
  // modal use that instead of the original batch-computed (below-cost) price;
  // anything left un-overridden still applies at the originally previewed
  // price — i.e. "leave blank" = apply anyway for just that item/field.
  const applyBulkPricing = async () => {
    if (!pricingPreview || pricingPreview.items.length === 0) return;
    setPricingApplying(true);
    try {
      const res = await fetch('/api/products?bulkPricingApply=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: pricingPreview.items.map((it: any) => {
            const overrideOriginal = it.originalBelowCost ? getManualOverridePrice(it, 'original') : null;
            const overrideDiscounted = it.discountedBelowCost ? getManualOverridePrice(it, 'discounted') : null;
            return {
              id: it._id,
              newOriginalPrice: overrideOriginal !== null ? overrideOriginal : it.newOriginalPrice,
              newDiscountedPrice: overrideDiscounted !== null ? overrideDiscounted : it.newDiscountedPrice,
            };
          }),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      showMessage(`✅ Updated pricing for ${data.updatedCount} product(s) — syncing to WhatsApp/Facebook catalog in the background.`, 'success');
      setPricingPreview(null);
      setPricingOpen(false);
      setPricingSelectedIds(new Set());
      setManualOverrides({});
      setShowBelowCostModal(false);
      fetchInventory();
    } catch (err: any) {
      showMessage(err.message || 'Failed to apply prices.', 'error');
    } finally {
      setPricingApplying(false);
    }
  };

  // Entry point for the visible Apply button. Clean batches confirm normally;
  // batches with below-cost items open the override modal instead of writing
  // straight away, so a loss-making price is never applied without the shop
  // owner seeing it first and getting a chance to fix it per-item.
  const handleApplyClick = () => {
    if (!pricingPreview || pricingPreview.items.length === 0) return;
    if (pricingPreview.belowCostCount > 0) {
      setShowBelowCostModal(true);
      return;
    }
    if (!confirm(`Update pricing for ${pricingPreview.items.length} product(s)? This cannot be undone automatically.`)) return;
    applyBulkPricing();
  };


  // Stats
  const stats = {
    total: products.length,
    inStock: products.filter(p => p.stock.trackInventory && p.stock.isInStock).length,
    outOfStock: products.filter(p => p.stock.trackInventory && !p.stock.isInStock).length,
    lowStock: products.filter(p => p.stock.isLowStock).length,
    untracked: products.filter(p => !p.stock.trackInventory).length,
  };

  const filtered = products.filter(p => {
    const matchSearch =
      p.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.category?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.stock.sku?.toLowerCase().includes(searchQuery.toLowerCase());

    const matchFilter =
      filter === 'all' ? true :
      filter === 'in_stock' ? (p.stock.trackInventory && p.stock.isInStock) :
      filter === 'out_of_stock' ? (p.stock.trackInventory && !p.stock.isInStock) :
      filter === 'low_stock' ? p.stock.isLowStock :
      filter === 'untracked' ? !p.stock.trackInventory : true;

    return matchSearch && matchFilter;
  });

  // Categories available for the "By Category" pricing scope — derived from
  // the currently searched/filtered list, so it stays relevant to what's on screen.
  const pricingAvailableCategories = Array.from(new Set(filtered.map(p => p.category).filter(Boolean))).sort();

  // Lazily loads received POs the first time the "By Purchase Order" scope is
  // opened. Only "received" POs matter here — a draft/ordered PO's items
  // haven't actually landed in inventory yet, so there's nothing real to price.
  const fetchPricingPOs = async () => {
    if (pricingPOs.length > 0 || pricingPOsLoading) return;
    setPricingPOsLoading(true);
    try {
      const res = await fetch('/api/purchase-orders');
      const data = await res.json();
      const list = Array.isArray(data) ? data : (data.purchaseOrders || data.data || []);
      setPricingPOs(list.filter((po: any) => po.status === 'received'));
    } catch {
      showMessage('Could not load purchase orders.', 'error');
    } finally {
      setPricingPOsLoading(false);
    }
  };

  const selectedPO = pricingPOs.find(po => po._id === pricingSelectedPOId);
  // PO item productIds resolved against the current PO — used below to find
  // matching products in the full (unfiltered) list.
  const selectedPOProductIds = new Set((selectedPO?.receivedItems || selectedPO?.items || []).map((i: any) => i.productId).filter(Boolean));

  // Resolve the Bulk Price Update scope down to a plain product list, on top
  // of the existing search/filter above. "All Items" = everything currently
  // visible; category/range/individual narrow further from there. "By PO"
  // is resolved against the FULL product list (not the filtered/searched
  // one) — an active search or category tab in Stock Levels shouldn't
  // silently exclude items that genuinely belong to the chosen PO.
  const pricingScopeTargets: ProductInventory[] =
    pricingScope === 'all' ? filtered :
    pricingScope === 'category' ? filtered.filter(p => pricingCategories.has(p.category)) :
    pricingScope === 'range' ? filtered.filter(p => {
      const val = pricingRangeField === 'cost' ? (p.stock.costPrice || 0) : Number(p.discountedPrice || p.originalPrice || p.price || 0);
      const min = pricingRangeMin === '' ? -Infinity : Number(pricingRangeMin);
      const max = pricingRangeMax === '' ? Infinity : Number(pricingRangeMax);
      return val >= min && val <= max;
    }) :
    pricingScope === 'po' ? products.filter(p => selectedPOProductIds.has(p._id)).filter(p => {
      // Sub-filter within the chosen PO: only items whose current cost price
      // falls in this range. Left blank on either side = no bound on that side,
      // so leaving both blank keeps every item in the PO (unchanged behavior).
      const cost = p.stock.costPrice || 0;
      const min = pricingPoRangeMin === '' ? -Infinity : Number(pricingPoRangeMin);
      const max = pricingPoRangeMax === '' ? Infinity : Number(pricingPoRangeMax);
      return cost >= min && cost <= max;
    }) :
    /* individual */ filtered.filter(p => pricingSelectedIds.has(p._id));

  // Search box just for picking individual products in the pricing panel —
  // kept separate from the main search bar so narrowing your selection here
  // doesn't also change what's shown in the product list below.
  const pricingIndividualList = filtered.filter(p =>
    p.name?.toLowerCase().includes(pricingIndividualSearch.toLowerCase()) ||
    p.category?.toLowerCase().includes(pricingIndividualSearch.toLowerCase())
  );

  const getStockBadge = (p: ProductInventory) => {
    if (!p.stock.trackInventory) return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-500">NOT TRACKED</span>;
    if (!p.stock.isInStock) return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-600">OUT OF STOCK</span>;
    if (p.stock.isLowStock) return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-yellow-100 text-yellow-700">LOW STOCK</span>;
    return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-700">IN STOCK</span>;
  };

  return (
    <div className="space-y-6">

      {/* Message */}
      {message.text && (
        <div className={`p-3 rounded-xl text-center font-semibold text-sm ${message.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
          {message.text}
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Products', value: stats.total, icon: Package, color: 'bg-blue-50 text-blue-600', filter: 'all' },
          { label: 'In Stock', value: stats.inStock, icon: CheckCircle, color: 'bg-green-50 text-green-600', filter: 'in_stock' },
          { label: 'Out of Stock', value: stats.outOfStock, icon: XCircle, color: 'bg-red-50 text-red-600', filter: 'out_of_stock' },
          { label: 'Low Stock', value: stats.lowStock, icon: AlertTriangle, color: 'bg-yellow-50 text-yellow-600', filter: 'low_stock' },
        ].map(stat => (
          <button key={stat.label} onClick={() => setFilter(stat.filter as FilterType)}
            className={`p-4 rounded-xl border-2 text-left transition-all ${filter === stat.filter ? 'border-[#FA5600] shadow-md' : 'border-gray-200 hover:border-[#FA5600]/50'} bg-white`}>
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center mb-2 ${stat.color}`}>
              <stat.icon className="w-4 h-4" />
            </div>
            <p className="text-2xl font-black text-gray-900">{stat.value}</p>
            <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">{stat.label}</p>
          </button>
        ))}
      </div>

      {/* Search + Filter */}
      <div className="flex gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search by product name, category or SKU..."
            className="w-full border-2 border-gray-200 rounded-xl pl-9 pr-4 py-2.5 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
        </div>
        <select value={filter} onChange={e => setFilter(e.target.value as FilterType)}
          className="border-2 border-gray-200 rounded-xl px-3 py-2.5 text-sm font-bold focus:border-[#FA5600] outline-none transition bg-white">
          <option value="all">All ({stats.total})</option>
          <option value="in_stock">In Stock ({stats.inStock})</option>
          <option value="out_of_stock">Out of Stock ({stats.outOfStock})</option>
          <option value="low_stock">Low Stock ({stats.lowStock})</option>
          <option value="untracked">Not Tracked ({stats.untracked})</option>
        </select>
      </div>

      {/* Bulk Tracking Actions */}
      <div className="flex items-center gap-3 bg-gray-50 border-2 border-gray-200 rounded-xl px-4 py-3 flex-wrap">
        <div className="flex-1 min-w-0">
          <p className="text-xs font-black uppercase tracking-widest text-gray-600">
            Bulk Tracking — {filtered.length} product{filtered.length !== 1 ? 's' : ''} visible
            {filter !== 'all' && <span className="text-[#FA5600] ml-1">(filtered)</span>}
          </p>
          <p className="text-[10px] text-gray-400 mt-0.5">Enable/disable applies to visible products · Backfill deducts past delivered orders</p>
        </div>
        <button
          onClick={() => bulkToggleTracking(true)}
          disabled={bulkToggling || backfilling}
          className="flex items-center gap-1.5 bg-[#FA5600] text-white text-xs font-black px-3 py-2 rounded-xl hover:bg-[#E04A00] transition disabled:opacity-50 whitespace-nowrap">
          {bulkToggling ? '...' : '✓ Enable All'}
        </button>
        <button
          onClick={() => bulkToggleTracking(false)}
          disabled={bulkToggling || backfilling}
          className="flex items-center gap-1.5 bg-gray-200 text-gray-700 text-xs font-black px-3 py-2 rounded-xl hover:bg-gray-300 transition disabled:opacity-50 whitespace-nowrap">
          {bulkToggling ? '...' : '✕ Disable All'}
        </button>
        <button
          onClick={backfillDelivered}
          disabled={bulkToggling || backfilling}
          className="flex items-center gap-1.5 bg-blue-500 text-white text-xs font-black px-3 py-2 rounded-xl hover:bg-blue-600 transition disabled:opacity-50 whitespace-nowrap">
          {backfilling ? 'Backfilling...' : '↩ Sync Past Deliveries'}
        </button>
      </div>

      {/* Bulk Price Update */}
      <div className="bg-gray-50 border-2 border-gray-200 rounded-xl px-4 py-3 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-gray-600">Bulk Price Update</p>
            <p className="text-[10px] text-gray-400 mt-0.5">Sets price = cost price + margin %, rounded to the nearest ₹1</p>
          </div>
          <button onClick={() => { setPricingOpen(o => !o); setPricingPreview(null); }}
            className="text-xs bg-white border-2 border-gray-200 text-gray-700 font-black px-3 py-2 rounded-xl hover:border-[#FA5600] transition whitespace-nowrap">
            {pricingOpen ? '▲ Hide' : '💰 Set Margin %'}
          </button>
        </div>

        {pricingOpen && (
          <div className="bg-white rounded-xl border-2 border-gray-200 p-4 space-y-4">

            {/* Scope selector */}
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1.5">Apply To</label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {([
                  ['all', 'All Items'],
                  ['category', 'By Category'],
                  ['range', 'By Value Range'],
                  ['po', 'By Purchase Order'],
                  ['individual', 'Select Individually'],
                ] as const).map(([val, label]) => (
                  <button key={val} onClick={() => { setPricingScope(val); setPricingPreview(null); if (val === 'po') { fetchPricingPOs(); } else { setPricingPoRangeMin(''); setPricingPoRangeMax(''); } }}
                    className={`text-xs font-black px-3 py-2 rounded-lg border-2 transition ${pricingScope === val ? 'bg-[#FA5600] border-[#FA5600] text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-[#FA5600]/50'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-gray-400 mt-1.5">
                Scoped within your current search/filter above — {filtered.length} product{filtered.length !== 1 ? 's' : ''} {filter !== 'all' || searchQuery ? 'match that' : 'total'}.
              </p>
            </div>

            {/* Category scope */}
            {pricingScope === 'category' && (
              <div>
                <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1.5">Categories</label>
                {pricingAvailableCategories.length === 0 ? (
                  <p className="text-xs text-gray-400 font-bold">No categories found in the current view.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {pricingAvailableCategories.map(cat => {
                      const active = pricingCategories.has(cat);
                      return (
                        <button key={cat} onClick={() => {
                          setPricingCategories(prev => { const next = new Set(prev); active ? next.delete(cat) : next.add(cat); return next; });
                          setPricingPreview(null);
                        }}
                          className={`text-xs font-bold px-3 py-1.5 rounded-full border-2 transition ${active ? 'bg-[#FA5600]/10 border-[#FA5600] text-[#FA5600]' : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300'}`}>
                          {active ? '✓ ' : ''}{cat}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Value range scope */}
            {pricingScope === 'range' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Based On</label>
                  <select value={pricingRangeField} onChange={e => { setPricingRangeField(e.target.value as 'cost' | 'selling'); setPricingPreview(null); }}
                    className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none bg-white">
                    <option value="cost">Cost Price</option>
                    <option value="selling">Current Selling Price</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Min ₹</label>
                  <input type="number" value={pricingRangeMin} onChange={e => { setPricingRangeMin(e.target.value); setPricingPreview(null); }}
                    placeholder="0" className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Max ₹</label>
                  <input type="number" value={pricingRangeMax} onChange={e => { setPricingRangeMax(e.target.value); setPricingPreview(null); }}
                    placeholder="No limit" className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none" />
                </div>
              </div>
            )}

            {/* By Purchase Order scope */}
            {pricingScope === 'po' && (
              <div>
                <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1.5">Choose Received PO</label>
                {pricingPOsLoading ? (
                  <p className="text-xs text-gray-400 font-bold py-2">Loading purchase orders...</p>
                ) : pricingPOs.length === 0 ? (
                  <p className="text-xs text-gray-400 font-bold py-2">No received purchase orders found.</p>
                ) : (
                  <select value={pricingSelectedPOId} onChange={e => { setPricingSelectedPOId(e.target.value); setPricingPoRangeMin(''); setPricingPoRangeMax(''); setPricingPreview(null); }}
                    className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none bg-white">
                    <option value="">Select a purchase order...</option>
                    {pricingPOs.map(po => (
                      <option key={po._id} value={po._id}>
                        {po.poNumber} — {po.supplier?.name || 'Unknown supplier'} ({(po.receivedItems || po.items || []).length} items, {po.date ? new Date(po.date).toLocaleDateString('en-IN') : ''})
                      </option>
                    ))}
                  </select>
                )}
                {selectedPO && (
                  <>
                    <p className="text-[10px] text-gray-400 mt-1.5">
                      Only items from this PO that match a product in your catalog are included. New margin is based on each item's <span className="font-bold">current cost price in inventory</span>, not necessarily this PO's price (if cost has changed since receiving).
                    </p>

                    {/* Cost-price sub-filter — lets you set different margins for
                        differently-priced items within the same PO, by running
                        Preview/Apply once per price band. */}
                    <div className="mt-3 bg-gray-50 rounded-lg p-3">
                      <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1.5">
                        Narrow by Cost Price (optional)
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] font-bold text-gray-400 mb-1">Min ₹</label>
                          <input type="number" value={pricingPoRangeMin}
                            onChange={e => { setPricingPoRangeMin(e.target.value); setPricingPreview(null); }}
                            placeholder="0" className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none bg-white" />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-gray-400 mb-1">Max ₹</label>
                          <input type="number" value={pricingPoRangeMax}
                            onChange={e => { setPricingPoRangeMax(e.target.value); setPricingPreview(null); }}
                            placeholder="No limit" className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none bg-white" />
                        </div>
                      </div>
                      <p className="text-[10px] text-gray-400 mt-1.5">
                        Leave both blank to include every item in this PO. Set a range to target only items in that cost band —
                        useful for giving cheaper and pricier items different margin %, one Preview/Apply run per band.
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Individual selection scope */}
            {pricingScope === 'individual' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-black uppercase tracking-widest text-gray-500">Select Products ({pricingSelectedIds.size} selected)</label>
                  <div className="flex gap-2">
                    <button onClick={() => { setPricingSelectedIds(new Set(pricingIndividualList.map(p => p._id))); setPricingPreview(null); }}
                      className="text-[10px] font-black text-[#FA5600] hover:underline">Select All Visible</button>
                    <button onClick={() => { setPricingSelectedIds(new Set()); setPricingPreview(null); }}
                      className="text-[10px] font-black text-gray-400 hover:underline">Clear</button>
                  </div>
                </div>
                <input type="text" value={pricingIndividualSearch} onChange={e => setPricingIndividualSearch(e.target.value)}
                  placeholder="Search to find products..." className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none mb-2" />
                <div className="max-h-48 overflow-y-auto space-y-1 border-2 border-gray-100 rounded-lg p-2">
                  {pricingIndividualList.length === 0 ? (
                    <p className="text-xs text-gray-400 font-bold text-center py-3">No matches.</p>
                  ) : pricingIndividualList.map(p => {
                    const checked = pricingSelectedIds.has(p._id);
                    return (
                      <label key={p._id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-gray-50 cursor-pointer">
                        <input type="checkbox" checked={checked} onChange={() => {
                          setPricingSelectedIds(prev => { const next = new Set(prev); checked ? next.delete(p._id) : next.add(p._id); return next; });
                          setPricingPreview(null);
                        }} className="accent-[#FA5600]" />
                        <span className="text-xs font-bold text-gray-700 flex-1 truncate">{p.name}</span>
                        <span className="text-[10px] text-gray-400 font-bold">₹{(p.stock.costPrice || 0).toFixed(2)} cost</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <p className="text-xs font-black text-gray-700 bg-gray-50 rounded-lg px-3 py-2">
              {pricingScopeTargets.length} product{pricingScopeTargets.length !== 1 ? 's' : ''} in scope
            </p>

            {/* Percentages */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Original Price Markup (%)</label>
                <input type="number" value={originalPercent} onChange={e => { setOriginalPercent(e.target.value); setPricingPreview(null); }}
                  placeholder="e.g. 30 — leave blank to skip" className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none" />
              </div>
              <div>
                <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Discounted Price Markup (%)</label>
                <input type="number" value={discountedPercent} onChange={e => { setDiscountedPercent(e.target.value); setPricingPreview(null); }}
                  placeholder="e.g. 15 — leave blank to skip" className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none" />
              </div>
            </div>
            <p className="text-[10px] text-gray-400 -mt-2">Both are optional but at least one is required — leave either blank to only update that one price type.</p>

            <button onClick={previewBulkPricing} disabled={pricingLoading}
              className="w-full bg-gray-800 text-white text-xs font-black px-4 py-2.5 rounded-xl hover:bg-gray-900 transition disabled:opacity-50">
              {pricingLoading ? 'Calculating...' : 'Preview Changes'}
            </button>

            {pricingPreview && (
              <div className="space-y-3">
                {pricingPreview.items.length > 0 ? (
                  <>
                    {pricingPreview.belowCostCount > 0 && (
                      <div className="bg-red-50 border-2 border-red-200 rounded-lg px-3 py-2">
                        <p className="text-xs font-black text-red-700">⚠️ {pricingPreview.belowCostCount} item{pricingPreview.belowCostCount !== 1 ? 's' : ''} would be priced AT OR BELOW cost price with this margin %.</p>
                        <p className="text-[10px] text-red-500 mt-0.5">You'll be able to set a manual margin for just these item(s) before applying.</p>
                      </div>
                    )}
                    <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                      {pricingPreview.items.map((it: any) => {
                        const belowCost = it.originalBelowCost || it.discountedBelowCost;
                        // When scoped to a specific PO, show what THAT PO actually paid
                        // for this item too, in case it differs from the live cost price
                        // (e.g. cost was corrected since receiving).
                        const poItem = pricingScope === 'po' ? (selectedPO?.receivedItems || selectedPO?.items || []).find((pi: any) => pi.productId === it._id) : null;
                        const poCostDiffers = poItem && Number(poItem.costPrice) > 0 && Math.abs(Number(poItem.costPrice) - it.costPrice) > 0.01;
                        return (
                          <div key={it._id} className={`rounded-lg px-3 py-2 ${belowCost ? 'bg-red-50 border-2 border-red-300' : 'bg-gray-50'}`}>
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-bold text-gray-700 truncate">{it.name}</p>
                              {belowCost && <span className="text-[10px] font-black text-red-600 shrink-0">⚠️ BELOW COST</span>}
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-0.5 text-[11px] font-black">
                              <span className="text-gray-400">Cost ₹{it.costPrice.toFixed(2)}</span>
                              {it.newOriginalPrice !== null && (
                                <span>Original: <span className="text-gray-400 line-through">₹{it.currentOriginalPrice.toFixed(2)}</span> → <span className={it.originalBelowCost ? 'text-red-600' : 'text-green-600'}>₹{it.newOriginalPrice.toFixed(2)}</span></span>
                              )}
                              {it.newDiscountedPrice !== null && (
                                <span>Discounted: <span className="text-gray-400 line-through">₹{it.currentDiscountedPrice.toFixed(2)}</span> → <span className={it.discountedBelowCost ? 'text-red-600' : 'text-green-600'}>₹{it.newDiscountedPrice.toFixed(2)}</span></span>
                              )}
                            </div>
                            {poCostDiffers && (
                              <p className="text-[10px] text-amber-600 font-bold mt-0.5">This item's cost in {selectedPO?.poNumber} was ₹{Number(poItem.costPrice).toFixed(2)} — current inventory cost (used above) is ₹{it.costPrice.toFixed(2)}.</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {pricingPreview.skipped.length > 0 && (
                      <p className="text-[11px] text-yellow-600 font-bold">⚠️ Skipping {pricingPreview.skipped.length} product(s) with no cost price set: {pricingPreview.skipped.map((s: any) => s.name).join(', ')}</p>
                    )}
                    <button onClick={handleApplyClick} disabled={pricingApplying}
                      className={`w-full text-white text-xs font-black py-2.5 rounded-xl transition disabled:opacity-50 ${pricingPreview.belowCostCount > 0 ? 'bg-red-500 hover:bg-red-600' : 'bg-green-500 hover:bg-green-600'}`}>
                      {pricingApplying ? 'Applying...' : pricingPreview.belowCostCount > 0 ? `⚠️ Review ${pricingPreview.belowCostCount} Below-Cost Item(s)` : `✓ Apply to ${pricingPreview.items.length} Product(s)`}
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-gray-400 font-bold text-center py-2">No products in scope have a cost price set — nothing to update.</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Product List */}
      {loading ? (
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="bg-white rounded-xl border-2 border-gray-200 p-4 animate-pulse">
              <div className="flex gap-3">
                <div className="w-12 h-12 bg-gray-200 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-gray-200 rounded w-1/2" />
                  <div className="h-3 bg-gray-200 rounded w-1/3" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-xl border-2 border-gray-200 p-12 text-center">
          <Package className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-400 font-bold">No products found</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(product => {
            const isExpanded = expandedId === product._id;
            const edit = getEdit(product._id, product);
            const isSaving = saving === product._id;
            const isSaved = saved === product._id;
            const isAdjusting = adjusting === product._id;

            return (
              <div key={product._id} className={`bg-white rounded-xl border-2 transition-all ${isExpanded ? 'border-[#FA5600]' : 'border-gray-200'}`}>

                {/* Product Row */}
                <div className="flex items-center gap-3 p-4 cursor-pointer" onClick={() => setExpandedId(isExpanded ? null : product._id)}>
                  {product.image && !brokenImages.has(product._id) ? (
                    <img src={product.image} alt={product.name} className="w-12 h-12 rounded-lg object-cover border border-gray-200 shrink-0"
                      onError={() => setBrokenImages(prev => new Set(prev).add(product._id))} />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-gray-100 flex items-center justify-center text-xl shrink-0">📦</div>
                  )}

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-black text-sm text-gray-900 truncate">{product.name}</p>
                      {getStockBadge(product)}
                    </div>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {product.category}{product.subCategory ? ` › ${product.subCategory}` : ''}
                      {product.stock.sku ? ` · SKU: ${product.stock.sku}` : ''}
                    </p>
                  </div>

                  {/* Stock numbers */}
                  <div className="hidden sm:flex items-center gap-4 shrink-0 text-center">
                    <div>
                      <p className="text-lg font-black text-gray-900">{product.stock.trackInventory ? product.stock.availableStock : '—'}</p>
                      <p className="text-[9px] text-gray-400 font-bold uppercase">Available</p>
                    </div>
                    <div>
                      <p className="text-lg font-black text-gray-500">{product.stock.trackInventory ? product.stock.currentStock : '—'}</p>
                      <p className="text-[9px] text-gray-400 font-bold uppercase">Total</p>
                    </div>
                    <div>
                      <p className="text-lg font-black text-green-600">{product.stock.costPrice > 0 ? `₹${product.stock.costPrice.toFixed(2)}` : '—'}</p>
                      <p className="text-[9px] text-gray-400 font-bold uppercase">Cost</p>
                    </div>
                  </div>

                  {/* Quick track toggle */}
                  <button
                    onClick={e => { e.stopPropagation(); quickToggleTracking(product); }}
                    disabled={quickToggling === product._id}
                    title={product.stock.trackInventory ? 'Disable tracking' : 'Enable tracking'}
                    className={`shrink-0 w-10 h-5 rounded-full transition-colors relative ${product.stock.trackInventory ? 'bg-[#FA5600]' : 'bg-gray-300'} ${quickToggling === product._id ? 'opacity-50' : ''}`}>
                    <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-all ${product.stock.trackInventory ? 'left-5' : 'left-0.5'}`} />
                  </button>

                  {isExpanded ? <ChevronUp className="w-4 h-4 text-gray-400 shrink-0" /> : <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />}
                </div>

                {/* Expanded Detail */}
                {isExpanded && (
                  <div className="border-t border-gray-100 p-4 space-y-5">

                    {/* Toggle tracking */}
                    <div className="flex items-center justify-between bg-gray-50 rounded-xl p-3">
                      <div>
                        <p className="text-sm font-black text-gray-800">Track Inventory</p>
                        <p className="text-xs text-gray-500">Enable to manage stock levels for this product</p>
                      </div>
                      <button onClick={() => updateEdit(product._id, 'trackInventory', !edit.trackInventory)}
                        className={`w-12 h-6 rounded-full transition-colors relative ${edit.trackInventory ? 'bg-[#FA5600]' : 'bg-gray-300'}`}>
                        <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-all ${edit.trackInventory ? 'left-6' : 'left-0.5'}`} />
                      </button>
                    </div>

                    {edit.trackInventory && (
                      <>
                        {/* Stock fields */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Current Stock</label>
                            <input type="number" value={edit.currentStock ?? 0}
                              onChange={e => updateEdit(product._id, 'currentStock', parseInt(e.target.value) || 0)}
                              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
                          </div>
                          <div>
                            <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Reserved</label>
                            <input type="number" value={edit.reservedStock ?? 0}
                              onChange={e => updateEdit(product._id, 'reservedStock', parseInt(e.target.value) || 0)}
                              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
                          </div>
                          <div>
                            <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Low Stock Alert</label>
                            <input type="number" value={edit.lowStockAlert ?? 10}
                              onChange={e => updateEdit(product._id, 'lowStockAlert', parseInt(e.target.value) || 10)}
                              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
                          </div>
                          <div>
                            <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">SKU</label>
                            <input type="text" value={edit.sku ?? ''}
                              onChange={e => updateEdit(product._id, 'sku', e.target.value)}
                              placeholder="e.g. TAGS-001"
                              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
                          </div>
                          <div>
                            <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Cost Price (₹)</label>
                            <input type="number" value={edit.costPrice ?? 0}
                              onChange={e => updateEdit(product._id, 'costPrice', parseFloat(e.target.value) || 0)}
                              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
                          </div>
                          <div>
                            <label className="block text-xs font-black uppercase tracking-widest text-gray-500 mb-1">Unit</label>
                            <select value={edit.unit ?? 'pcs'}
                              onChange={e => updateEdit(product._id, 'unit', e.target.value)}
                              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition bg-white">
                              <option value="pcs">pcs</option>
                              <option value="kg">kg</option>
                              <option value="box">box</option>
                              <option value="set">set</option>
                              <option value="pair">pair</option>
                            </select>
                          </div>
                        </div>

                        {/* Available stock calc */}
                        <div className="bg-orange-50 rounded-xl p-3 flex items-center justify-between">
                          <div>
                            <p className="text-xs font-black uppercase tracking-widest text-gray-500">Available Stock</p>
                            <p className="text-2xl font-black text-[#FA5600]">
                              {Math.max(0, (Number(edit.currentStock) || 0) - (Number(edit.reservedStock) || 0))} {edit.unit || 'pcs'}
                            </p>
                            <p className="text-xs text-gray-400">Current ({edit.currentStock}) − Reserved ({edit.reservedStock})</p>
                          </div>
                          <div className="text-right">
                            <p className="text-xs font-black uppercase tracking-widest text-gray-500">Selling Price</p>
                            <p className="text-lg font-black text-gray-900">₹{parseFloat(String(product.discountedPrice || product.price || 0)).toFixed(2)}</p>
                            {product.stock.costPrice > 0 && (
                              <p className="text-xs text-green-600 font-bold">
                                Margin: ₹{(parseFloat(String(product.discountedPrice || product.price || 0)) - product.stock.costPrice).toFixed(2)}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Save button */}
                        <button onClick={() => handleSave(product)} disabled={isSaving}
                          className={`w-full py-3 rounded-xl font-black text-sm uppercase tracking-widest flex items-center justify-center gap-2 transition ${isSaved ? 'bg-green-500 text-white' : 'bg-[#FA5600] text-white hover:bg-[#E04A00]'} disabled:opacity-60`}>
                          {isSaved ? '✅ Saved!' : isSaving ? 'Saving...' : <><Save className="w-4 h-4" /> Save Inventory</>}
                        </button>

                        {/* Quick Adjustment */}
                        <div className="border-t border-gray-100 pt-4">
                          <p className="text-xs font-black uppercase tracking-widest text-gray-500 mb-3">Quick Stock Adjustment</p>
                          <div className="flex gap-2 mb-2">
                            <input type="number" min="1"
                              value={adjustmentValues[product._id] || ''}
                              onChange={e => setAdjustmentValues(prev => ({ ...prev, [product._id]: e.target.value }))}
                              placeholder="Qty"
                              className="w-24 border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
                            <input type="text"
                              value={adjustmentReasons[product._id] || ''}
                              onChange={e => setAdjustmentReasons(prev => ({ ...prev, [product._id]: e.target.value }))}
                              placeholder="Reason (e.g. Restock, Damaged)"
                              className="flex-1 border-2 border-gray-200 rounded-lg px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
                          </div>
                          <div className="flex gap-2">
                            <button onClick={() => handleAdjustment(product, 'add')} disabled={isAdjusting}
                              className="flex-1 flex items-center justify-center gap-2 bg-green-500 text-white font-black text-xs uppercase tracking-widest py-2.5 rounded-xl hover:bg-green-600 transition disabled:opacity-60">
                              <Plus className="w-4 h-4" /> Add Stock
                            </button>
                            <button onClick={() => handleAdjustment(product, 'subtract')} disabled={isAdjusting}
                              className="flex-1 flex items-center justify-center gap-2 bg-red-500 text-white font-black text-xs uppercase tracking-widest py-2.5 rounded-xl hover:bg-red-600 transition disabled:opacity-60">
                              <Minus className="w-4 h-4" /> Remove Stock
                            </button>
                          </div>
                        </div>

                        {/* Adjustment Log */}
                        {(() => {
                          const own = (product.stock.adjustmentLog || []).map((e: any, idx: number) => ({ ...e, source: 'log', logIndex: idx })).reverse();
                          const merged = history[product._id]?.entries;
                          const entries: any[] = merged ?? own;
                          if (entries.length === 0 && !history[product._id]?.loading) return null;
                          return (
                          <div className="border-t border-gray-100 pt-4">
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-xs font-black uppercase tracking-widest text-gray-500">{showAllHistory.has(product._id) ? 'All Stock Entries' : 'Recent Adjustments'} <span className="normal-case font-bold text-gray-400">· tap a purchase or sale to open its bill</span></p>
                              {entries.length > 10 && (
                                <button onClick={() => setShowAllHistory(prev => { const n = new Set(prev); if (n.has(product._id)) n.delete(product._id); else n.add(product._id); return n; })}
                                  className="text-[10px] font-black uppercase tracking-widest text-[#FA5600] hover:underline">{showAllHistory.has(product._id) ? 'Show recent only' : `Show all ${entries.length}`}</button>
                              )}
                            </div>
                            <div className="space-y-1 max-h-60 overflow-y-auto">
                              {history[product._id]?.loading && !merged && <p className="text-[11px] text-gray-400 animate-pulse px-1">Loading the full history…</p>}
                              {(showAllHistory.has(product._id) ? entries : entries.slice(0, 10)).map((log: any, i: number) => (
                                <div key={`${log.source}-${log.logIndex ?? ''}-${log.billId ?? ''}-${i}`} className={`flex justify-between items-center text-xs px-3 py-1.5 rounded-lg group ${log.source === 'purchase' ? 'bg-blue-50/60' : 'bg-gray-50'}`}>
                                  <span className={`font-black shrink-0 ${log.adjustment > 0 ? 'text-green-600' : 'text-red-500'}`}>
                                    {log.adjustment > 0 ? '+' : ''}{log.adjustment} {product.stock.unit}
                                  </span>
                                  {log.source === 'purchase' || looksLikeBill(log.reason) ? (
                                    <button onClick={() => setBillView({ reason: log.reason, productId: product._id, productName: product.name, billId: log.source === 'purchase' ? log.billId : undefined })} title="Open the bill"
                                      className="text-[#FA5600] hover:underline font-bold flex-1 mx-3 truncate text-left">{log.source === 'purchase' ? '🛒 ' : '📄 '}{log.reason}</button>
                                  ) : (
                                    <span className="text-gray-500 flex-1 mx-3 truncate">{log.reason}</span>
                                  )}
                                  <span className="text-gray-400 shrink-0 mr-2">{log.date ? new Date(log.date).toLocaleDateString('en-IN') : ''}</span>
                                  {log.source === 'log' ? <button
                                    onClick={() => handleDeleteAdjustment(product, (product.stock.adjustmentLog?.length || 0) - 1 - log.logIndex)}
                                    className="shrink-0 w-5 h-5 rounded-full bg-red-50 text-red-400 hover:bg-red-500 hover:text-white transition-all flex items-center justify-center opacity-0 group-hover:opacity-100 text-[10px] font-black"
                                    title="Delete this entry"
                                  >✕</button> : <span className="w-5 shrink-0" title="Purchase receipts can't be deleted here — correct them from the purchase order" />}
                                </div>
                              ))}
                            </div>
                          </div>
                          );
                        })()}
                      </>
                    )}

                    {/* Save when not tracking (just to toggle off) */}
                    {!edit.trackInventory && (
                      <button onClick={() => handleSave(product)} disabled={isSaving}
                        className="w-full py-3 rounded-xl font-black text-sm uppercase tracking-widest bg-gray-200 text-gray-600 hover:bg-gray-300 transition disabled:opacity-60">
                        {isSaving ? 'Saving...' : 'Save (Disable Tracking)'}
                      </button>
                    )}

                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Below-cost manual override modal — opens instead of a plain confirm
          when Apply would price one or more items at or below their cost.
          Leaving an item's override blank still applies the original
          (below-cost) batch price for just that item — this is a deliberate
          per-item choice, not a block. */}
      {showBelowCostModal && pricingPreview && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowBelowCostModal(false)}>
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="p-5 border-b border-gray-100 sticky top-0 bg-white rounded-t-2xl">
              <h3 className="font-black text-sm text-gray-900">⚠️ Set a Manual Margin for Below-Cost Items</h3>
              <p className="text-xs text-gray-400 mt-1">
                {pricingPreview.belowCostCount} item{pricingPreview.belowCostCount !== 1 ? 's' : ''} would sell at or below cost with the batch margin. Enter a different margin % for any of these — the rest of the batch keeps its originally previewed price. Leave a field blank to apply that item at the original (below-cost) price anyway.
              </p>
            </div>

            <div className="p-5 space-y-3">
              {pricingPreview.items.filter((it: any) => it.originalBelowCost || it.discountedBelowCost).map((it: any) => {
                const overrideOriginal = it.originalBelowCost ? getManualOverridePrice(it, 'original') : null;
                const overrideDiscounted = it.discountedBelowCost ? getManualOverridePrice(it, 'discounted') : null;
                return (
                  <div key={it._id} className="bg-red-50 border-2 border-red-200 rounded-xl p-3 space-y-2">
                    <div>
                      <p className="text-xs font-bold text-gray-800 truncate">{it.name}</p>
                      <p className="text-[10px] text-gray-500">Cost price: ₹{it.costPrice.toFixed(2)}</p>
                    </div>
                    {it.originalBelowCost && (
                      <div className="flex items-center gap-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 w-28 shrink-0">Original %</label>
                        <input
                          type="number"
                          placeholder={`batch: ${pricingPreview.originalPercent ?? ''}%`}
                          value={manualOverrides[it._id]?.originalPct ?? ''}
                          onChange={e => setManualOverrides(prev => ({ ...prev, [it._id]: { ...prev[it._id], originalPct: e.target.value } }))}
                          className="flex-1 border-2 border-gray-200 rounded-lg px-2 py-1.5 text-xs font-bold focus:border-[#FA5600] outline-none"
                        />
                        <span className={`text-xs font-black w-20 text-right shrink-0 ${overrideOriginal !== null ? (overrideOriginal <= it.costPrice ? 'text-red-600' : 'text-green-600') : 'text-gray-300'}`}>
                          {overrideOriginal !== null ? `₹${overrideOriginal.toFixed(2)}` : `₹${it.newOriginalPrice?.toFixed(2)} (as-is)`}
                        </span>
                      </div>
                    )}
                    {it.discountedBelowCost && (
                      <div className="flex items-center gap-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 w-28 shrink-0">Discounted %</label>
                        <input
                          type="number"
                          placeholder={`batch: ${pricingPreview.discountedPercent ?? ''}%`}
                          value={manualOverrides[it._id]?.discountedPct ?? ''}
                          onChange={e => setManualOverrides(prev => ({ ...prev, [it._id]: { ...prev[it._id], discountedPct: e.target.value } }))}
                          className="flex-1 border-2 border-gray-200 rounded-lg px-2 py-1.5 text-xs font-bold focus:border-[#FA5600] outline-none"
                        />
                        <span className={`text-xs font-black w-20 text-right shrink-0 ${overrideDiscounted !== null ? (overrideDiscounted <= it.costPrice ? 'text-red-600' : 'text-green-600') : 'text-gray-300'}`}>
                          {overrideDiscounted !== null ? `₹${overrideDiscounted.toFixed(2)}` : `₹${it.newDiscountedPrice?.toFixed(2)} (as-is)`}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="p-5 pt-0 flex gap-2">
              <button onClick={() => setShowBelowCostModal(false)} className="px-4 bg-gray-100 text-gray-600 font-bold text-xs rounded-xl">Cancel</button>
              <button onClick={applyBulkPricing} disabled={pricingApplying}
                className="flex-1 bg-[#FA5600] text-white font-black text-xs uppercase tracking-widest py-2.5 rounded-xl hover:bg-[#E04A00] transition disabled:opacity-60">
                {pricingApplying ? 'Applying...' : `Confirm & Apply All ${pricingPreview.items.length} Product(s)`}
              </button>
            </div>
          </div>
        </div>
      )}
      {billView && <BillModal reason={billView.reason} productId={billView.productId} productName={billView.productName} billId={billView.billId} onClose={() => setBillView(null)} />}
    </div>
  );
}

export default InventoryEmbed;
