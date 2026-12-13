import type { CurrencyType, MarketStatus, MarketType, OrderSide, StockQuote } from '../types/domain';

export const CURRENCY_SYMBOL: Record<CurrencyType, string> = {
  CNY: '¥',
  USD: '$',
  HKD: 'HK$',
};

export const MARKET_META: Record<
  MarketType,
  {
    label: string;
    fullLabel: string;
    shortLabel: string;
    currency: CurrencyType;
    accent: string;
    accentSoft: string;
    accentBorder: string;
    badgeBg: string;
    badgeText: string;
    defaultSymbol: string;
    searchPlaceholder: string;
    tRule: string;
    hoursDesc: string;
  }
> = {
  CN: {
    label: 'A股',
    fullLabel: 'A股市场',
    shortLabel: '沪深',
    currency: 'CNY',
    accent: '#f04452',
    accentSoft: 'rgba(240, 68, 82, 0.14)',
    accentBorder: 'rgba(240, 68, 82, 0.45)',
    badgeBg: 'rgba(239, 68, 68, 0.14)',
    badgeText: '#f87171',
    defaultSymbol: '600519.SH',
    searchPlaceholder: '如 600519、贵州茅台、宁德时代',
    tRule: 'T+1 · 100股起买',
    hoursDesc: '09:30-11:30 / 13:00-15:00 (北京时间)',
  },
  US: {
    label: '美股',
    fullLabel: '美股市场',
    shortLabel: '美股',
    currency: 'USD',
    accent: '#3b82f6',
    accentSoft: 'rgba(59, 130, 246, 0.15)',
    accentBorder: 'rgba(59, 130, 246, 0.48)',
    badgeBg: 'rgba(59, 130, 246, 0.15)',
    badgeText: '#60a5fa',
    defaultSymbol: 'NVDA.US',
    searchPlaceholder: '如 NVDA、AAPL、英伟达、特斯拉',
    tRule: 'T+0 · 1股起买',
    hoursDesc: '21:30-04:00 (北京时间)',
  },
  HK: {
    label: '港股',
    fullLabel: '港股市场',
    shortLabel: '港股',
    currency: 'HKD',
    accent: '#a855f7',
    accentSoft: 'rgba(168, 85, 247, 0.15)',
    accentBorder: 'rgba(168, 85, 247, 0.48)',
    badgeBg: 'rgba(168, 85, 247, 0.15)',
    badgeText: '#c084fc',
    defaultSymbol: '03690.HK',
    searchPlaceholder: '如 00700、03690、腾讯、美团',
    tRule: 'T+0 · 按手买卖',
    hoursDesc: '09:30-12:00 / 13:00-16:00 (北京时间)',
  },
};

export function inferMarketFromSymbol(symbol: string, fallback: MarketType = 'CN'): MarketType {
  const upper = symbol.toUpperCase();
  if (upper.endsWith('.US')) return 'US';
  if (upper.endsWith('.HK')) return 'HK';
  if (upper.endsWith('.SH') || upper.endsWith('.SZ') || upper.endsWith('.BJ')) return 'CN';
  return fallback;
}

export const STATUS_META: Record<MarketStatus, { label: string; dotClass: string }> = {
  OPEN: { label: '交易中', dotClass: 'bg-emerald-400 animate-pulse' },
  PRE: { label: '盘前', dotClass: 'bg-amber-400' },
  POST: { label: '盘后', dotClass: 'bg-sky-400' },
  CLOSED: { label: '已休市', dotClass: 'bg-slate-500' },
};

