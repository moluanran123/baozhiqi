import type { ItemCategory } from '../types';

export type ShelfLifeUnit = 'day' | 'month' | 'year';

export interface ParsedShelfLife {
  value: number;
  unit: ShelfLifeUnit;
  label: string;
}

export interface ExpiryStatusInfo {
  tier: 'expired' | 'urgent' | 'soon' | 'fresh' | 'unknown';
  daysLeft: number | null;
  shortLabel: string;
  detailLabel: string;
}

export function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayISO(): string {
  return formatDateISO(new Date());
}

export function parseISODate(dateStr: string): Date | null {
  if (!dateStr) return null;
  const cleaned = dateStr.trim().replace(/[./年]/g, '-').replace(/月/g, '-').replace(/日/g, '');
  const match = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1990 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null;
  }
  return dt;
}

/**
 * Normalizes noisy OCR date strings (e.g. 20260412, 2026/4/12, 26.04.12)
 * and guards against common dot-matrix misreads like 2046 -> 2026.
 */
export function normalizeDetectedDate(raw: string, kind: 'production' | 'expiry'): string {
  if (!raw) return '';
  const s = raw.trim();

  let year = 0;
  let month = 0;
  let day = 0;

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const sepMatch = s.match(/(\d{4})[-/.年\s]+(\d{1,2})[-/.月\s]+(\d{1,2})/);
  if (sepMatch) {
    year = Number(sepMatch[1]);
    month = Number(sepMatch[2]);
    day = Number(sepMatch[3]);
  } else {
    // 8 digits YYYYMMDD
    const compact8 = s.match(/\b(20\d{2})(\d{2})(\d{2})\b/);
    if (compact8) {
      year = Number(compact8[1]);
      month = Number(compact8[2]);
      day = Number(compact8[3]);
    } else {
      // 6 digits YYMMDD or YY-MM-DD
      const short6 = s.match(/\b(\d{2})[-/.]?(\d{2})[-/.]?(\d{2})\b/);
      if (short6) {
        year = 2000 + Number(short6[1]);
        month = Number(short6[2]);
        day = Number(short6[3]);
      }
    }
  }

  if (!year || month < 1 || month > 12 || day < 1 || day > 31) {
    return '';
  }

  // Dot-matrix sanity guard (e.g. 2046 misread for 2026)
  const nowYear = new Date().getFullYear();
  if (kind === 'production' && year > nowYear + 1 && year >= 2040 && year <= 2049) {
    const corrected = year - 20;
    if (corrected >= nowYear - 4 && corrected <= nowYear + 1) {
      year = corrected;
    }
  }
  if (year < 2000 || year > nowYear + 15) {
    return '';
  }

  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return '';
  }
  return formatDateISO(dt);
}

export function parseShelfLife(input: string): ParsedShelfLife | null {
  if (!input) return null;
  const s = input.trim();

  // Match Chinese or shorthand units
  const match = s.match(/(\d+(?:\.\d+)?)\s*(个月|月|天|日|年|周|星期|months?|mos?|days?|years?|yrs?|m|d|y)\b/i)
    || s.match(/(\d+)\s*(个月|月|天|日|年|周)/);
  if (!match) return null;

  const rawNum = Number(match[1]);
  if (!Number.isFinite(rawNum) || rawNum <= 0) return null;
  const unitToken = match[2].toLowerCase();

  if (unitToken === '年' || unitToken.startsWith('y')) {
    const val = Math.round(rawNum);
    return { value: val, unit: 'year', label: `${val}年` };
  }
  if (unitToken === '个月' || unitToken === '月' || unitToken.startsWith('m')) {
    const val = Math.round(rawNum);
    return { value: val, unit: 'month', label: `${val}个月` };
  }
  if (unitToken === '周' || unitToken === '星期') {
    const days = Math.round(rawNum * 7);
    return { value: days, unit: 'day', label: `${days}天` };
  }
  const val = Math.round(rawNum);
  return { value: val, unit: 'day', label: `${val}天` };
}

export function formatShelfLife(value: number, unit: ShelfLifeUnit): string {
  if (!value || value <= 0) return '';
  if (unit === 'year') return `${value}年`;
  if (unit === 'month') return `${value}个月`;
  return `${value}天`;
}

export function addShelfLifeToDate(productionDateISO: string, shelfLifeStr: string): string {
  const start = parseISODate(productionDateISO);
  const parsed = parseShelfLife(shelfLifeStr);
  if (!start || !parsed) return '';

  const result = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  if (parsed.unit === 'year') {
    result.setFullYear(result.getFullYear() + parsed.value);
  } else if (parsed.unit === 'month') {
    result.setMonth(result.getMonth() + parsed.value);
  } else {
    result.setDate(result.getDate() + parsed.value);
  }
  return formatDateISO(result);
}

