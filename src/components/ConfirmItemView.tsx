import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Loader2,
  Minus,
  Plus,
  Search,
} from 'lucide-react';
import {
  ITEM_CATEGORIES,
  STORAGE_LOCATIONS,
  type ItemCategory,
  type ScanDraft,
  type StorageLocation,
} from '../types';
import { lookupProductByGtin } from '../utils/api';
import {
  addShelfLifeToDate,
  formatShelfLife,
  getExpiryStatus,
  inferShelfLifeFromDates,
  mapRawCategory,
  parseShelfLife,
  subtractShelfLifeFromDate,
  type ShelfLifeUnit,
} from '../utils/dateCalc';
import { lookupLocalBarcodeMemory } from '../utils/storage';

interface ConfirmItemViewProps {
  initialDraft: ScanDraft;
  isEditing: boolean;
  onBack: () => void;
  onRescan: () => void;
  onConfirmSave: (draft: ScanDraft) => void;
}

const SHELF_LIFE_PRESETS = ['7天', '15天', '30天', '6个月', '9个月', '12个月', '18个月', '24个月'];

export const ConfirmItemView: React.FC<ConfirmItemViewProps> = ({
  initialDraft,
  isEditing,
  onBack,
  onRescan,
  onConfirmSave,
}) => {
  const initialParsedShelf = parseShelfLife(initialDraft.shelfLife);

  const [barcode, setBarcode] = useState(initialDraft.barcode || '');
  const [name, setName] = useState(initialDraft.name || '');
  const [brand, setBrand] = useState(initialDraft.brand || '');
  const [spec, setSpec] = useState(initialDraft.spec || '');
  const [shelfValue, setShelfValue] = useState<string>(
    initialParsedShelf ? String(initialParsedShelf.value) : ''
  );
  const [shelfUnit, setShelfUnit] = useState<ShelfLifeUnit>(
    initialParsedShelf?.unit || 'month'
  );
  const [productionDate, setProductionDate] = useState(initialDraft.productionDate || '');
  const [expiryDate, setExpiryDate] = useState(initialDraft.expiryDate || '');
  const [category, setCategory] = useState<ItemCategory>(initialDraft.category || '食品饮料');
  const [location, setLocation] = useState<StorageLocation>(initialDraft.location || '常温橱柜');
  const [quantity, setQuantity] = useState<number>(initialDraft.quantity || 1);
  const [opened, setOpened] = useState<boolean>(Boolean(initialDraft.opened));
  const [notes, setNotes] = useState(initialDraft.notes || '');
  const [nameSource, setNameSource] = useState<ScanDraft['nameSource']>(initialDraft.nameSource);

  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupMsg, setLookupMsg] = useState('');
  const [formError, setFormError] = useState('');

  const shelfLifeLabel = useMemo(() => {
    const num = Number(shelfValue);
    if (!Number.isFinite(num) || num <= 0) return '';
    return formatShelfLife(Math.round(num), shelfUnit);
  }, [shelfValue, shelfUnit]);

  const expiryStatus = useMemo(() => getExpiryStatus(expiryDate), [expiryDate]);

  const handleProductionDateChange = (nextProd: string) => {
    setProductionDate(nextProd);
    if (nextProd && shelfLifeLabel) {
      const calcExp = addShelfLifeToDate(nextProd, shelfLifeLabel);
      if (calcExp) setExpiryDate(calcExp);
    } else if (nextProd && expiryDate && !shelfLifeLabel) {
      const inferred = inferShelfLifeFromDates(nextProd, expiryDate);
      const parsed = parseShelfLife(inferred);
      if (parsed) {
        setShelfValue(String(parsed.value));
        setShelfUnit(parsed.unit);
      }
    }
  };

  const handleShelfLifeChange = (nextVal: string, nextUnit: ShelfLifeUnit) => {
    setShelfValue(nextVal);
    setShelfUnit(nextUnit);
    const num = Number(nextVal);
    const nextLabel = Number.isFinite(num) && num > 0 ? formatShelfLife(Math.round(num), nextUnit) : '';
    if (!nextLabel) return;

    if (productionDate) {
      const calcExp = addShelfLifeToDate(productionDate, nextLabel);
      if (calcExp) setExpiryDate(calcExp);
    } else if (expiryDate) {
      const calcProd = subtractShelfLifeFromDate(expiryDate, nextLabel);
      if (calcProd) setProductionDate(calcProd);
    }
  };

  const handleExpiryDateChange = (nextExp: string) => {
    setExpiryDate(nextExp);
    if (nextExp && shelfLifeLabel && !productionDate) {
      const calcProd = subtractShelfLifeFromDate(nextExp, shelfLifeLabel);
      if (calcProd) setProductionDate(calcProd);
    } else if (nextExp && productionDate) {
      const inferred = inferShelfLifeFromDates(productionDate, nextExp);
      const parsed = parseShelfLife(inferred);
      if (parsed) {
        setShelfValue(String(parsed.value));
        setShelfUnit(parsed.unit);
      }
    }
  };

  const handleApplyPreset = (preset: string) => {
    const parsed = parseShelfLife(preset);
    if (!parsed) return;
    handleShelfLifeChange(String(parsed.value), parsed.unit);
  };

  const handleManualGtinLookup = async () => {
    const clean = barcode.trim();
    if (!clean) {
      setLookupMsg('请先输入条形码');
      return;
    }
    if (!/^\d{8,14}$/.test(clean)) {
      setLookupMsg('非纯数字或长度不足 8 位，不查商品库');
      return;
    }

    // Tier 1 local barcode memory first
    const mem = lookupLocalBarcodeMemory(clean);
    if (mem) {
      setName(mem.name);
      if (mem.brand) setBrand(mem.brand);
      if (mem.spec) setSpec(mem.spec);
      if (mem.category) setCategory(mem.category);
      if (mem.shelfLife && !shelfValue) {
        const parsed = parseShelfLife(mem.shelfLife);
        if (parsed) handleShelfLifeChange(String(parsed.value), parsed.unit);
      }
      setNameSource('memory');
      setLookupMsg('命中本地条码记忆，已自动填充');
      return;
    }

    setLookupBusy(true);
    setLookupMsg('正在查询 ANCC 商品库...');
    const res = await lookupProductByGtin(clean);
    setLookupBusy(false);

    if (res.found && res.displayName) {
      setName(res.displayName);
      setBrand(res.product?.brand || '');
      setSpec(res.product?.spec || '');
      if (res.product?.category) {
        setCategory(mapRawCategory(res.product.category));
      }
      setNameSource('ancc');
      setLookupMsg(`已从商品库获取（${res.elapsedMs ?? 0}ms）`);
    } else {
      setLookupMsg(res.message || '商品库没收录该条码，手动填写后下次扫码将自动记住');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('请填写物品名称');
      return;
    }
    setFormError('');
    onConfirmSave({
      id: initialDraft.id,
      barcode: barcode.trim(),
      barcodeFormat: initialDraft.barcodeFormat,
      name: name.trim(),
      brand: brand.trim(),
      spec: spec.trim(),
      shelfLife: shelfLifeLabel,
      productionDate,
      expiryDate,
      category,
      location,
      quantity,
      opened,
      notes: notes.trim(),
      imageDataUrl: initialDraft.imageDataUrl,
      nameSource: nameSource || 'manual',
    });
  };

  const sourceHint =
    nameSource === 'memory'
      ? '来源：本地条码记忆'
      : nameSource === 'ancc'
        ? '来源：ANCC 商品库'
        : nameSource === 'ai'
          ? '来源：AI 视觉识别'
          : '';

  return (
    <div className="min-h-screen bg-[#F6F7F9] pb-28">
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-gray-200/80">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-sm font-medium text-gray-700 hover:text-gray-900 whitespace-nowrap"
          >
            <ArrowLeft className="w-5 h-5" />
            <span>返回</span>
          </button>

          <h1 className="text-base font-semibold text-gray-900 truncate">
            {isEditing ? '编辑物品信息' : '确认物品信息'}
          </h1>

          <button
            type="button"
            onClick={onRescan}
            className="min-h-[44px] px-2.5 -mr-1 inline-flex items-center gap-1.5 text-sm font-medium text-[#1677FF] hover:text-[#0958D9] whitespace-nowrap"
          >
            <Camera className="w-4 h-4" />
            <span>重扫</span>
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-5">
        <form id="confirm-item-form" onSubmit={handleSubmit} className="space-y-4">
          {/* Captured thumbnail + Basic Info Card */}
          <section className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-4">
            {initialDraft.imageDataUrl && (
              <div className="flex items-center gap-4 pb-4 border-b border-gray-100">
                <img
                  src={initialDraft.imageDataUrl}
                  alt="扫描画面缩略图"
                  className="w-16 h-16 rounded-xl object-cover border border-gray-200 shrink-0 bg-gray-50"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">已保留本次扫描缩略图</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    保存后条形码与商品名称将自动写入本地条码记忆，下次扫码秒出
                  </p>
                </div>
              </div>
            )}

            {/* Barcode field */}
            <div>
              <label htmlFor="item-barcode" className="block text-sm font-medium text-gray-700 mb-1.5">
                条形码
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="item-barcode"
                  type="text"
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  placeholder="可选，如 6956553401228"
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm font-mono-tabular text-gray-900"
                />
                <button
                  type="button"
                  disabled={lookupBusy}
                  onClick={() => void handleManualGtinLookup()}
                  className="min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-800 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {lookupBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>查商品库</span>
                </button>
              </div>
              {lookupMsg && <p className="mt-1.5 text-xs text-gray-500">{lookupMsg}</p>}
            </div>

            {/* Product Name */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="item-name" className="text-sm font-medium text-gray-700">
                  名称（含品牌与规格）<span className="text-red-500 ml-0.5">*</span>
                </label>
                {sourceHint && <span className="text-xs text-gray-500">{sourceHint}</span>}
              </div>
              <input
                id="item-name"
                type="text"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameSource('manual');
                }}
                placeholder="例：海木林 菠萝西米露罐头（酸奶口味）220g"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm text-gray-900"
              />
            </div>

            {/* Brand & Spec optional split */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="item-brand" className="block text-xs font-medium text-gray-500 mb-1">
                  品牌（可选）
                </label>
                <input
                  id="item-brand"
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="例：海木林"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm text-gray-900"
                />
              </div>
              <div>
                <label htmlFor="item-spec" className="block text-xs font-medium text-gray-500 mb-1">
                  规格 / 净含量（可选）
                </label>
                <input
                  id="item-spec"
                  type="text"
                  value={spec}
                  onChange={(e) => setSpec(e.target.value)}
                  placeholder="例：220g"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm text-gray-900"
                />
              </div>
            </div>
          </section>

          {/* Linked Dates & Shelf-Life Card */}
          <section className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-gray-900">保质期与日期推算</h2>
              <span
                className={`text-xs font-medium tabular-nums ${
                  expiryStatus.tier === 'expired'
                    ? 'text-red-600'
                    : expiryStatus.tier === 'urgent'
                      ? 'text-amber-600'
                      : expiryStatus.tier === 'soon'
                        ? 'text-blue-600'
                        : 'text-gray-500'
                }`}
              >
                {expiryStatus.detailLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="item-prod" className="block text-sm font-medium text-gray-700 mb-1.5">
                  生产日期
                </label>
                <input
                  id="item-prod"
                  type="date"
                  value={productionDate}
                  onChange={(e) => handleProductionDateChange(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm font-mono-tabular text-gray-900"
                />
              </div>

              <div>
                <label htmlFor="item-exp" className="block text-sm font-medium text-gray-700 mb-1.5">
                  到期日期
                </label>
                <input
                  id="item-exp"
                  type="date"
                  value={expiryDate}
                  onChange={(e) => handleExpiryDateChange(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm font-mono-tabular text-gray-900"
                />
              </div>
            </div>

            {/* Shelf-life input + unit segmented switcher */}
            <div>
              <label htmlFor="item-shelf" className="block text-sm font-medium text-gray-700 mb-1.5">
                保质期
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="item-shelf"
                  type="number"
                  min={1}
                  max={3650}
                  value={shelfValue}
                  onChange={(e) => handleShelfLifeChange(e.target.value, shelfUnit)}
                  placeholder="输入时长"
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm font-mono-tabular text-gray-900"
                />
                <div className="flex items-center p-1 rounded-xl bg-gray-100 shrink-0">
                  {([
                    { id: 'day', label: '天' },
                    { id: 'month', label: '个月' },
                    { id: 'year', label: '年' },
                  ] as const).map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => handleShelfLifeChange(shelfValue, u.id)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        shelfUnit === u.id
                          ? 'bg-white text-gray-900 shadow-xs'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      {u.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quick Shelf-Life Preset Buttons */}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {SHELF_LIFE_PRESETS.map((preset) => {
                  const active = shelfLifeLabel === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleApplyPreset(preset)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#1677FF] text-white'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Classification, Storage, Quantity & Notes */}
          <section className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-4">
            <div>
              <span className="block text-sm font-medium text-gray-700 mb-2">物品分类</span>
              <div className="flex flex-wrap gap-2">
                {ITEM_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      category === cat
                        ? 'bg-gray-900 text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-sm font-medium text-gray-700 mb-2">存放位置</span>
              <div className="flex flex-wrap gap-2">
                {STORAGE_LOCATIONS.map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => setLocation(loc)}
                    className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      location === loc
                        ? 'bg-[#1677FF] text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-sm font-medium text-gray-700">开封状态</span>
              <div className="flex items-center p-1 rounded-xl bg-gray-100">
                <button
                  type="button"
                  onClick={() => setOpened(false)}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    !opened ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  未开封
                </button>
                <button
                  type="button"
                  onClick={() => setOpened(true)}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    opened ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  已开封
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-sm font-medium text-gray-700">数量</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="减少数量"
                  className="w-10 h-10 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center text-gray-700"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-8 text-center text-base font-semibold font-mono-tabular text-gray-900">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(999, q + 1))}
                  aria-label="增加数量"
                  className="w-10 h-10 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center text-gray-700"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="item-notes" className="block text-sm font-medium text-gray-700 mb-1.5">
                备注（可选）
              </label>
              <textarea
                id="item-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="例：开封后请冷藏并在3天内食用"
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm text-gray-900 resize-none"
              />
            </div>

            {formError && (
              <p className="text-sm text-red-600 font-medium">{formError}</p>
            )}
          </section>
        </form>
      </main>

      {/* Sticky Bottom Confirm Bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-gray-200/80 px-4 pt-3 pb-safe">
        <div className="max-w-3xl mx-auto flex items-center gap-3">
          <button
            type="submit"
            form="confirm-item-form"
            className="flex-1 min-h-[48px] rounded-xl bg-[#1677FF] hover:bg-[#0958D9] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-all whitespace-nowrap"
          >
            <Check className="w-4 h-4" />
            <span>{isEditing ? '保存修改' : '确认入库'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