export function roundMoney(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function formatPrice(price: number, market?: MarketType): string {
  if (!Number.isFinite(price)) return '--';
  const decimals = market === 'HK' && price < 10 ? 3 : 2;
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatMoney(amount: number, currency: CurrencyType = 'CNY', showSign = false): string {
  if (!Number.isFinite(amount)) return '--';
  const sign = showSign ? (amount > 0 ? '+' : amount < 0 ? '-' : '') : amount < 0 ? '-' : '';
  const absVal = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${CURRENCY_SYMBOL[currency]}${absVal}`;
}

export function formatSignedPercent(pct: number): string {
  if (!Number.isFinite(pct)) return '--';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function formatSignedNumber(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '--';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}`;
}

export function formatCompactVolume(val: number, market: MarketType = 'CN'): string {
  if (!Number.isFinite(val)) return '--';
  if (market === 'US') {
    if (val >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
    if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
    if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
    return val.toLocaleString('en-US');
  }
  if (val >= 1e8) return `${(val / 1e8).toFixed(2)}亿`;
  if (val >= 1e4) return `${(val / 1e4).toFixed(2)}万`;
  return val.toLocaleString('en-US');
}

export function formatMarketCap(val: number, currency: CurrencyType): string {
  if (!Number.isFinite(val) || val <= 0) return '--';
  const sym = CURRENCY_SYMBOL[currency];
  if (currency === 'USD') {
    if (val >= 1e12) return `${sym}${(val / 1e12).toFixed(2)}T`;
    if (val >= 1e9) return `${sym}${(val / 1e9).toFixed(1)}B`;
    return `${sym}${(val / 1e6).toFixed(1)}M`;
  }
  if (val >= 1e12) return `${sym}${(val / 1e12).toFixed(2)}万亿`;
  if (val >= 1e8) return `${sym}${(val / 1e8).toFixed(1)}亿`;
  return `${sym}${val.toLocaleString('en-US')}`;
}

/**
 * 与 docs/PRD.md 严格一致的多市场手续费估算模型
 */
export function estimateOrderFee(
  market: MarketType,
  side: OrderSide,
  price: number,
  quantity: number
): number {
  const gross = price * quantity;
  if (gross <= 0 || quantity <= 0) return 0;

  if (market === 'CN') {
    const commission = Math.max(5, gross * 0.00025);
    const stampDuty = side === 'SELL' ? gross * 0.0005 : 0;
    return roundMoney(commission + stampDuty, 2);
  }
  if (market === 'US') {
    const commission = Math.max(1, quantity * 0.005);
    return roundMoney(commission, 2);
  }
  // HK
  const commission = Math.max(3, gross * 0.0003);
  const stampDuty = gross * 0.001;
  return roundMoney(commission + stampDuty, 2);
}

/**
 * 校验委托是否符合市场交易规则（手数、涨跌停等）
 */
export function validateOrderInput(params: {
  quote: StockQuote;
  side: OrderSide;
  orderType: 'MARKET' | 'LIMIT';
  price: number;
  quantity: number;
  availableCash: number;
  availableShares: number;
}): string | null {
  const { quote, side, orderType, price, quantity, availableCash, availableShares } = params;

  if (!Number.isInteger(quantity) || quantity <= 0) {
    return '委托数量必须为正整数';
  }

  if (orderType === 'LIMIT') {
    if (!Number.isFinite(price) || price <= 0) {
      return '请输入有效的委托价格';
    }
    if (quote.priceLimitPct !== null) {
      const upper = roundMoney(quote.prevClose * (1 + quote.priceLimitPct / 100), 2);
      const lower = roundMoney(quote.prevClose * (1 - quote.priceLimitPct / 100), 2);
      if (price > upper || price < lower) {
        return `超出${quote.market === 'CN' ? 'A股' : ''}涨跌停限制（有效区间 ${lower.toFixed(2)} ~ ${upper.toFixed(2)}）`;
      }
    }
  }

  const effectivePrice = orderType === 'MARKET' ? quote.price : price;

  if (side === 'BUY') {
    if (quantity % quote.lotSize !== 0) {
      return `${MARKET_META[quote.market].label}买入数量必须为 ${quote.lotSize} 股（1手）的整数倍`;
    }
    const fee = estimateOrderFee(quote.market, 'BUY', effectivePrice, quantity);
    const required = roundMoney(effectivePrice * quantity + fee, 2);
    if (required > availableCash + 0.001) {
      return `可用资金不足，需 ${formatMoney(required, quote.currency)}，当前可用 ${formatMoney(availableCash, quote.currency)}`;
    }
  } else {
    if (quantity > availableShares) {
      if (quote.tPlus === 1) {
        return `可卖数量不足（当前可卖 ${availableShares} 股，A股当日买入次日可卖）`;
      }
      return `可卖数量不足（当前可卖 ${availableShares} 股）`;
    }
    const isFullClose = quantity === availableShares;
    if (!isFullClose && quantity % quote.lotSize !== 0) {
      return `非清仓卖出需为 ${quote.lotSize} 股的整数倍（或直接卖出全部 ${availableShares} 股）`;
    }
  }

  return null;
}

export function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

export function formatDateTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}:${ss}`;
}
