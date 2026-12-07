import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { User, UserRole, Store, InventoryItem, InventoryCount } from '../types';
import {
  Package, ChevronDown, Minus, Plus, Send, Search,
  AlertTriangle, CheckCircle, ShoppingCart, Edit3, Save, Trash2,
  Clock, BarChart3, Filter, ChevronUp, PlusCircle, Archive, Warehouse
} from 'lucide-react';
import WarehouseView from './WarehouseView';
import { isUseUpStatus, locationGroupFor, STORAGE_FOR_GROUP, canonicalVendor, WALK_GROUPS } from '../utils/parSheetDec2026';
import { countHistoryLabel, countSectionsFor, parCategoryGroups } from '../utils/inventoryCatalog';
import { countDueLabel, countsFromDraft, missingCountIds, parseExplicitCount } from '../utils/inventoryCountDraft';
import { isAtOrUnderReorder, orderToPar, vendorOrderRollup } from '../utils/orderToPar';

interface InventoryViewProps {
  currentUser: User;
  stores: Store[];
  currentStoreId: string;
  inventoryItems: InventoryItem[];
  inventoryCounts: InventoryCount[];
  onSubmitCount: (count: InventoryCount) => Promise<void>;
  onUpdateItems: (items: InventoryItem[]) => Promise<void>;
}

