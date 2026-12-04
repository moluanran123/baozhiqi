import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Edit3,
  PackageCheck,
  PackageOpen,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ITEM_CATEGORIES,
  STORAGE_LOCATIONS,
  type InventoryItem,
  type ItemCategory,
  type StorageLocation,
} from '../types';
import { getExpiryStatus } from '../utils/dateCalc';

type TierFilter = 'all' | 'expired' | 'urgent' | 'safe';
type OpenedFilter = 'all' | 'opened' | 'unopened';

interface InventoryViewProps {
  items: InventoryItem[];
  onOpenAddMenu: () => void;
  onEditItem: (item: InventoryItem) => void;
  onToggleOpened: (id: string) => void;
  onDeleteItem: (id: string) => void;
}

const EmptyBoxIllustration: React.FC = () => (
  <svg
    viewBox="0 0 180 150"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="w-40 h-36 mx-auto text-[#7B818C]"
    aria-hidden="true"
  >
    {/* Floating accents matching reference open box */}
    <path d="M58 26v10M53 31h10" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
    <path d="M132 34v8M128 38h8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M27 45l6 6M33 45l-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M136 56l7 7M143 56l-7 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    <circle cx="42" cy="63" r="4" stroke="currentColor" strokeWidth="2.6" />
    <path d="M68 48v8" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    <circle cx="75" cy="56" r="1.8" fill="currentColor" />

    {/* Open cardboard box body */}
    <path
      d="M40 76L90 60L140 76V124L90 140L40 124V76Z"
      stroke="currentColor"
      strokeWidth="4.2"
      strokeLinejoin="round"
    />
    <path
      d="M90 92V140"
      stroke="currentColor"
      strokeWidth="4.2"
      strokeLinecap="round"
    />
    {/* Left & right open top flaps */}
    <path
      d="M40 76L24 98L74 114L90 92L40 76Z"
      fill="#F2F4F8"
      stroke="currentColor"
      strokeWidth="4.2"
      strokeLinejoin="round"
    />
    <path
      d="M140 76L156 98L106 114L90 92L140 76Z"
      fill="#F2F4F8"
      stroke="currentColor"
      strokeWidth="4.2"
      strokeLinejoin="round"
    />
    {/* Inner back crease */}
    <path
      d="M90 60V88"
      stroke="currentColor"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeOpacity="0.65"
    />
  </svg>
);

