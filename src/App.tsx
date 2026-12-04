import { useCallback, useEffect, useState } from 'react';
import { Camera, List, Sparkles, User, X } from 'lucide-react';
import { BarcodeMemoryView } from './components/BarcodeMemoryView';
import { ConfirmItemView } from './components/ConfirmItemView';
import { FullscreenScanner } from './components/FullscreenScanner';
import { InventoryView } from './components/InventoryView';
import type { BarcodeMemoryEntry, InventoryItem, ScanDraft } from './types';
import {
  buildSampleItems,
  deleteBarcodeMemoryEntry,
  loadBarcodeMemory,
  loadInventoryItems,
  saveInventoryItems,
  upsertBarcodeMemory,
} from './utils/storage';

type ActiveTab = 'list' | 'mine';
type ActiveScreen = 'main' | 'scanner' | 'confirm';

function createEmptyDraft(): ScanDraft {
  return {
    barcode: '',
    name: '',
    brand: '',
    spec: '',
    shelfLife: '',
    productionDate: '',
    expiryDate: '',
    category: '食品饮料',
    location: '常温橱柜',
    quantity: 1,
    opened: false,
    notes: '',
  };
}

export default function App() {
  const [items, setItems] = useState<InventoryItem[]>(() => loadInventoryItems());
  const [memoryMap, setMemoryMap] = useState<Record<string, BarcodeMemoryEntry>>(() =>
    loadBarcodeMemory()
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>('list');
  const [screen, setScreen] = useState<ActiveScreen>('main');
  const [scannerInitialMode, setScannerInitialMode] = useState<'camera' | 'photo'>('camera');
  const [actionMenuOpen, setActionMenuOpen] = useState(false);

  const [draft, setDraft] = useState<ScanDraft>(createEmptyDraft);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [toast, setToast] = useState<string>('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  const handleOpenCameraScan = useCallback(() => {
    setActionMenuOpen(false);
    setIsEditingExisting(false);
    setScannerInitialMode('camera');
    setScreen('scanner');
  }, []);

  const handleOpenPhotoRecognize = useCallback(() => {
    setActionMenuOpen(false);
    setIsEditingExisting(false);
    setScannerInitialMode('photo');
    setScreen('scanner');
  }, []);

  const handleManualAdd = useCallback(() => {
    setActionMenuOpen(false);
    setIsEditingExisting(false);
    setDraft(createEmptyDraft());
    setScreen('confirm');
  }, []);

  const handleEditItem = useCallback((item: InventoryItem) => {
    setIsEditingExisting(true);
    setDraft({
      id: item.id,
      barcode: item.barcode,
      name: item.name,
      brand: item.brand,
      spec: item.spec,
      shelfLife: item.shelfLife,
      productionDate: item.productionDate,
      expiryDate: item.expiryDate,
      category: item.category,
      location: item.location,
      quantity: item.quantity,
      opened: Boolean(item.opened),
      notes: item.notes,
      imageDataUrl: item.imageDataUrl,
      nameSource: 'manual',
    });
    setScreen('confirm');
  }, []);

  const handleScannerSaveDraft = useCallback((nextDraft: ScanDraft) => {
    setIsEditingExisting(false);
    setDraft(nextDraft);
    setScreen('confirm');
  }, []);

  const handleConfirmSaveItem = useCallback(
    (confirmed: ScanDraft) => {
      const nowIso = new Date().toISOString();

      if (confirmed.barcode && confirmed.name) {
        const source =
          confirmed.nameSource === 'ancc'
            ? 'ancc'
            : confirmed.nameSource === 'ai'
              ? 'ai'
              : 'manual';
        upsertBarcodeMemory({
          barcode: confirmed.barcode,
          name: confirmed.name,
          brand: confirmed.brand,
          spec: confirmed.spec,
          shelfLife: confirmed.shelfLife || undefined,
          category: confirmed.category,
          source,
        });
        setMemoryMap(loadBarcodeMemory());
      }

      setItems((prev) => {
        let next: InventoryItem[];
        if (confirmed.id) {
          next = prev.map((it) =>
            it.id === confirmed.id
              ? {
                  ...it,
                  barcode: confirmed.barcode,
                  name: confirmed.name,
                  brand: confirmed.brand,
                  spec: confirmed.spec,
                  shelfLife: confirmed.shelfLife,
                  productionDate: confirmed.productionDate,
                  expiryDate: confirmed.expiryDate,
                  category: confirmed.category,
                  location: confirmed.location,
                  quantity: confirmed.quantity,
                  opened: Boolean(confirmed.opened),
                  notes: confirmed.notes,
                  imageDataUrl: confirmed.imageDataUrl,
                  updatedAt: nowIso,
                }
              : it
          );
        } else {
          const newItem: InventoryItem = {
            id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            barcode: confirmed.barcode,
            name: confirmed.name,
            brand: confirmed.brand,
            spec: confirmed.spec,
            shelfLife: confirmed.shelfLife,
            productionDate: confirmed.productionDate,
            expiryDate: confirmed.expiryDate,
            category: confirmed.category,
            location: confirmed.location,
            quantity: confirmed.quantity,
            opened: Boolean(confirmed.opened),
            notes: confirmed.notes,
            imageDataUrl: confirmed.imageDataUrl,
            consumed: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          next = [newItem, ...prev];
        }
        saveInventoryItems(next);
        return next;
      });

      setScreen('main');
      setActiveTab('list');
      showToast(confirmed.id ? '物品信息已更新' : '已入库并更新本地条码记忆');
    },
    [showToast]
  );

  const handleToggleOpened = useCallback(
    (id: string) => {
      setItems((prev) => {
        const next = prev.map((it) =>
          it.id === id ? { ...it, opened: !it.opened, updatedAt: new Date().toISOString() } : it
        );
        saveInventoryItems(next);
        return next;
      });
    },
    []
  );

  const handleDeleteItem = useCallback(
    (id: string) => {
      setItems((prev) => {
        const next = prev.filter((it) => it.id !== id);
        saveInventoryItems(next);
        return next;
      });
      showToast('已删除该物品');
    },
    [showToast]
  );

  const handleUpsertMemory = useCallback(
    (entry: Omit<BarcodeMemoryEntry, 'updatedAt' | 'hitCount'>) => {
      upsertBarcodeMemory(entry);
      setMemoryMap(loadBarcodeMemory());
    },
    []
  );

  const handleDeleteMemory = useCallback(
    (barcode: string) => {
      const updated = deleteBarcodeMemoryEntry(barcode);
      setMemoryMap(updated);
      showToast('已移除该条码记忆');
    },
    [showToast]
  );

  const handleQuickCreateFromMemory = useCallback((entry: BarcodeMemoryEntry) => {
    setIsEditingExisting(false);
    setDraft({
      barcode: entry.barcode,
      name: entry.name,
      brand: entry.brand || '',
      spec: entry.spec || '',
      shelfLife: entry.shelfLife || '',
      productionDate: '',
      expiryDate: '',
      category: entry.category || '食品饮料',
      location: '常温橱柜',
      quantity: 1,
      opened: false,
      notes: '',
      nameSource: 'memory',
    });
    setScreen('confirm');
  }, []);

  const handleLoadSampleItems = useCallback(() => {
    const samples = buildSampleItems();
    setItems((prev) => {
      const next = [...samples, ...prev];
      saveInventoryItems(next);
      return next;
    });
    setActiveTab('list');
    showToast('已载入 4 条示例物品');
  }, [showToast]);

  const handleImportComplete = useCallback(() => {
    setItems(loadInventoryItems());
    setMemoryMap(loadBarcodeMemory());
  }, []);

  if (screen === 'scanner') {
    return (
      <FullscreenScanner
        initialMode={scannerInitialMode}
        onClose={() => setScreen('main')}
        onSaveDraft={handleScannerSaveDraft}
      />
    );
  }

  if (screen === 'confirm') {
    return (
      <ConfirmItemView
        initialDraft={draft}
        isEditing={isEditingExisting}
        onBack={() => setScreen('main')}
        onRescan={handleOpenCameraScan}
        onConfirmSave={handleConfirmSaveItem}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F2F4F8] text-[#111827] pb-24">
      {/* Clean Pure White Centered Header (Matching Screenshot 1 & 2) */}
      <header className="sticky top-0 z-30 bg-white border-b border-gray-100">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-center">
          <h1 className="text-[18px] font-semibold tracking-wide text-[#111827] whitespace-nowrap">
            保质期管家
          </h1>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-4 pt-3.5">
        {activeTab === 'list' ? (
          <InventoryView
            items={items}
            onOpenAddMenu={() => setActionMenuOpen(true)}
            onEditItem={handleEditItem}
            onToggleOpened={handleToggleOpened}
            onDeleteItem={handleDeleteItem}
          />
        ) : (
          <div className="space-y-4">
            {/* Quick sample data loader inside 我的 tab */}
            <section className="bg-white rounded-2xl shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-base font-semibold text-[#111827]">
                  我的物品与条码库
                </p>
                <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                  在库 {items.filter((i) => !i.consumed).length} 件 · 本地条码记忆 {Object.keys(memoryMap).length} 条
                </p>
              </div>
              <button
                type="button"
                onClick={handleLoadSampleItems}
                className="min-h-[40px] px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-medium text-[#0B162C] inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>导入示例物品体验</span>
              </button>
            </section>

            <BarcodeMemoryView
              memoryMap={memoryMap}
              onUpsertMemory={handleUpsertMemory}
              onDeleteMemory={handleDeleteMemory}
              onQuickCreateFromMemory={handleQuickCreateFromMemory}
              onImportComplete={handleImportComplete}
              onNotify={showToast}
            />
          </div>
        )}
      </main>

      {/* Blurred Full-Screen 3-Card Radial Action Overlay (Screenshot 2) */}
      {actionMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#4B5563]/55 backdrop-blur-md flex flex-col justify-end items-center pb-28 px-4 transition-opacity duration-150"
          onClick={() => setActionMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="选择添加物品方式"
        >
          <div
            className="flex items-end justify-center gap-4 sm:gap-7"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Left Card: 手动输入 */}
            <button
              type="button"
              onClick={handleManualAdd}
              className="w-[104px] h-[108px] sm:w-[118px] sm:h-[122px] rounded-[24px] bg-white shadow-[0_14px_34px_rgba(11,22,44,0.22)] flex flex-col items-center justify-center gap-2.5 text-[#0B162C] active:scale-95 hover:-translate-y-0.5 transition-transform"
            >
              <svg
                viewBox="0 0 40 40"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="w-10 h-10"
                aria-hidden="true"
              >
                <rect x="6" y="8" width="18" height="3.2" rx="1.6" fill="currentColor" />
                <rect x="6" y="15" width="18" height="3.2" rx="1.6" fill="currentColor" />
                <rect x="6" y="22" width="11" height="3.2" rx="1.6" fill="currentColor" />
                <path
                  d="M22.5 29.8L24.2 24.4L32.1 16.5C33 15.6 34.4 15.6 35.3 16.5L36.5 17.7C37.4 18.6 37.4 20 36.5 20.9L28.6 28.8L22.5 29.8Z"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="text-[14px] font-medium tracking-wide whitespace-nowrap">手动输入</span>
            </button>

            {/* Center Elevated Card: 图片识别 */}
            <button
              type="button"
              onClick={handleOpenPhotoRecognize}
              className="-translate-y-11 w-[104px] h-[108px] sm:w-[118px] sm:h-[122px] rounded-[24px] bg-white shadow-[0_14px_34px_rgba(11,22,44,0.22)] flex flex-col items-center justify-center gap-2.5 text-[#0B162C] active:scale-95 hover:-translate-y-12 transition-transform"
            >
              <svg
                viewBox="0 0 44 44"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="w-10 h-10"
                aria-hidden="true"
              >
                <path
                  d="M8 36L21 23"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <path
                  d="M27 8L29.2 15.2L36.8 14.5L31.4 19.6L34.4 26.8L27.5 23.2L21.5 27.6L22.8 20.1L16.5 15.8L23.9 14.7L27 8Z"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
                <rect x="13" y="13" width="3.5" height="3.5" rx="0.8" transform="rotate(45 13 13)" fill="currentColor" />
                <rect x="33" y="31" width="4" height="4" rx="0.8" transform="rotate(45 33 31)" fill="currentColor" />
              </svg>
              <span className="text-[14px] font-medium tracking-wide whitespace-nowrap">图片识别</span>
            </button>

            {/* Right Card: 扫描入库 */}
            <button
              type="button"
              onClick={handleOpenCameraScan}
              className="w-[104px] h-[108px] sm:w-[118px] sm:h-[122px] rounded-[24px] bg-white shadow-[0_14px_34px_rgba(11,22,44,0.22)] flex flex-col items-center justify-center gap-2.5 text-[#0B162C] active:scale-95 hover:-translate-y-0.5 transition-transform"
            >
              <svg
                viewBox="0 0 44 44"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="w-10 h-10"
                aria-hidden="true"
              >
                {/* 4 corner scanner brackets */}
                <path d="M5 14V8H11" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" />
                <path d="M33 8H39V14" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" />
                <path d="M5 30V36H11" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" />
                <path d="M33 36H39V30" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" />
                {/* Barcode bars */}
                <rect x="11" y="13" width="2.8" height="18" fill="currentColor" />
                <rect x="16" y="13" width="1.8" height="18" fill="currentColor" />
                <rect x="20.2" y="13" width="3.4" height="18" fill="currentColor" />
                <rect x="25.8" y="13" width="1.8" height="18" fill="currentColor" />
                <rect x="29.8" y="13" width="3" height="18" fill="currentColor" />
              </svg>
              <span className="text-[14px] font-medium tracking-wide whitespace-nowrap">扫描入库</span>
            </button>
          </div>
        </div>
      )}

      {/* Bottom Navigation Bar (Matching Screenshots 1 & 2: 列表 — Protruding Dark Navy Circle — 我的) */}
      <nav
        aria-label="底部导航"
        className="fixed bottom-0 inset-x-0 z-50 bg-white border-t border-gray-200/75 shadow-[0_-2px_12px_rgba(15,23,42,0.04)] pb-safe"
      >
        <div className="max-w-xl mx-auto grid grid-cols-3 items-center h-[58px] px-2">
          <button
            type="button"
            onClick={() => {
              setActionMenuOpen(false);
              setActiveTab('list');
            }}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'list' ? 'text-[#0B162C]' : 'text-[#9CA3AF] hover:text-[#4B5563]'
            }`}
          >
            <List className="w-[22px] h-[22px]" strokeWidth={2.2} />
            <span className="text-[11px] font-medium">列表</span>
          </button>

          {/* Center Protruding Dark Navy Circle Button */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => setActionMenuOpen((open) => !open)}
              aria-label={actionMenuOpen ? '关闭添加菜单' : '添加物品'}
              aria-expanded={actionMenuOpen}
              className="w-[62px] h-[62px] -mt-6 rounded-full bg-[#0B162C] hover:bg-[#132344] active:scale-95 text-white ring-[5px] ring-white shadow-[0_6px_18px_rgba(11,22,44,0.28)] flex items-center justify-center transition-all duration-150"
            >
              {actionMenuOpen ? (
                <X className="w-7 h-7" strokeWidth={2.2} />
              ) : (
                <Camera className="w-7 h-7" strokeWidth={2} />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setActionMenuOpen(false);
              setActiveTab('mine');
            }}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'mine' ? 'text-[#0B162C]' : 'text-[#9CA3AF] hover:text-[#4B5563]'
            }`}
          >
            <User className="w-[22px] h-[22px]" strokeWidth={2} />
            <span className="text-[11px] font-medium">我的</span>
          </button>
        </div>
      </nav>

      {/* Subtle Toast Notification */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#0B162C]/90 text-white text-xs font-medium shadow-lg whitespace-nowrap">
          {toast}
        </div>
      )}
    </div>
  );
}
