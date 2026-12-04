import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AnccLookupResponse, BarcodeMemoryEntry } from '../types';
import { lookupProductByGtin } from '../utils/api';
import { mapRawCategory } from '../utils/dateCalc';
import { exportAllBackupData, importBackupData } from '../utils/storage';

interface BarcodeMemoryViewProps {
  memoryMap: Record<string, BarcodeMemoryEntry>;
  onUpsertMemory: (entry: Omit<BarcodeMemoryEntry, 'updatedAt' | 'hitCount'>) => void;
  onDeleteMemory: (barcode: string) => void;
  onQuickCreateFromMemory: (entry: BarcodeMemoryEntry) => void;
  onImportComplete: () => void;
  onNotify: (msg: string) => void;
}

export const BarcodeMemoryView: React.FC<BarcodeMemoryViewProps> = ({
  memoryMap,
  onUpsertMemory,
  onDeleteMemory,
  onQuickCreateFromMemory,
  onImportComplete,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [testGtin, setTestGtin] = useState('6956553401228');
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<AnccLookupResponse | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const entries = useMemo(() => {
    const list = Object.values(memoryMap).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (e) =>
        e.barcode.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        (e.companyName && e.companyName.toLowerCase().includes(q))
    );
  }, [memoryMap, searchQuery]);

  const handleTestAncc = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = testGtin.trim();
    if (!clean) return;
    setTestBusy(true);
    setTestResult(null);
    const res = await lookupProductByGtin(clean);
    setTestBusy(false);
    setTestResult(res);

    if (res.found && res.displayName) {
      onUpsertMemory({
        barcode: clean,
        name: res.displayName,
        brand: res.product?.brand,
        spec: res.product?.spec,
        category: mapRawCategory(res.product?.category || ''),
        source: 'ancc',
        companyName: res.company?.name,
      });
      onNotify('商品库查询成功，已写入本地条码记忆');
    }
  };

  const handleExportBackup = () => {
    const json = exportAllBackupData();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `保质期管家备份_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('已导出本地数据与条码记忆备份');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        importBackupData(text);
        onImportComplete();
        onNotify('备份数据已恢复');
      } catch {
        onNotify('导入失败：文件格式不正确');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Top 2-column grid on desktop: ANCC live lookup tester + Data backup */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        <section className="lg:col-span-2 bg-white rounded-2xl border border-gray-200/80 p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-gray-900">ANCC 商品条码实时查询</h2>
            <p className="text-xs text-gray-500 mt-1">
              通过服务端代理直连 ANCC 商品库（3.5 秒超时，不重试，自动拼接品牌 + 名称 + 规格并写入本地记忆）
            </p>

            <form onSubmit={handleTestAncc} className="mt-4 flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                inputMode="numeric"
                value={testGtin}
                onChange={(e) => setTestGtin(e.target.value)}
                placeholder="输入 8-14 位商品条码（例：6956553401228）"
                className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm font-mono-tabular text-gray-900"
              />
              <button
                type="submit"
                disabled={testBusy}
                className="min-h-[44px] px-5 rounded-xl bg-[#1677FF] hover:bg-[#0958D9] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {testBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>{testBusy ? '查询中...' : '立即查码'}</span>
              </button>
            </form>
          </div>

          {testResult && (
            <div className="mt-4 pt-3.5 border-t border-gray-100 text-sm">
              {testResult.found && testResult.displayName ? (
                <div className="space-y-1">
                  <p className="font-semibold text-gray-900">{testResult.displayName}</p>
                  <p className="text-xs text-gray-500 font-mono-tabular">
                    条码 {testResult.gtin}
                    {testResult.company?.name ? ` · ${testResult.company.name}` : ''}
                    {typeof testResult.elapsedMs === 'number' ? ` · 耗时 ${testResult.elapsedMs}ms` : ''}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-amber-700 font-medium">
                  {testResult.message || '未查询到该条码'}
                  {typeof testResult.elapsedMs === 'number' ? `（${testResult.elapsedMs}ms）` : ''}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-gray-200/80 p-5 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-gray-900">本地数据备份</h2>
            <p className="text-xs text-gray-500 mt-1 leading-relaxed">
              物品清单与条码记忆默认保存在本地，随时可导出 JSON 备份，换设备或重装后一键恢复。
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportBackup}
              className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-800 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>导出备份</span>
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-800 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              <span>导入恢复</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
            />
          </div>
        </section>
      </div>

      {/* Saved Local Barcode Memory List */}
      <section className="bg-white rounded-2xl border border-gray-200/80 overflow-hidden">
        <div className="p-4 sm:px-5 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-gray-900">
              本地条码记忆（<span className="font-mono-tabular">{entries.length}</span>）
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              扫过或手动录入过的条码会自动记忆，第二次扫同一条码秒出名称
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索条码或商品名..."
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#1677FF] focus:outline-none text-sm text-gray-900"
            />
          </div>
        </div>

        {entries.length === 0 ? (
          <div className="p-10 text-center text-sm text-gray-500">
            暂无本地条码记忆，扫码或手动录入商品后会自动积累
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {entries.map((entry) => {
              const sourceText =
                entry.source === 'ancc'
                  ? 'ANCC 商品库'
                  : entry.source === 'ai'
                    ? 'AI 视觉'
                    : '手动录入';
              return (
                <li
                  key={entry.barcode}
                  className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">{entry.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500">
                      <span className="font-mono-tabular text-gray-700">{entry.barcode}</span>
                      <span aria-hidden="true">·</span>
                      <span>{sourceText}</span>
                      {entry.shelfLife && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>常用保质期 {entry.shelfLife}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">命中 {entry.hitCount} 次</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onQuickCreateFromMemory(entry)}
                      className="min-h-[38px] px-3 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-medium text-gray-800 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>快速入库</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteMemory(entry.barcode)}
                      aria-label={`删除条码记忆 ${entry.barcode}`}
                      className="min-h-[38px] min-w-[38px] rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
