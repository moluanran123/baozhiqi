export type ScanFieldKey =
  | 'barcode'
  | 'name'
  | 'shelfLife'
  | 'productionDate'
  | 'expiryDate';

export type ItemCategory =
  | '食品饮料'
  | '乳品烘焙'
  | '调味粮油'
  | '生鲜蔬果'
  | '日化个护'
  | '医药保健'
  | '其他';

export type StorageLocation =
  | '常温橱柜'
  | '冷藏室'
  | '冷冻室'
  | '浴室梳妆'
  | '家庭药箱'
  | '其他位置';

export const ITEM_CATEGORIES: ItemCategory[] = [
  '食品饮料',
  '乳品烘焙',
  '调味粮油',
  '生鲜蔬果',
  '日化个护',
  '医药保健',
  '其他',
];

export const STORAGE_LOCATIONS: StorageLocation[] = [
  '常温橱柜',
  '冷藏室',
  '冷冻室',
  '浴室梳妆',
  '家庭药箱',
  '其他位置',
];

export interface DetectedTextBox {
  field: ScanFieldKey | 'other';
  label: string;
  text: string;
  /** [ymin, xmin, ymax, xmax] normalized 0-1000 */
  box: [number, number, number, number];
}

export interface ScanDraft {
  id?: string;
  barcode: string;
  barcodeFormat?: string;
  name: string;
  brand?: string;
  spec?: string;
  shelfLife: string;
  productionDate: string;
  expiryDate: string;
  category: ItemCategory;
  location: StorageLocation;
  quantity: number;
  opened: boolean;
  notes: string;
  imageDataUrl?: string;
  nameSource?: 'memory' | 'ancc' | 'ai' | 'manual';
}

export interface InventoryItem {
  id: string;
  barcode: string;
  name: string;
  brand?: string;
  spec?: string;
  shelfLife: string;
  productionDate: string;
  expiryDate: string;
  category: ItemCategory;
  location: StorageLocation;
  quantity: number;
  opened: boolean;
  notes: string;
  imageDataUrl?: string;
  consumed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BarcodeMemoryEntry {
  barcode: string;
  name: string;
  brand?: string;
  spec?: string;
  shelfLife?: string;
  category?: ItemCategory;
  source: 'ancc' | 'manual' | 'ai';
  companyName?: string;
  updatedAt: string;
  hitCount: number;
}

export interface AnccLookupResponse {
  found: boolean;
  status: 'ok' | 'not_found' | 'error' | 'invalid_code';
  gtin: string;
  displayName?: string;
  message?: string;
  elapsedMs?: number;
  product?: {
    name: string;
    brand: string;
    spec: string;
    netContent: string;
    category: string;
  };
  company?: {
    name: string;
    address: string;
    manufacturerCode: string;
    barcodeStatus: string;
  };
}

export interface VisionRecognizeResponse {
  ok: boolean;
  targetField?: string;
  elapsedMs?: number;
  error?: string;
  data?: {
    barcode: string;
    name: string;
    brand: string;
    spec: string;
    shelfLife: string;
    productionDate: string;
    expiryDate: string;
    category: string;
    note: string;
    textBoxes: DetectedTextBox[];
  };
}