const InventoryView: React.FC<InventoryViewProps> = ({
  currentUser, stores, currentStoreId, inventoryItems, inventoryCounts,
  onSubmitCount, onUpdateItems
}) => {
  const isManager = currentUser.role === UserRole.MANAGER || currentUser.role === UserRole.ADMIN;
  const isAdmin = currentUser.role === UserRole.ADMIN;
  const [managerTab, setManagerTab] = useState<'count' | 'orders' | 'pars' | 'history' | 'warehouse'>('count');
  const [countDate, setCountDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [countError, setCountError] = useState<string | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showBelowParOnly, setShowBelowParOnly] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [addingItem, setAddingItem] = useState(false);
  const [newItem, setNewItem] = useState<Partial<InventoryItem>>({
    name: '', category: '', storageLocation: 'Dry Storage', vendor: '',
    par: 0, unit: '', active: true, brand: ''
  });

  const activeItems = useMemo(() =>
    inventoryItems.filter(i => i.active).sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999)),
    [inventoryItems]
  );

  const storeCounts = useMemo(() =>
    inventoryCounts.filter(c => c.storeId === currentStoreId).sort((a, b) => b.date.localeCompare(a.date)),
    [inventoryCounts, currentStoreId]
  );

  const latestCount = storeCounts[0];

  // Pre-populate counts from latest count as reference
  const lastCountValues = useMemo(() => latestCount?.counts || {}, [latestCount]);

  const countSections = useMemo(() => countSectionsFor(activeItems), [activeItems]);
  const parGroups = useMemo(() => parCategoryGroups(activeItems), [activeItems]);

  // Vendors list
  const vendors = useMemo(() => {
    const set = new Set(activeItems.map(i => i.vendor));
    return Array.from(set).sort();
  }, [activeItems]);

  // Categories list
  const categories = useMemo(() => {
    const set = new Set(activeItems.map(i => i.category));
    return Array.from(set).sort();
  }, [activeItems]);

  const toggleSection = (key: string) => {
    setCollapsedSections(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const setCountDraft = useCallback((itemId: string, raw: string) => {
    setCountError(null);
    setCounts(prev => ({ ...prev, [itemId]: raw }));
  }, []);

  const stepCount = useCallback((itemId: string, delta: number) => {
    setCountError(null);
    setCounts(prev => {
      const current = parseExplicitCount(prev[itemId]);
      const next = current === null ? (delta > 0 ? 1 : 0) : Math.max(0, current + delta);
      return { ...prev, [itemId]: String(next) };
    });
  }, []);

  const handleSubmitCount = async () => {
    const missing = missingCountIds(activeItems.map(item => item.id), counts);
    if (missing.length > 0) {
      const names = missing.slice(0, 4).map(id => activeItems.find(item => item.id === id)?.name || id);
      const more = missing.length > names.length ? ` and ${missing.length - names.length} more` : '';
      setCountError(`Enter a number for every item before submitting (${missing.length} still blank${names.length ? `: ${names.join(', ')}${more}` : ''}). Blank is not zero. Type 0 if the shelf is empty.`);
      return;
    }
    const parsed = countsFromDraft(counts);
    if (!parsed) {
      setCountError('One of the counts is not a number. Fix it before submitting.');
      return;
    }
    setSubmitting(true);
    try {
      const count: InventoryCount = {
        id: `count-${currentStoreId}-${countDate}-${Date.now()}`,
        storeId: currentStoreId,
        date: countDate,
        submittedBy: currentUser.id,
        submittedByName: currentUser.name,
        submittedAt: new Date().toISOString(),
        counts: parsed,
      };
      await onSubmitCount(count);
      setSubmitted(true);
      setCountError(null);
      setTimeout(() => setSubmitted(false), 3000);
    } finally {
      setSubmitting(false);
    }
  };

  // Order report data
  const orderReport = useMemo(() => {
    const latestCounts = latestCount?.counts || {};
    return activeItems.map(item => {
      const currentCount = latestCounts[item.id] ?? null;
      const par = item.par ?? 0;
      const orderQty = orderToPar({
        par,
        onHand: currentCount,
        reorderPoint: item.reorderPoint,
        packSize: item.packSize,
        catalogStatus: item.catalogStatus,
      });
      return { item, currentCount, par, orderQty };
    }).sort((a, b) => {
      // Below par items first
      const aBelow = a.orderQty !== null && a.orderQty > 0;
      const bBelow = b.orderQty !== null && b.orderQty > 0;
      if (aBelow && !bBelow) return -1;
      if (!aBelow && bBelow) return 1;
      return (a.item.sortOrder ?? 999) - (b.item.sortOrder ?? 999);
    });
  }, [activeItems, latestCount, currentStoreId]);

  type OrderEntry = { item: InventoryItem; currentCount: number | null; par: number; orderQty: number | null };

  // Group by vendor for order view
  const ordersByVendor = useMemo(() => {
    const map: Record<string, OrderEntry[]> = {};
    for (const entry of orderReport) {
      if (showBelowParOnly && (entry.orderQty === null || entry.orderQty <= 0)) continue;
      const vendor = entry.item.vendor;
      if (!map[vendor]) map[vendor] = [];
      map[vendor].push(entry);
    }
    return map;
  }, [orderReport, showBelowParOnly]);

  const handleSaveItem = async (item: InventoryItem) => {
    const saved: InventoryItem = {
      ...item,
      vendor: canonicalVendor(item.vendor, item.id),
      locationGroup: locationGroupFor(item),
    };
    const updated = inventoryItems.map(i => i.id === saved.id ? saved : i);
    await onUpdateItems(updated);
    setEditingItem(null);
  };

  const handleAddNewItem = async () => {
    if (!newItem.name || !newItem.category || !newItem.vendor) return;
    const id = `inv-${newItem.name!.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Date.now()}`;
    const item: InventoryItem = {
      id,
      name: newItem.name!,
      brand: newItem.brand || undefined,
      category: newItem.category!,
      storageLocation: newItem.storageLocation || 'Dry Storage',
      locationGroup: locationGroupFor({ storageLocation: newItem.storageLocation || 'Dry Storage' }),
      vendor: canonicalVendor(newItem.vendor!, undefined),
      par: newItem.par ?? 0,
      reorderPoint: newItem.reorderPoint,
      packSize: newItem.packSize,
      unitCost: isAdmin ? newItem.unitCost : undefined,
      unit: newItem.unit || undefined,
      active: true,
      sortOrder: inventoryItems.length,
    };
    await onUpdateItems([...inventoryItems, item]);
    setAddingItem(false);
    setNewItem({ name: '', category: '', storageLocation: 'Dry Storage', vendor: '', par: 0, unit: '', active: true, brand: '' });
  };

  const handleDeactivateItem = async (itemId: string) => {
    const updated = inventoryItems.map(i => i.id === itemId ? { ...i, active: false } : i);
    await onUpdateItems(updated);
  };

  const handleDeleteItem = async (itemId: string) => {
    const updated = inventoryItems.filter(i => i.id !== itemId);
    await onUpdateItems(updated);
    if (editingItem?.id === itemId) setEditingItem(null);
  };

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const currentStoreName = stores.find(s => s.id === currentStoreId)?.name || currentStoreId;
  const countedCount = activeItems.filter(item => parseExplicitCount(counts[item.id]) !== null).length;
  const totalItems = activeItems.length;
  const orderRollup = useMemo(
    () => vendorOrderRollup(orderReport.map(entry => ({ vendor: entry.item.vendor, orderQty: entry.orderQty }))),
    [orderReport],
  );

  // ─── STAFF COUNT VIEW ───

  const renderCountForm = () => (
    <div className="space-y-4">
      {/* Date picker */}
      <div className="flex items-center gap-3 bg-white rounded-xl p-4 shadow-sm border border-neutral-100">
        <Clock size={18} className="text-neutral-400" />
        <div className="flex-1">
          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 block mb-1">Count Date</label>
          <input
            type="date"
            value={countDate}
            onChange={e => setCountDate(e.target.value)}
            className="w-full text-sm font-bold text-[#0F2B3C] bg-transparent outline-none"
          />
        </div>
        <div className="text-right">
          <p className="text-[9px] font-black uppercase tracking-widest text-neutral-400">Progress</p>
          <p className="text-lg font-black text-[#0F2B3C]">{countedCount}<span className="text-neutral-300">/{totalItems}</span></p>
        </div>
      </div>

      <div className="bg-amber-50 border border-amber-100 rounded-xl p-3 flex items-start gap-2">
        <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
        <p className="text-xs text-amber-800 font-medium">{countDueLabel()}</p>
      </div>

      {/* Last count reference */}
      {latestCount && (
        <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 flex items-center gap-2">
          <BarChart3 size={14} className="text-blue-500" />
          <p className="text-xs text-blue-700 font-medium">
            Last count: {new Date(latestCount.date + 'T12:00:00').toLocaleDateString()} by {latestCount.submittedByName}
          </p>
        </div>
      )}

      {/* Search */}
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-300" />
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="Search items..."
          className="w-full pl-10 pr-4 py-3 bg-white border border-neutral-100 rounded-xl text-sm outline-none focus:border-[#0F2B3C] transition-colors"
        />
      </div>

      {/* Product categories. Mainline syrups, then seasonal syrups. */}
      {countSections.map(section => {
        const items = section.items;
        if (items.length === 0) return null;

        const filtered = searchQuery
          ? items.filter(i => i.name.toLowerCase().includes(searchQuery.toLowerCase()) || i.category.toLowerCase().includes(searchQuery.toLowerCase()) || section.title.toLowerCase().includes(searchQuery.toLowerCase()))
          : items;
        if (filtered.length === 0) return null;

        const isExpanded = !collapsedSections.has(section.key);
        const countedInCat = filtered.filter(i => parseExplicitCount(counts[i.id]) !== null).length;

        return (
          <div key={section.key} className="bg-white rounded-xl shadow-sm border border-neutral-100 overflow-hidden">
            <button
              onClick={() => toggleSection(section.key)}
              className="w-full flex items-center justify-between p-4 text-left active:bg-neutral-50 transition-colors"
            >
              <div className="flex-1">
                <h3 className="font-black text-[#0F2B3C] text-sm uppercase tracking-tight">{section.title}</h3>
                <p className="text-[10px] text-neutral-400 font-bold">{filtered.length} items {countedInCat > 0 && `· ${countedInCat} counted`}</p>
              </div>
              <div className="flex items-center gap-2">
                {countedInCat === filtered.length && filtered.length > 0 && (
                  <CheckCircle size={16} className="text-green-500" />
                )}
                {isExpanded ? <ChevronUp size={18} className="text-neutral-400" /> : <ChevronDown size={18} className="text-neutral-400" />}
              </div>
            </button>

            {isExpanded && (
              <div className="border-t border-neutral-100">
                {filtered.map(item => {
                  const par = item.par ?? 0;
                  const lastVal = lastCountValues[item.id];
                  const draft = counts[item.id] ?? '';
                  const entered = parseExplicitCount(draft);
                  const isCounted = entered !== null;
                  const useUp = isUseUpStatus(item.catalogStatus);
                  const reorderFlag = isAtOrUnderReorder({
                    onHand: entered !== null ? entered : (lastVal ?? null),
                    reorderPoint: item.reorderPoint,
                    par,
                    catalogStatus: item.catalogStatus,
                  });

                  return (
                    <div key={item.id} className={`flex items-center justify-between px-4 py-3 border-b border-neutral-50 ${reorderFlag ? 'bg-amber-50/70' : isCounted ? 'bg-green-50/30' : ''}`}>
                      <div className="flex-1 min-w-0 mr-3">
                        <p className="text-sm font-bold text-[#0F2B3C] truncate">{item.name}</p>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          <span className="text-[9px] font-black text-neutral-400 uppercase">Par: {par}</span>
                          <span className="text-[9px] font-bold text-blue-400">Last: {lastVal !== undefined ? lastVal : '—'}</span>
                          {item.unit && <span className="text-[9px] text-neutral-300 font-medium">{item.unit}</span>}
                          {item.packSize != null && item.packSize > 1 && (
                            <span className="text-[9px] font-bold text-neutral-500">Case of {item.packSize}</span>
                          )}
                          {useUp && <span className="text-[9px] font-black uppercase text-neutral-500">Use up</span>}
                          {reorderFlag && <span className="text-[9px] font-black uppercase text-amber-700">At reorder</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => stepCount(item.id, -1)}
                          className="w-11 h-11 flex items-center justify-center rounded-xl bg-neutral-100 text-neutral-600 active:bg-neutral-200 transition-colors font-bold text-lg"
                        >
                          <Minus size={18} />
                        </button>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={draft}
                          placeholder="—"
                          aria-label={`Count ${item.name}`}
                          onChange={e => setCountDraft(item.id, e.target.value)}
                          className="w-14 h-11 text-center text-lg font-black text-[#0F2B3C] bg-white border-2 border-neutral-200 rounded-xl outline-none focus:border-[#0F2B3C] transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => stepCount(item.id, 1)}
                          className="w-11 h-11 flex items-center justify-center rounded-xl bg-[#0F2B3C] text-white active:bg-[#1a3d54] transition-colors font-bold text-lg"
                        >
                          <Plus size={18} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {countError && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200">
          <AlertTriangle size={16} className="text-red-600 shrink-0 mt-0.5" />
          <p className="text-xs font-bold text-red-800">{countError}</p>
        </div>
      )}

      {/* Submit */}
      <button
        onClick={handleSubmitCount}
        disabled={submitting}
        className={`w-full py-5 rounded-xl font-black uppercase text-xs tracking-widest flex items-center justify-center gap-3 transition-all active:scale-[0.98] shadow-lg ${
          submitted
            ? 'bg-green-600 text-white'
            : countedCount < totalItems
              ? 'bg-[#0F2B3C] text-white hover:bg-[#1a3d54]'
              : 'bg-[#0F2B3C] text-white hover:bg-[#1a3d54]'
        }`}
      >
        {submitted ? (
          <><CheckCircle size={18} /> Count Submitted</>
        ) : submitting ? (
          'Submitting...'
        ) : (
          <><Send size={16} /> Submit Count ({countedCount}/{totalItems})</>
        )}
      </button>
    </div>
  );

  // ─── MANAGER: ORDER REPORT ───

  const renderOrderReport = () => (
    <div className="space-y-4">
      {/* Vendor summary cards */}
      {orderRollup.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {orderRollup.map(vs => (
            <div key={vs.vendor} className="bg-white rounded-xl p-4 shadow-sm border border-neutral-100">
              <p className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1">{vs.vendor}</p>
              <p className="text-2xl font-black text-red-600">{vs.units}</p>
              <p className="text-[10px] text-neutral-400 font-bold">{vs.lines} line{vs.lines === 1 ? '' : 's'} · order to par</p>
            </div>
          ))}
        </div>
      )}

      {/* Last count info */}
      {latestCount && (
        <div className="bg-white rounded-xl p-4 shadow-sm border border-neutral-100 flex items-center justify-between">
          <div>
            <p className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-0.5">Based on count from</p>
            <p className="text-sm font-bold text-[#0F2B3C]">{new Date(latestCount.date).toLocaleDateString()} by {latestCount.submittedByName}</p>
          </div>
          <BarChart3 size={20} className="text-neutral-300" />
        </div>
      )}

      {/* Filter toggle */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => setShowBelowParOnly(!showBelowParOnly)}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${
            showBelowParOnly ? 'bg-red-600 text-white' : 'bg-neutral-100 text-neutral-500'
          }`}
        >
          <Filter size={14} />
          {showBelowParOnly ? 'Below Par Only' : 'Show All'}
        </button>
      </div>

      {/* Items by vendor */}
      {(Object.entries(ordersByVendor) as [string, OrderEntry[]][]).sort(([a], [b]) => a.localeCompare(b)).map(([vendor, items]) => (
        <div key={vendor} className="bg-white rounded-xl shadow-sm border border-neutral-100 overflow-hidden">
          <div className="px-4 py-3 bg-[#0F2B3C] flex items-center justify-between">
            <h3 className="font-black text-white text-xs uppercase tracking-widest">{vendor}</h3>
            <span className="text-[10px] font-bold text-white/60">{items.length} items</span>
          </div>
          <div className="divide-y divide-neutral-50">
            {items.map(({ item, currentCount, par, orderQty }) => {
              const needsOrder = orderQty !== null && orderQty > 0;
              return (
                <div key={item.id} className={`flex items-center justify-between px-4 py-3 ${needsOrder ? 'bg-red-50/50' : ''}`}>
                  <div className="flex-1 min-w-0 mr-3">
                    <p className="text-sm font-bold text-[#0F2B3C] truncate">{item.name}</p>
                    <p className="text-[10px] text-neutral-400 font-medium">{item.category} {item.unit && `· ${item.unit}`}</p>
                  </div>
                  <div className="flex items-center gap-4 text-right">
                    <div>
                      <p className="text-[9px] font-black uppercase tracking-widest text-neutral-400">Count</p>
                      <p className="text-sm font-bold text-[#0F2B3C]">{currentCount ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-[9px] font-black uppercase tracking-widest text-neutral-400">Par</p>
                      <p className="text-sm font-bold text-[#0F2B3C]">{par}</p>
                    </div>
                    <div className="min-w-[50px]">
                      <p className="text-[9px] font-black uppercase tracking-widest text-neutral-400">Order</p>
                      {isUseUpStatus(item.catalogStatus) ? (
                        <p className="text-sm font-bold text-neutral-400">Use up</p>
                      ) : needsOrder ? (
                        <p className="text-sm font-black text-red-600">{orderQty}</p>
                      ) : (
                        <p className="text-sm font-bold text-green-600">OK</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {Object.keys(ordersByVendor).length === 0 && (
        <div className="py-16 text-center">
          <CheckCircle size={48} className="mx-auto text-green-500 mb-4" />
          <p className="text-neutral-400 uppercase font-black text-xs tracking-widest">
            {showBelowParOnly ? 'All items are at or above par' : 'No items to display'}
          </p>
        </div>
      )}
    </div>
  );

  // ─── MANAGER: PAR MANAGEMENT ───

  const renderParManagement = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-black text-[#0F2B3C] uppercase tracking-tight">Manage Items & Pars</h3>
        <button
          onClick={() => setAddingItem(true)}
          className="flex items-center gap-2 px-4 py-2 bg-[#0F2B3C] text-white rounded-lg text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all"
        >
          <PlusCircle size={14} /> Add Item
        </button>
      </div>

      {/* Add new item form */}
      {addingItem && (
        <div className="bg-white rounded-xl p-4 shadow-sm border-2 border-[#0F2B3C] space-y-3">
          <h4 className="font-black text-sm text-[#0F2B3C] uppercase tracking-tight">New Item</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Name</label>
              <input value={newItem.name || ''} onChange={e => setNewItem(p => ({ ...p, name: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" placeholder="Item name" />
            </div>
            <div>
              <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Brand</label>
              <input value={newItem.brand || ''} onChange={e => setNewItem(p => ({ ...p, brand: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" placeholder="Brand (optional)" />
            </div>
            <div>
              <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Category</label>
              <input list="categories" value={newItem.category || ''} onChange={e => setNewItem(p => ({ ...p, category: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" placeholder="Category" />
              <datalist id="categories">{categories.map(c => <option key={c} value={c} />)}</datalist>
            </div>
            <div>
              <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Vendor</label>
              <input list="vendors" value={newItem.vendor || ''} onChange={e => setNewItem(p => ({ ...p, vendor: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" placeholder="Vendor" />
              <datalist id="vendors">{vendors.map(v => <option key={v} value={v} />)}</datalist>
            </div>
            <div>
              <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Storage Location</label>
              <select value={(newItem.storageLocation === 'Freezer' ? 'Walk-In Cooler' : newItem.storageLocation) || 'Dry Storage'} onChange={e => setNewItem(p => ({ ...p, storageLocation: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]">
                {WALK_GROUPS.map(group => <option key={group} value={STORAGE_FOR_GROUP[group]}>{group}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Unit</label>
              <input value={newItem.unit || ''} onChange={e => setNewItem(p => ({ ...p, unit: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" placeholder="e.g., bottles, bags" />
            </div>
            <div>
              <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Par</label>
              <input type="number" inputMode="numeric" value={newItem.par ?? ''} onChange={e => setNewItem(p => ({ ...p, par: parseInt(e.target.value) || 0 }))}
                className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" placeholder="0" />
            </div>
          </div>
          <div className="flex gap-3 pt-2">
            <button onClick={handleAddNewItem} disabled={!newItem.name || !newItem.category || !newItem.vendor}
              className="flex-1 py-3 bg-green-600 text-white rounded-lg font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 disabled:opacity-40 active:scale-95 transition-all">
              <Save size={14} /> Save Item
            </button>
            <button onClick={() => setAddingItem(false)}
              className="px-6 py-3 bg-neutral-100 text-neutral-500 rounded-lg font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Existing items by category */}
      {parGroups.map(group => (
          <div key={group.category} className="bg-white rounded-xl shadow-sm border border-neutral-100 overflow-hidden">
            <div className="px-4 py-3 bg-neutral-50 border-b border-neutral-100">
              <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">{group.category} ({group.total})</p>
            </div>
            {group.blocks.map(block => (
              <div key={block.key}>
                {block.label && (
                  <div className="px-4 py-2 bg-white border-b border-neutral-100">
                    <p className="text-[10px] font-black uppercase tracking-widest text-[#0F2B3C]">{block.label}</p>
                  </div>
                )}
                <div className="divide-y divide-neutral-50">
              {block.items.map(item => {
                const isEditing = editingItem?.id === item.id;
                if (isEditing) {
                  return (
                    <div key={item.id} className="p-4 bg-blue-50/30 space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Name</label>
                          <input value={editingItem.name} onChange={e => setEditingItem({ ...editingItem, name: e.target.value })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Vendor</label>
                          <input list="vendors-edit" value={editingItem.vendor} onChange={e => setEditingItem({ ...editingItem, vendor: e.target.value })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                          <datalist id="vendors-edit">{vendors.map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Category</label>
                          <input list="categories-edit" value={editingItem.category} onChange={e => setEditingItem({ ...editingItem, category: e.target.value })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                          <datalist id="categories-edit">{categories.map(c => <option key={c} value={c} />)}</datalist>
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Storage</label>
                          <select value={editingItem.storageLocation === 'Freezer' ? 'Walk-In Cooler' : editingItem.storageLocation} onChange={e => setEditingItem({ ...editingItem, storageLocation: e.target.value, locationGroup: locationGroupFor({ storageLocation: e.target.value }) })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]">
                            {WALK_GROUPS.map(group => <option key={group} value={STORAGE_FOR_GROUP[group]}>{group}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Unit</label>
                          <input value={editingItem.unit || ''} onChange={e => setEditingItem({ ...editingItem, unit: e.target.value })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Brand</label>
                          <input value={editingItem.brand || ''} onChange={e => setEditingItem({ ...editingItem, brand: e.target.value })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Par</label>
                          <input type="number" inputMode="numeric" value={editingItem.par ?? 0}
                            onChange={e => setEditingItem({ ...editingItem, par: parseInt(e.target.value) || 0 })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Reorder point</label>
                          <input type="number" inputMode="numeric" value={editingItem.reorderPoint ?? 0}
                            onChange={e => setEditingItem({ ...editingItem, reorderPoint: parseInt(e.target.value) || 0 })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                        </div>
                        <div>
                          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Pack size</label>
                          <input type="number" inputMode="numeric" value={editingItem.packSize ?? 1}
                            onChange={e => setEditingItem({ ...editingItem, packSize: Math.max(1, parseInt(e.target.value) || 1) })}
                            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" />
                        </div>
                        {isAdmin && (
                          <div>
                            <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400 mb-1 block">Unit cost ($)</label>
                            <input type="number" inputMode="decimal" value={editingItem.unitCost ?? ''}
                              onChange={e => {
                                const raw = e.target.value.trim();
                                setEditingItem({ ...editingItem, unitCost: raw === '' ? undefined : Number(raw) });
                              }}
                              className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]" placeholder="optional" />
                          </div>
                        )}
                      </div>
                      <div className="flex gap-3 pt-1">
                        <button onClick={() => handleSaveItem(editingItem)}
                          className="flex-1 py-2.5 bg-green-600 text-white rounded-lg font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 active:scale-95 transition-all">
                          <Save size={14} /> Save
                        </button>
                        <button onClick={() => setEditingItem(null)}
                          className="px-4 py-2.5 bg-neutral-100 text-neutral-500 rounded-lg font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all">
                          Cancel
                        </button>
                        <button onClick={() => { handleDeactivateItem(item.id); setEditingItem(null); }}
                          className="px-4 py-2.5 bg-red-50 text-red-600 rounded-lg font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-1 active:scale-95 transition-all">
                          <Trash2 size={12} /> Remove
                        </button>
                      </div>
                    </div>
                  );
                }

                const par = item.par ?? 0;
                const isConfirmingDelete = confirmDeleteId === item.id;
                return (
                  <div key={item.id} className="px-4 py-3 border-b border-neutral-50">
                    {isConfirmingDelete ? (
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-xs font-bold text-red-700 flex-1">Delete "{item.name}" permanently?</p>
                        <button onClick={() => { handleDeleteItem(item.id); setConfirmDeleteId(null); }}
                          className="px-4 py-2 bg-red-600 text-white rounded-lg font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all">
                          Delete
                        </button>
                        <button onClick={() => setConfirmDeleteId(null)}
                          className="px-4 py-2 bg-neutral-100 text-neutral-500 rounded-lg font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all">
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between">
                        <div className="flex-1 min-w-0 mr-3">
                          <p className="text-sm font-bold text-[#0F2B3C] truncate">{item.name}</p>
                          <p className="text-[10px] text-neutral-400 font-medium">{item.vendor} {item.brand && `· ${item.brand}`} {item.unit && `· ${item.unit}`}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="text-right mr-1">
                            <p className="text-[9px] font-black uppercase tracking-widest text-neutral-400">Par</p>
                            <p className="text-sm font-bold text-[#0F2B3C]">{par}</p>
                          </div>
                          <button onClick={() => setEditingItem({ ...item })}
                            className="p-2 rounded-lg bg-neutral-100 text-neutral-500 hover:bg-neutral-200 transition-colors active:scale-95">
                            <Edit3 size={14} />
                          </button>
                          <button onClick={() => setConfirmDeleteId(item.id)}
                            className="p-2 rounded-lg bg-red-50 text-red-400 hover:bg-red-100 hover:text-red-600 transition-colors active:scale-95">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
                </div>
              </div>
            ))}
          </div>
      ))}
    </div>
  );

  // ─── MANAGER: COUNT HISTORY ───

  const renderHistory = () => (
    <div className="space-y-4">
      {storeCounts.length === 0 ? (
        <div className="py-16 text-center">
          <Archive size={48} className="mx-auto text-neutral-300 mb-4" />
          <p className="text-neutral-400 uppercase font-black text-xs tracking-widest">No counts submitted yet</p>
        </div>
      ) : (
        storeCounts.map(count => (
          <div key={count.id} className="bg-white rounded-xl shadow-sm border border-neutral-100 overflow-hidden">
            <div className="px-4 py-3 bg-neutral-50 border-b border-neutral-100 flex items-center justify-between">
              <div>
                <p className="text-sm font-black text-[#0F2B3C]">{new Date(count.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</p>
                <p className="text-[10px] text-neutral-400 font-bold">By {count.submittedByName} at {new Date(count.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
              </div>
              <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">
                {Object.keys(count.counts).length} items
              </span>
            </div>
            <div className="divide-y divide-neutral-50 max-h-64 overflow-y-auto">
              {Object.entries(count.counts).map(([itemId, qty]) => {
                const item = inventoryItems.find(i => i.id === itemId);
                const label = countHistoryLabel(inventoryItems, itemId);
                const par = item?.par ?? label.par;
                const belowPar = par > 0 && qty < par;
                return (
                  <div key={itemId} className={`flex items-center justify-between px-4 py-2 ${belowPar ? 'bg-red-50/50' : ''}`}>
                    <p className="text-xs font-medium text-[#0F2B3C] truncate flex-1 mr-2">
                      {label.name}
                      {item && item.active === false ? ' (removed)' : ''}
                    </p>
                    <div className="flex items-center gap-3">
                      <span className={`text-xs font-black ${belowPar ? 'text-red-600' : 'text-[#0F2B3C]'}`}>{qty}</span>
                      {par > 0 && <span className="text-[10px] text-neutral-300">/ {par}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </div>
  );

  // ─── MAIN RENDER ───

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <div className="p-3 bg-[#0F2B3C] text-white rounded-xl shadow-lg">
          <Package size={24} />
        </div>
        <div>
          <h1 className="text-xl font-black text-[#0F2B3C] uppercase tracking-tight">Inventory</h1>
          <p className="text-xs text-neutral-400 font-bold">{currentStoreName}</p>
        </div>
      </div>

      {/* Manager sub-tabs */}
      {isManager ? (
        <>
          <div className="flex gap-1 bg-neutral-100 rounded-xl p-1 overflow-x-auto">
            {([
              { id: 'count', label: 'Count', icon: Package },
              { id: 'orders', label: 'Orders', icon: ShoppingCart },
              { id: 'pars', label: 'Par Mgmt', icon: Edit3 },
              { id: 'history', label: 'History', icon: Clock },
              ...(isAdmin ? [{ id: 'warehouse', label: 'Warehouse', icon: Warehouse }] : []),
            ] as { id: 'count' | 'orders' | 'pars' | 'history' | 'warehouse'; label: string; icon: any }[]).map(tab => (
              <button
                key={tab.id}
                onClick={() => setManagerTab(tab.id)}
                className={`flex-1 flex items-center justify-center gap-1.5 py-3 px-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap ${
                  managerTab === tab.id
                    ? 'bg-white text-[#0F2B3C] shadow-sm'
                    : 'text-neutral-400 hover:text-neutral-600'
                }`}
              >
                <tab.icon size={14} />
                {tab.label}
              </button>
            ))}
          </div>

          {managerTab === 'count' && renderCountForm()}
          {managerTab === 'orders' && renderOrderReport()}
          {managerTab === 'pars' && renderParManagement()}
          {managerTab === 'history' && renderHistory()}
          {managerTab === 'warehouse' && isAdmin && (
            <WarehouseView currentUser={currentUser} stores={stores} />
          )}
        </>
      ) : (
        renderCountForm()
      )}
    </div>
  );
};

export default InventoryView;