export const InventoryView: React.FC<InventoryViewProps> = ({
  items,
  onOpenAddMenu,
  onEditItem,
  onToggleOpened,
  onDeleteItem,
}) => {
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [openedFilter, setOpenedFilter] = useState<OpenedFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ItemCategory>('all');
  const [locationFilter, setLocationFilter] = useState<'all' | StorageLocation>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openDropdown, setOpenDropdown] = useState<'tag' | 'location' | null>(null);

  const dropdownAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openDropdown) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownAreaRef.current && !dropdownAreaRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [openDropdown]);

  const activeItems = useMemo(() => items.filter((it) => !it.consumed), [items]);

  const stats = useMemo(() => {
    let expired = 0;
    let urgent = 0;
    let safe = 0;
    let opened = 0;
    let unopened = 0;

    for (const item of activeItems) {
      if (item.opened) opened += 1;
      else unopened += 1;

      const st = getExpiryStatus(item.expiryDate);
      if (st.tier === 'expired') expired += 1;
      else if (st.tier === 'urgent' || st.tier === 'soon') urgent += 1;
      else safe += 1;
    }

    return { expired, urgent, safe, opened, unopened };
  }, [activeItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return activeItems
      .filter((item) => {
        if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
        if (locationFilter !== 'all' && item.location !== locationFilter) return false;

        if (openedFilter === 'opened' && !item.opened) return false;
        if (openedFilter === 'unopened' && item.opened) return false;

        if (tierFilter !== 'all') {
          const st = getExpiryStatus(item.expiryDate);
          if (tierFilter === 'expired' && st.tier !== 'expired') return false;
          if (tierFilter === 'urgent' && st.tier !== 'urgent' && st.tier !== 'soon') return false;
          if (tierFilter === 'safe' && st.tier !== 'fresh' && st.tier !== 'unknown') return false;
        }

        if (q) {
          const hay = `${item.name} ${item.barcode} ${item.location} ${item.category} ${item.notes}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const dA = getExpiryStatus(a.expiryDate).daysLeft;
        const dB = getExpiryStatus(b.expiryDate).daysLeft;
        if (dA === null && dB === null) return 0;
        if (dA === null) return 1;
        if (dB === null) return -1;
        return dA - dB;
      });
  }, [activeItems, categoryFilter, locationFilter, openedFilter, tierFilter, searchQuery]);

  const hasActiveFilter =
    tierFilter !== 'all' ||
    openedFilter !== 'all' ||
    categoryFilter !== 'all' ||
    locationFilter !== 'all' ||
    Boolean(searchQuery.trim());

  const resetFilters = () => {
    setTierFilter('all');
    setOpenedFilter('all');
    setCategoryFilter('all');
    setLocationFilter('all');
    setSearchQuery('');
  };

  return (
    <div className="flex flex-col min-h-[calc(100dvh-132px)]">
      {/* Row 1: 标签 ⌄ | 搜索物品... | 地点 ⌄ */}
      <div ref={dropdownAreaRef} className="relative flex items-center gap-2.5">
        {/* Left Tag Dropdown */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setOpenDropdown((v) => (v === 'tag' ? null : 'tag'))}
            className={`min-h-[42px] px-3.5 rounded-xl bg-white shadow-[0_1px_4px_rgba(15,23,42,0.04)] inline-flex items-center gap-1 text-[14px] transition-colors whitespace-nowrap ${
              categoryFilter !== 'all' ? 'text-[#0B162C] font-medium' : 'text-[#6B7280]'
            }`}
          >
            <span>{categoryFilter === 'all' ? '标签' : categoryFilter}</span>
            <ChevronDown className="w-3.5 h-3.5 opacity-70" />
          </button>

          {openDropdown === 'tag' && (
            <div className="absolute left-0 top-12 z-30 w-36 rounded-2xl bg-white shadow-xl border border-gray-100 py-1.5">
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setOpenDropdown(null);
                }}
                className={`w-full text-left px-3.5 py-2.5 text-sm transition-colors ${
                  categoryFilter === 'all'
                    ? 'text-[#0B162C] font-semibold bg-gray-50'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                全部标签
              </button>
              {ITEM_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategoryFilter(cat);
                    setOpenDropdown(null);
                  }}
                  className={`w-full text-left px-3.5 py-2.5 text-sm transition-colors ${
                    categoryFilter === cat
                      ? 'text-[#0B162C] font-semibold bg-gray-50'
                      : 'text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Center Search Input */}
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索物品..."
            className="w-full min-h-[42px] pl-10 pr-8 rounded-xl bg-white shadow-[0_1px_4px_rgba(15,23,42,0.04)] text-[14px] text-[#111827] placeholder:text-[#A3AAB5] focus:outline-none focus:ring-2 focus:ring-[#0B162C]/10"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="清空搜索"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-gray-400 hover:text-gray-600 flex items-center justify-center"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right Location Dropdown */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setOpenDropdown((v) => (v === 'location' ? null : 'location'))}
            className={`min-h-[42px] px-3.5 rounded-xl bg-white shadow-[0_1px_4px_rgba(15,23,42,0.04)] inline-flex items-center gap-1 text-[14px] transition-colors whitespace-nowrap ${
              locationFilter !== 'all' ? 'text-[#0B162C] font-medium' : 'text-[#6B7280]'
            }`}
          >
            <span>{locationFilter === 'all' ? '地点' : locationFilter}</span>
            <ChevronDown className="w-3.5 h-3.5 opacity-70" />
          </button>

          {openDropdown === 'location' && (
            <div className="absolute right-0 top-12 z-30 w-36 rounded-2xl bg-white shadow-xl border border-gray-100 py-1.5">
              <button
                type="button"
                onClick={() => {
                  setLocationFilter('all');
                  setOpenDropdown(null);
                }}
                className={`w-full text-left px-3.5 py-2.5 text-sm transition-colors ${
                  locationFilter === 'all'
                    ? 'text-[#0B162C] font-semibold bg-gray-50'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                全部地点
              </button>
              {STORAGE_LOCATIONS.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => {
                    setLocationFilter(loc);
                    setOpenDropdown(null);
                  }}
                  className={`w-full text-left px-3.5 py-2.5 text-sm transition-colors ${
                    locationFilter === loc
                      ? 'text-[#0B162C] font-semibold bg-gray-50'
                      : 'text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: 2-Tier Summary Card (过期/临期/安全 + 已开封/未开封) */}
      <section className="mt-3.5 bg-white rounded-2xl shadow-[0_2px_10px_rgba(15,23,42,0.04)] px-2 pt-4 pb-3">
        <div className="grid grid-cols-3 divide-x divide-gray-200/75">
          <button
            type="button"
            onClick={() => setTierFilter((f) => (f === 'expired' ? 'all' : 'expired'))}
            className={`py-0.5 flex flex-col items-center justify-center rounded-xl transition-colors ${
              tierFilter === 'expired' ? 'bg-red-50/70' : 'hover:bg-gray-50/80'
            }`}
          >
            <span className="text-[26px] font-bold font-mono-tabular leading-tight text-[#EF3B3B]">
              {stats.expired}
            </span>
            <span className="mt-1 text-[13px] text-[#6B7280]">过期</span>
          </button>

          <button
            type="button"
            onClick={() => setTierFilter((f) => (f === 'urgent' ? 'all' : 'urgent'))}
            className={`py-0.5 flex flex-col items-center justify-center rounded-xl transition-colors ${
              tierFilter === 'urgent' ? 'bg-amber-50/70' : 'hover:bg-gray-50/80'
            }`}
          >
            <span className="text-[26px] font-bold font-mono-tabular leading-tight text-[#F59E0B]">
              {stats.urgent}
            </span>
            <span className="mt-1 text-[13px] text-[#6B7280]">临期</span>
          </button>

          <button
            type="button"
            onClick={() => setTierFilter((f) => (f === 'safe' ? 'all' : 'safe'))}
            className={`py-0.5 flex flex-col items-center justify-center rounded-xl transition-colors ${
              tierFilter === 'safe' ? 'bg-emerald-50/70' : 'hover:bg-gray-50/80'
            }`}
          >
            <span className="text-[26px] font-bold font-mono-tabular leading-tight text-[#22C55E]">
              {stats.safe}
            </span>
            <span className="mt-1 text-[13px] text-[#6B7280]">安全</span>
          </button>
        </div>

        <div className="mx-3 my-3 border-t border-gray-100" />

        <div className="grid grid-cols-2 divide-x divide-gray-200/75">
          <button
            type="button"
            onClick={() => setOpenedFilter((f) => (f === 'opened' ? 'all' : 'opened'))}
            className={`min-h-[34px] text-[14px] tabular-nums transition-colors ${
              openedFilter === 'opened'
                ? 'text-[#0B162C] font-semibold'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            已开封 ({stats.opened})
          </button>

          <button
            type="button"
            onClick={() => setOpenedFilter((f) => (f === 'unopened' ? 'all' : 'unopened'))}
            className={`min-h-[34px] text-[14px] tabular-nums transition-colors ${
              openedFilter === 'unopened'
                ? 'text-[#0B162C] font-semibold'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            未开封 ({stats.unopened})
          </button>
        </div>
      </section>

      {/* Active filter indicator bar when filtered */}
      {hasActiveFilter && (
        <div className="mt-3 flex items-center justify-between text-xs text-gray-500 px-1">
          <span>
            已筛选出 <strong className="font-mono-tabular text-gray-900">{filteredItems.length}</strong> 件物品
          </span>
          <button
            type="button"
            onClick={resetFilters}
            className="text-[#1677FF] hover:underline font-medium"
          >
            清除筛选
          </button>
        </div>
      )}

      {/* Main List or Reference Empty State */}
      {filteredItems.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-between pt-14 pb-6 text-center">
          <div className="my-auto">
            <EmptyBoxIllustration />
            <p className="mt-4 text-[16px] text-[#8E95A2] tracking-wide">
              {hasActiveFilter ? '当前筛选下没有匹配的物品' : '当前列表空空如也 ~'}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 min-h-[40px] px-4 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
              >
                查看全部物品
              </button>
            )}
          </div>

          {!hasActiveFilter && (
            <button
              type="button"
              onClick={onOpenAddMenu}
              className="mt-12 group flex flex-col items-center text-[#8E95A2] hover:text-[#0B162C] transition-colors"
            >
              <span className="text-[15px] tracking-wide">点击添加第一个物品</span>
              <svg
                viewBox="0 0 28 36"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="w-6 h-8 mt-2.5 transition-transform group-hover:translate-y-0.5"
                aria-hidden="true"
              >
                <path
                  d="M11 4H17V18H23L14 31L5 18H11V4Z"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
        </div>
      ) : (
        <section className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pb-4">
          {filteredItems.map((item) => {
            const st = getExpiryStatus(item.expiryDate);
            const countdownClass =
              st.tier === 'expired'
                ? 'text-[#EF3B3B]'
                : st.tier === 'urgent' || st.tier === 'soon'
                  ? 'text-[#F59E0B]'
                  : 'text-[#22C55E]';

            return (
              <article
                key={item.id}
                className="bg-white rounded-2xl shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-4 flex flex-col justify-between gap-3.5"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      {item.imageDataUrl ? (
                        <img
                          src={item.imageDataUrl}
                          alt={item.name}
                          className="w-12 h-12 rounded-xl object-cover border border-gray-100 shrink-0 bg-gray-50"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-[#F2F4F8] text-[#4B5563] text-sm font-semibold flex items-center justify-center shrink-0">
                          {item.category.slice(0, 2)}
                        </div>
                      )}

                      <div className="min-w-0">
                        <h3 className="text-[15px] font-semibold text-[#111827] leading-snug line-clamp-2">
                          {item.name}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#6B7280]">
                          <span>{item.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.location}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.opened ? '已开封' : '未开封'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">×{item.quantity}</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className={`text-sm font-bold font-mono-tabular whitespace-nowrap ${countdownClass}`}>
                        {st.shortLabel}
                      </p>
                      {item.expiryDate && (
                        <p className="text-[11px] text-[#9CA3AF] font-mono-tabular mt-0.5 whitespace-nowrap">
                          {item.expiryDate}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-gray-100 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#6B7280]">
                    {item.productionDate && (
                      <span className="font-mono-tabular">生产 {item.productionDate}</span>
                    )}
                    {item.productionDate && item.shelfLife && <span aria-hidden="true">·</span>}
                    {item.shelfLife && <span>保质期 {item.shelfLife}</span>}
                    {item.barcode && (
                      <>
                        {(item.productionDate || item.shelfLife) && <span aria-hidden="true">·</span>}
                        <span className="font-mono-tabular text-[#9CA3AF]">{item.barcode}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="pt-2 border-t border-gray-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleOpened(item.id)}
                    className="min-h-[36px] px-2 -ml-2 rounded-lg text-xs font-medium text-[#4B5563] hover:text-[#0B162C] hover:bg-gray-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    {item.opened ? (
                      <>
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span>改为未开封</span>
                      </>
                    ) : (
                      <>
                        <PackageOpen className="w-3.5 h-3.5" />
                        <span>标记已开封</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onEditItem(item)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[#4B5563] hover:text-[#1677FF] hover:bg-blue-50 inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>编辑</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      aria-label={`删除 ${item.name}`}
                      className="min-h-[36px] min-w-[36px] rounded-lg text-[#9CA3AF] hover:text-red-600 hover:bg-red-50 flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
};
