import type { BarcodeMemoryEntry, InventoryItem } from '../types';
import { addShelfLifeToDate, formatDateISO } from './dateCalc';

const ITEMS_STORAGE_KEY = 'expiry_keeper_items_v2';
const MEMORY_STORAGE_KEY = 'expiry_keeper_barcode_memory_v1';

function offsetDateISO(daysFromToday: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  return formatDateISO(d);
}

export function buildSampleItems(): InventoryItem[] {
  const nowIso = new Date().toISOString();
  const prod1 = offsetDateISO(-40);
  const prod2 = offsetDateISO(-12);
  const prod3 = offsetDateISO(-185);
  const prod4 = offsetDateISO(-60);

  return [
    {
      id: `sample-1-${Date.now()}`,
      barcode: '6956553401228',
      name: '百事可乐无糖可乐型汽水 PET500毫升',
      brand: '百事可乐',
      spec: 'PET500毫升',
      shelfLife: '9个月',
      productionDate: prod1,
      expiryDate: addShelfLifeToDate(prod1, '9个月'),
      category: '食品饮料',
      location: '冷藏室',
      quantity: 2,
      opened: false,
      notes: '冷藏后饮用风味更佳',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: `sample-2-${Date.now()}`,
      barcode: '6901236341582',
      name: '光明 优倍高品质鲜牛奶 950ml',
      brand: '光明',
      spec: '950ml',
      shelfLife: '15天',
      productionDate: prod2,
      expiryDate: addShelfLifeToDate(prod2, '15天'),
      category: '乳品烘焙',
      location: '冷藏室',
      quantity: 1,
      opened: true,
      notes: '2-6℃ 冷藏保存',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: `sample-3-${Date.now()}`,
      barcode: '6921168593910',
      name: '农夫山泉 东方树叶乌龙茶 500ml',
      brand: '农夫山泉',
      spec: '500ml',
      shelfLife: '9个月',
      productionDate: prod4,
      expiryDate: addShelfLifeToDate(prod4, '9个月'),
      category: '食品饮料',
      location: '常温橱柜',
      quantity: 4,
      opened: false,
      notes: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: `sample-4-${Date.now()}`,
      barcode: '6902538005141',
      name: '海天 零添加特级生抽酱油 500ml',
      brand: '海天',
      spec: '500ml',
      shelfLife: '180天',
      productionDate: prod3,
      expiryDate: addShelfLifeToDate(prod3, '180天'),
      category: '调味粮油',
      location: '常温橱柜',
      quantity: 1,
      opened: true,
      notes: '开封后建议冷藏',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

export function loadInventoryItems(): InventoryItem[] {
  try {
    const raw = localStorage.getItem(ITEMS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return (parsed as InventoryItem[]).map((it) => ({
        ...it,
        opened: Boolean(it.opened),
      }));
    }
    return [];
  } catch {
    return [];
  }
}

export function saveInventoryItems(items: InventoryItem[]): void {
  try {
    localStorage.setItem(ITEMS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadBarcodeMemory(): Record<string, BarcodeMemoryEntry> {
  try {
    const raw = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const map = parsed as Record<string, BarcodeMemoryEntry>;
      // Automatically purge old wrongly pre-seeded 6956553401228 -> 海木林 entry
      if (map['6956553401228']?.name?.includes('海木林')) {
        delete map['6956553401228'];
        localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(map));
      }
      return map;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveBarcodeMemory(map: Record<string, BarcodeMemoryEntry>): void {
  try {
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function lookupLocalBarcodeMemory(barcode: string): BarcodeMemoryEntry | null {
  const clean = barcode.trim();
  if (!clean) return null;
  const map = loadBarcodeMemory();
  const entry = map[clean];
  if (!entry) return null;
  // Increment hit count
  map[clean] = { ...entry, hitCount: (entry.hitCount || 0) + 1 };
  saveBarcodeMemory(map);
  return map[clean];
}

export function upsertBarcodeMemory(entry: Omit<BarcodeMemoryEntry, 'updatedAt' | 'hitCount'>): BarcodeMemoryEntry {
  const clean = entry.barcode.trim();
  const map = loadBarcodeMemory();
  const existing = map[clean];
  const updated: BarcodeMemoryEntry = {
    ...existing,
    ...entry,
    barcode: clean,
    updatedAt: new Date().toISOString(),
    hitCount: existing ? existing.hitCount + 1 : 1,
  };
  map[clean] = updated;
  saveBarcodeMemory(map);
  return updated;
}

export function deleteBarcodeMemoryEntry(barcode: string): Record<string, BarcodeMemoryEntry> {
  const map = loadBarcodeMemory();
  delete map[barcode];
  saveBarcodeMemory(map);
  return map;
}

export function exportAllBackupData(): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      items: loadInventoryItems(),
      barcodeMemory: loadBarcodeMemory(),
    },
    null,
    2
  );
}

export function importBackupData(jsonText: string): {
  items: InventoryItem[];
  memory: Record<string, BarcodeMemoryEntry>;
} {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('备份文件格式不正确');
  }
  const items: InventoryItem[] = Array.isArray(parsed.items) ? parsed.items : [];
  const memory: Record<string, BarcodeMemoryEntry> =
    parsed.barcodeMemory && typeof parsed.barcodeMemory === 'object' ? parsed.barcodeMemory : {};
  saveInventoryItems(items);
  saveBarcodeMemory(memory);
  return { items, memory };
}