export function subtractShelfLifeFromDate(expiryDateISO: string, shelfLifeStr: string): string {
  const end = parseISODate(expiryDateISO);
  const parsed = parseShelfLife(shelfLifeStr);
  if (!end || !parsed) return '';

  const result = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  if (parsed.unit === 'year') {
    result.setFullYear(result.getFullYear() - parsed.value);
  } else if (parsed.unit === 'month') {
    result.setMonth(result.getMonth() - parsed.value);
  } else {
    result.setDate(result.getDate() - parsed.value);
  }
  return formatDateISO(result);
}

export function inferShelfLifeFromDates(productionDateISO: string, expiryDateISO: string): string {
  const start = parseISODate(productionDateISO);
  const end = parseISODate(expiryDateISO);
  if (!start || !end) return '';

  const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return '';

  if (diffDays % 365 <= 3 || diffDays % 365 >= 362) {
    const years = Math.round(diffDays / 365);
    if (years >= 1) return `${years}年`;
  }
  if (diffDays >= 28 && (diffDays % 30 <= 2 || diffDays % 30 >= 28)) {
    const months = Math.round(diffDays / 30);
    if (months >= 1 && months <= 48) return `${months}个月`;
  }
  return `${diffDays}天`;
}

/**
 * Given any 2 of { productionDate, shelfLife, expiryDate }, computes the missing 3rd field.
 */
export function reconcileDateFields(fields: {
  productionDate: string;
  shelfLife: string;
  expiryDate: string;
}): {
  productionDate: string;
  shelfLife: string;
  expiryDate: string;
} {
  let { productionDate, shelfLife, expiryDate } = fields;

  if (productionDate && shelfLife && !expiryDate) {
    expiryDate = addShelfLifeToDate(productionDate, shelfLife);
  } else if (expiryDate && shelfLife && !productionDate) {
    productionDate = subtractShelfLifeFromDate(expiryDate, shelfLife);
  } else if (productionDate && expiryDate && !shelfLife) {
    shelfLife = inferShelfLifeFromDates(productionDate, expiryDate);
  }

  return { productionDate, shelfLife, expiryDate };
}

export function getExpiryStatus(expiryDateISO: string): ExpiryStatusInfo {
  const target = parseISODate(expiryDateISO);
  if (!target) {
    return {
      tier: 'unknown',
      daysLeft: null,
      shortLabel: '未设到期日',
      detailLabel: '待补充到期日期',
    };
  }

  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return {
      tier: 'expired',
      daysLeft: diffDays,
      shortLabel: `已过期 ${abs} 天`,
      detailLabel: `过期 ${abs} 天`,
    };
  }
  if (diffDays === 0) {
    return {
      tier: 'urgent',
      daysLeft: 0,
      shortLabel: '今天到期',
      detailLabel: '今天到期，请尽快使用',
    };
  }
  if (diffDays <= 7) {
    return {
      tier: 'urgent',
      daysLeft: diffDays,
      shortLabel: `剩 ${diffDays} 天`,
      detailLabel: `临期 · 剩余 ${diffDays} 天`,
    };
  }
  if (diffDays <= 30) {
    return {
      tier: 'soon',
      daysLeft: diffDays,
      shortLabel: `剩 ${diffDays} 天`,
      detailLabel: `30 天内到期 · 剩 ${diffDays} 天`,
    };
  }
  return {
    tier: 'fresh',
    daysLeft: diffDays,
    shortLabel: `剩 ${diffDays} 天`,
    detailLabel: `正常 · 剩余 ${diffDays} 天`,
  };
}

export function mapRawCategory(raw: string): ItemCategory {
  if (!raw) return '食品饮料';
  const text = raw.toLowerCase();
  if (/乳|奶|酸奶|面包|烘焙|蛋糕|饼干/.test(text)) return '乳品烘焙';
  if (/调味|酱|油|醋|米|面|粮|盐|糖/.test(text)) return '调味粮油';
  if (/生鲜|蔬|果|肉|蛋|海鲜|冻/.test(text)) return '生鲜蔬果';
  if (/日化|洗|护|牙膏|护肤|化妆|清洁|纸/.test(text)) return '日化个护';
  if (/药|保健|维生|胶囊|片|医/.test(text)) return '医药保健';
  if (/食品|饮料|罐头|零食|茶|咖啡|水|酒|果汁/.test(text)) return '食品饮料';
  return '其他';
}

/**
 * Multi-frame voting buffer to reduce flicker from noisy OCR frames.
 */
export class MultiFrameVoter {
  private counts = new Map<string, number>();

  reset() {
    this.counts.clear();
  }

  vote(value: string): string {
    const clean = value.trim();
    if (!clean) return this.getBest();
    this.counts.set(clean, (this.counts.get(clean) ?? 0) + 1);
    return this.getBest();
  }

  getBest(): string {
    let bestVal = '';
    let bestCount = 0;
    for (const [val, count] of this.counts.entries()) {
      if (count > bestCount || (count === bestCount && val.length > bestVal.length)) {
        bestVal = val;
        bestCount = count;
      }
    }
    return bestVal;
  }
}
