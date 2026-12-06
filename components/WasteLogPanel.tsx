import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { db } from '../services/db';
import { toastAPI } from '../services/toast';
import { InventoryItem, User } from '../types';
import { isBakeryFoodItem } from '../utils/food86Bakery';
import { chicagoYmd } from '../utils/inventoryCountDraft';
import {
  dayIsFiled,
  entryError,
  NightlyWasteGate,
  WasteLogDay,
  WasteLogEntry,
  WASTE_REASONS,
  WASTE_SHIFTS,
  wasteCostFor,
  wasteReasonLabel,
  WasteReason,
  WasteShift,
} from '../utils/wasteLog';

interface WasteLogPanelProps {
  storeId: string;
  user?: User;
  mode: 'closing' | 'report';
  inventoryItems?: InventoryItem[];
  onGateChange?: (gate: NightlyWasteGate | null) => void;
}

interface PickerItem {
  id: string;
  name: string;
  unit: string;
  unitCost?: number;
  group: string;
}

function locationForStore(storeId: string): string {
  return storeId === 'store-prosper' ? 'prosper' : 'littleelm';
}

const WasteLogPanel: React.FC<WasteLogPanelProps> = ({ storeId, user, mode, inventoryItems, onGateChange }) => {
  const businessDate = chicagoYmd();
  const [days, setDays] = useState<WasteLogDay[]>([]);
  const [catalog, setCatalog] = useState<InventoryItem[]>(inventoryItems || []);
  const [food, setFood] = useState<PickerItem[]>([]);
  const [ready, setReady] = useState(false);
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState<WasteReason | ''>('');
  const [shift, setShift] = useState<WasteShift>('close');
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setReady(false);
    const [log, items, sold] = await Promise.all([
      db.fetchWasteLog(storeId).catch((): WasteLogDay[] => []),
      inventoryItems && inventoryItems.length > 0
        ? Promise.resolve(inventoryItems)
        : db.fetchInventoryItems(storeId).catch((): InventoryItem[] => []),
      toastAPI.getFoodSold(locationForStore(storeId), businessDate).catch(() => null),
    ]);
    setDays(log);
    setCatalog(items);
    const foodRows = (sold?.items || []).filter(isBakeryFoodItem).map(item => ({
      id: `food:${item.itemGuid}`,
      name: item.name,
      unit: 'each',
      group: 'Pastry & tacos',
    }));
    setFood(foodRows);
    setReady(true);
  }, [storeId, businessDate, inventoryItems]);

  useEffect(() => { load(); }, [load]);

  const today = days.find(day => day.businessDate === businessDate);
  const filed = dayIsFiled(today);

  useEffect(() => {
    if (mode !== 'closing') {
      onGateChange?.(null);
      return;
    }
    onGateChange?.({ ready, filed });
  }, [mode, ready, filed, onGateChange]);

  useEffect(() => () => onGateChange?.(null), [onGateChange]);

  const picker = useMemo(() => {
    const catalogRows: PickerItem[] = catalog
      .filter(item => item.active !== false)
      .map(item => ({
        id: item.id,
        name: item.name,
        unit: item.unit || 'each',
        unitCost: item.unitCost,
        group: 'Catalog',
      }));
    const needle = query.trim().toLowerCase();
    return [...catalogRows, ...food].filter(item => !needle || item.name.toLowerCase().includes(needle));
  }, [catalog, food, query]);

  const selected = picker.find(item => item.id === itemId) || [...catalog.map(item => ({
    id: item.id, name: item.name, unit: item.unit || 'each', unitCost: item.unitCost, group: 'Catalog',
  })), ...food].find(item => item.id === itemId);

  const readOnly = mode === 'report' || !user;

  const saveLine = async () => {
    if (!user || readOnly) return;
    const parsedQty = Number(qty);
    const draft: WasteLogEntry = {
      id: '',
      storeId,
      businessDate,
      shift,
      itemId,
      itemName: selected?.name || '',
      qty: parsedQty,
      unit: selected?.unit || '',
      reason: reason as WasteReason,
      note: note.trim() || undefined,
      loggedBy: user.id,
      loggedByName: user.name,
      loggedAt: new Date().toISOString(),
      unitCost: selected?.unitCost,
      wasteCost: wasteCostFor(parsedQty, selected?.unitCost),
    };
    const problem = entryError(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    const next = await db.upsertWasteLogEntry(draft);
    setSaving(false);
    if (!next) {
      setError('Could not save that line. Try again.');
      return;
    }
    setDays(next);
    setQty('');
    setNote('');
  };

  const removeLine = async (entryId: string) => {
    if (!user || readOnly) return;
    setSaving(true);
    const next = await db.removeWasteLogEntry(storeId, businessDate, entryId);
    setSaving(false);
    if (next) setDays(next);
  };

  const nothing = async () => {
    if (!user || readOnly) return;
    setSaving(true);
    setError(null);
    const next = await db.markNothingWasted({
      storeId,
      businessDate,
      by: user.id,
      byName: user.name,
      at: new Date().toISOString(),
    });
    setSaving(false);
    if (!next) {
      setError('Could not close the night. If lines are already logged, remove them first.');
      return;
    }
    setDays(next);
  };

  const entries = today?.entries || [];

  return (
    <div className="bg-white rounded-xl border border-neutral-100 shadow-sm p-4 space-y-4">
      <div>
        <h3 className="text-sm font-black text-[#0F2B3C] uppercase tracking-tight">Nightly waste log</h3>
        <p className="text-[11px] text-neutral-500 font-medium mt-1">
          Anything thrown out, spilled, remade, or comped today. Pastry and taco leftovers still go in the food list above. An empty log does not count — tap Nothing wasted today if the night was clean.
        </p>
      </div>

      {today?.nothingWasted && entries.length === 0 && (
        <div className="rounded-xl bg-green-50 border border-green-100 px-3 py-2 text-xs font-bold text-green-800">
          Nothing wasted today{today.nothingWastedByName ? ` · ${today.nothingWastedByName}` : ''}.
        </div>
      )}

      {entries.length > 0 && (
        <div className="divide-y divide-neutral-50 border border-neutral-100 rounded-xl">
          {entries.map(entry => (
            <div key={entry.id} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0F2B3C] truncate">{entry.itemName}</p>
                <p className="text-[10px] text-neutral-500 font-medium">
                  {entry.qty} {entry.unit} · {wasteReasonLabel(entry.reason)} · {entry.shift}
                  {typeof entry.wasteCost === 'number' ? ` · $${entry.wasteCost.toFixed(2)}` : ''}
                  {entry.note ? ` · ${entry.note}` : ''}
                </p>
              </div>
              {!readOnly && (
                <button type="button" onClick={() => removeLine(entry.id)} className="p-2 text-red-400" aria-label={`Remove ${entry.itemName}`}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {!readOnly && (
        <div className="space-y-3">
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search catalog and food"
            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]"
          />
          <select
            aria-label="Waste item"
            value={itemId}
            onChange={e => setItemId(e.target.value)}
            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]"
          >
            <option value="">Pick an item</option>
            <optgroup label="Catalog">
              {picker.filter(item => item.group === 'Catalog').map(item => (
                <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>
              ))}
            </optgroup>
            {picker.some(item => item.group === 'Pastry & tacos') && (
              <optgroup label="Pastry & tacos">
                {picker.filter(item => item.group === 'Pastry & tacos').map(item => (
                  <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>
                ))}
              </optgroup>
            )}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input
              aria-label="Waste quantity"
              value={qty}
              onChange={e => setQty(e.target.value)}
              inputMode="decimal"
              placeholder={selected ? `Qty (${selected.unit})` : 'Qty'}
              className="px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]"
            />
            <select
              aria-label="Shift"
              value={shift}
              onChange={e => setShift(e.target.value as WasteShift)}
              className="px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]"
            >
              {WASTE_SHIFTS.map(value => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </div>
          <select
            aria-label="Waste reason"
            value={reason}
            onChange={e => setReason(e.target.value as WasteReason | '')}
            className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]"
          >
            <option value="">Reason</option>
            {WASTE_REASONS.map(row => (
              <option key={row.id} value={row.id}>{row.label}</option>
            ))}
          </select>
          {reason === 'other' && (
            <input
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="Note (required for Other)"
              className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm outline-none focus:border-[#0F2B3C]"
            />
          )}
          {selected && typeof selected.unitCost === 'number' && qty.trim() !== '' && Number(qty) > 0 && (
            <p className="text-[11px] font-bold text-neutral-500">
              Waste ${wasteCostFor(Number(qty), selected.unitCost)?.toFixed(2)} at ${selected.unitCost.toFixed(2)} / {selected.unit}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={saveLine}
              disabled={saving}
              className="flex-1 py-3 bg-[#0F2B3C] text-white rounded-lg font-black uppercase text-[10px] tracking-widest disabled:opacity-40"
            >
              Add line
            </button>
            <button
              type="button"
              onClick={nothing}
              disabled={saving || entries.length > 0}
              className="flex-1 py-3 bg-neutral-100 text-[#0F2B3C] rounded-lg font-black uppercase text-[10px] tracking-widest disabled:opacity-40"
            >
              Nothing wasted today
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200">
          <AlertTriangle size={16} className="text-red-600 shrink-0 mt-0.5" />
          <p className="text-xs font-bold text-red-800">{error}</p>
        </div>
      )}

      {mode === 'closing' && !filed && (
        <p className="text-[11px] font-bold text-amber-800">
          Close stays locked until this log is filed or you tap Nothing wasted today.
        </p>
      )}
    </div>
  );
};

export default WasteLogPanel;
