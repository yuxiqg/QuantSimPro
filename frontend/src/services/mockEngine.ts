import type {
  AuthResponse,
  CashFlowRecord,
  Capital,
  CatalogSortKey,
  ConnectionStatus,
  CurrencyType,
  EquityPoint,
  EquityRange,
  FxRates,
  KlineBar,
  KlineInterval,
  MarketCashBalance,
  MarketIndex,
  MarketType,
  OrderBook,
  OrderRecord,
  OrderStatus,
  PlaceOrderRequest,
  PortfolioSummary,
  PositionItem,
  RecentTrade,
  StockCatalogPage,
  StockQuote,
  TradeFill,
  UserProfile,
  WsInboundEvent,
} from '../types/domain';
import { estimateOrderFee, roundMoney, validateOrderInput } from '../utils/finance';
import type { IDataClient } from './dataClient';

const STORAGE_KEY = 'quantsim_mock_state_v1';
const TOKEN_KEY = 'quantsim_mock_token';

const INITIAL_CASH: Record<MarketType, { currency: CurrencyType; amount: number }> = {
  CN: { currency: 'CNY', amount: 500000 },
  US: { currency: 'USD', amount: 50000 },
  HK: { currency: 'HKD', amount: 150000 },
};

const FX_RATES: FxRates = {
  CNY: 1,
  USD: 7.24,
  HKD: 0.93,
  updatedAt: new Date().toISOString(),
};

interface InternalPosition {
  symbol: string;
  name: string;
  market: MarketType;
  currency: CurrencyType;
  quantity: number;
  availableQuantity: number;
  frozenQuantity: number;
  avgCost: number;
}

interface PersistedMockState {
  user: UserProfile;
  cash: Record<MarketType, { available: number; frozen: number; initialCapital: number; currency: CurrencyType }>;
  positions: Record<string, InternalPosition>;
  orders: OrderRecord[];
  trades: TradeFill[];
  cashFlows: CashFlowRecord[];
  watchlist: string[];
}

function makeSparkline(base: number, pctChange: number): number[] {
  const points: number[] = [];
  const start = base / (1 + pctChange / 100);
  let curr = start;
  const steps = 18;
  for (let i = 0; i < steps; i++) {
    const progress = i / (steps - 1);
    const target = start + (base - start) * progress;
    const jitter = (Math.sin(i * 1.9 + base) * 0.0035 + Math.cos(i * 0.8) * 0.002) * base;
    curr = i === steps - 1 ? base : roundMoney(target + jitter, 2);
    points.push(curr);
  }
  return points;
}

function createInitialStocks(): StockQuote[] {
  const now = new Date().toISOString();
  const raw: Array<Omit<StockQuote, 'change' | 'open' | 'high' | 'low' | 'sparkline' | 'updatedAt'>> = [
    // A 股 (CN)
    {
      symbol: '600519.SH',
      code: '600519',
      name: '贵州茅台',
      enName: 'Kweichow Moutai',
      market: 'CN',
      currency: 'CNY',
      sector: '食品饮料',
      price: 1568.5,
      prevClose: 1546.2,
      changePercent: 1.44,
      volume: 2845100,
      turnover: 4456200000,
      marketCap: 1970300000000,
      peRatio: 23.4,
      lotSize: 100,
      priceLimitPct: 10,
      tPlus: 1,
      status: 'OPEN',
    },
    {
      symbol: '300750.SZ',
      code: '300750',
      name: '宁德时代',
      enName: 'CATL',
      market: 'CN',
      currency: 'CNY',
      sector: '新能源电池',
      price: 268.4,
      prevClose: 259.1,
      changePercent: 3.59,
      volume: 31240000,
      turnover: 8294000000,
      marketCap: 1181000000000,
      peRatio: 24.8,
      lotSize: 100,
      priceLimitPct: 20,
      tPlus: 1,
      status: 'OPEN',
    },
    {
      symbol: '002594.SZ',
      code: '002594',
      name: '比亚迪',
      enName: 'BYD Company',
      market: 'CN',
      currency: 'CNY',
      sector: '新能源汽车',
      price: 298.6,
      prevClose: 292.4,
      changePercent: 2.12,
      volume: 15480000,
      turnover: 4612000000,
      marketCap: 868600000000,
      peRatio: 22.1,
      lotSize: 100,
      priceLimitPct: 10,
      tPlus: 1,
      status: 'OPEN',
    },
    {
      symbol: '688981.SH',
      code: '688981',
      name: '中芯国际',
      enName: 'SMIC',
      market: 'CN',
      currency: 'CNY',
      sector: '半导体',
      price: 94.85,
      prevClose: 89.2,
      changePercent: 6.33,
      volume: 98560000,
      turnover: 9125000000,
      marketCap: 755000000000,
      peRatio: 118.2,
      lotSize: 100,
      priceLimitPct: 20,
      tPlus: 1,
      status: 'OPEN',
    },
    {
      symbol: '601318.SH',
      code: '601318',
      name: '中国平安',
      enName: 'Ping An Insurance',
      market: 'CN',
      currency: 'CNY',
      sector: '非银金融',
      price: 54.32,
      prevClose: 55.1,
      changePercent: -1.42,
      volume: 58320000,
      turnover: 3182000000,
      marketCap: 989200000000,
      peRatio: 8.6,
      lotSize: 100,
      priceLimitPct: 10,
      tPlus: 1,
      status: 'OPEN',
    },
    {
      symbol: '600036.SH',
      code: '600036',
      name: '招商银行',
      enName: 'China Merchants Bank',
      market: 'CN',
      currency: 'CNY',
      sector: '银行',
      price: 39.88,
      prevClose: 39.42,
      changePercent: 1.17,
      volume: 62140000,
      turnover: 2472000000,
      marketCap: 1005800000000,
      peRatio: 6.7,
      lotSize: 100,
      priceLimitPct: 10,
      tPlus: 1,
      status: 'OPEN',
    },
    {
      symbol: '000858.SZ',
      code: '000858',
      name: '五粮液',
      enName: 'Wuliangye Yibin',
      market: 'CN',
      currency: 'CNY',
      sector: '食品饮料',
      price: 146.2,
      prevClose: 147.85,
      changePercent: -1.12,
      volume: 16210000,
      turnover: 2376000000,
      marketCap: 567500000000,
      peRatio: 17.5,
      lotSize: 100,
      priceLimitPct: 10,
      tPlus: 1,
      status: 'OPEN',
    },
    {
      symbol: '601138.SH',
      code: '601138',
      name: '工业富联',
      enName: 'Foxconn Industrial',
      market: 'CN',
      currency: 'CNY',
      sector: 'AI 算力硬件',
      price: 24.76,
      prevClose: 23.92,
      changePercent: 3.51,
      volume: 142500000,
      turnover: 3512000000,
      marketCap: 491800000000,
      peRatio: 20.9,
      lotSize: 100,
      priceLimitPct: 10,
      tPlus: 1,
      status: 'OPEN',
    },

    // 美股 (US)
    {
      symbol: 'NVDA.US',
      code: 'NVDA',
      name: '英伟达',
      enName: 'NVIDIA Corp.',
      market: 'US',
      currency: 'USD',
      sector: 'AI / 半导体',
      price: 142.85,
      prevClose: 137.4,
      changePercent: 3.97,
      volume: 248600000,
      turnover: 35412000000,
      marketCap: 3498000000000,
      peRatio: 52.4,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'AAPL.US',
      code: 'AAPL',
      name: '苹果',
      enName: 'Apple Inc.',
      market: 'US',
      currency: 'USD',
      sector: '消费电子',
      price: 246.32,
      prevClose: 243.8,
      changePercent: 1.03,
      volume: 42350000,
      turnover: 10421000000,
      marketCap: 3728000000000,
      peRatio: 36.8,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'MSFT.US',
      code: 'MSFT',
      name: '微软',
      enName: 'Microsoft Corp.',
      market: 'US',
      currency: 'USD',
      sector: '云计算与软件',
      price: 448.6,
      prevClose: 445.1,
      changePercent: 0.79,
      volume: 19840000,
      turnover: 8892000000,
      marketCap: 3335000000000,
      peRatio: 35.1,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'TSLA.US',
      code: 'TSLA',
      name: '特斯拉',
      enName: 'Tesla Inc.',
      market: 'US',
      currency: 'USD',
      sector: '电动车与自动驾驶',
      price: 389.45,
      prevClose: 398.2,
      changePercent: -2.2,
      volume: 94120000,
      turnover: 36780000000,
      marketCap: 1248000000000,
      peRatio: 104.2,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'META.US',
      code: 'META',
      name: 'Meta Platforms',
      enName: 'Meta Platforms Inc.',
      market: 'US',
      currency: 'USD',
      sector: '互联网社交',
      price: 624.18,
      prevClose: 612.9,
      changePercent: 1.84,
      volume: 13200000,
      turnover: 8220000000,
      marketCap: 1574000000000,
      peRatio: 28.9,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'AMZN.US',
      code: 'AMZN',
      name: '亚马逊',
      enName: 'Amazon.com Inc.',
      market: 'US',
      currency: 'USD',
      sector: '电商与云计算',
      price: 226.75,
      prevClose: 223.4,
      changePercent: 1.5,
      volume: 34820000,
      turnover: 7875000000,
      marketCap: 2385000000000,
      peRatio: 44.6,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'GOOGL.US',
      code: 'GOOGL',
      name: '谷歌-A',
      enName: 'Alphabet Inc.',
      market: 'US',
      currency: 'USD',
      sector: 'AI 与搜索',
      price: 194.28,
      prevClose: 195.8,
      changePercent: -0.78,
      volume: 26100000,
      turnover: 5082000000,
      marketCap: 2394000000000,
      peRatio: 24.5,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'AMD.US',
      code: 'AMD',
      name: '超威半导体',
      enName: 'Advanced Micro Devices',
      market: 'US',
      currency: 'USD',
      sector: '半导体',
      price: 138.9,
      prevClose: 141.6,
      changePercent: -1.91,
      volume: 47210000,
      turnover: 6582000000,
      marketCap: 225400000000,
      peRatio: 41.2,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'BABA.US',
      code: 'BABA',
      name: '阿里巴巴 (美)',
      enName: 'Alibaba Group ADR',
      market: 'US',
      currency: 'USD',
      sector: '中概电商',
      price: 92.4,
      prevClose: 89.75,
      changePercent: 2.95,
      volume: 18940000,
      turnover: 1742000000,
      marketCap: 221800000000,
      peRatio: 16.4,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: 'PDD.US',
      code: 'PDD',
      name: '拼多多',
      enName: 'PDD Holdings',
      market: 'US',
      currency: 'USD',
      sector: '中概电商',
      price: 108.65,
      prevClose: 111.2,
      changePercent: -2.29,
      volume: 11250000,
      turnover: 1230000000,
      marketCap: 150900000000,
      peRatio: 10.8,
      lotSize: 1,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },

    // 港股 (HK)
    {
      symbol: '00700.HK',
      code: '00700',
      name: '腾讯控股',
      enName: 'Tencent Holdings',
      market: 'HK',
      currency: 'HKD',
      sector: '互联网科技',
      price: 418.6,
      prevClose: 411.2,
      changePercent: 1.8,
      volume: 18640000,
      turnover: 7782000000,
      marketCap: 3882000000000,
      peRatio: 20.6,
      lotSize: 100,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: '09988.HK',
      code: '09988',
      name: '阿里巴巴-W',
      enName: 'Alibaba-W',
      market: 'HK',
      currency: 'HKD',
      sector: '电商与云服务',
      price: 88.95,
      prevClose: 86.4,
      changePercent: 2.95,
      volume: 61420000,
      turnover: 5420000000,
      marketCap: 1705000000000,
      peRatio: 16.2,
      lotSize: 100,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: '03690.HK',
      code: '03690',
      name: '美团-W',
      enName: 'Meituan-W',
      market: 'HK',
      currency: 'HKD',
      sector: '本地生活',
      price: 168.4,
      prevClose: 171.9,
      changePercent: -2.04,
      volume: 29450000,
      turnover: 4972000000,
      marketCap: 1024000000000,
      peRatio: 27.3,
      lotSize: 100,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: '01810.HK',
      code: '01810',
      name: '小米集团-W',
      enName: 'Xiaomi Corp.-W',
      market: 'HK',
      currency: 'HKD',
      sector: '智能硬件与汽车',
      price: 31.45,
      prevClose: 30.1,
      changePercent: 4.49,
      volume: 148200000,
      turnover: 4610000000,
      marketCap: 786000000000,
      peRatio: 33.8,
      lotSize: 200,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: '00981.HK',
      code: '00981',
      name: '中芯国际 (港)',
      enName: 'SMIC HK',
      market: 'HK',
      currency: 'HKD',
      sector: '半导体',
      price: 29.8,
      prevClose: 28.15,
      changePercent: 5.86,
      volume: 112000000,
      turnover: 3295000000,
      marketCap: 237400000000,
      peRatio: 44.1,
      lotSize: 500,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
    {
      symbol: '09618.HK',
      code: '09618',
      name: '京东集团-SW',
      enName: 'JD.com-SW',
      market: 'HK',
      currency: 'HKD',
      sector: '电商物流',
      price: 148.2,
      prevClose: 149.8,
      changePercent: -1.07,
      volume: 12480000,
      turnover: 1852000000,
      marketCap: 432000000000,
      peRatio: 11.9,
      lotSize: 50,
      priceLimitPct: null,
      tPlus: 0,
      status: 'OPEN',
    },
  ];

  return raw.map((item) => {
    const change = roundMoney(item.price - item.prevClose, 2);
    const open = roundMoney(item.prevClose + change * 0.25, 2);
    const high = roundMoney(Math.max(item.price, open, item.prevClose) * 1.012, 2);
    const low = roundMoney(Math.min(item.price, open, item.prevClose) * 0.991, 2);
    return {
      ...item,
      change,
      open,
      high,
      low,
      sparkline: makeSparkline(item.price, item.changePercent),
      updatedAt: now,
    };
  });
}

function createInitialIndices(): MarketIndex[] {
  const now = new Date().toISOString();
  return [
    { symbol: '000001.SH', name: '上证指数', market: 'CN', price: 3412.68, change: 24.35, changePercent: 0.72, status: 'OPEN', updatedAt: now },
    { symbol: '399001.SZ', name: '深证成指', market: 'CN', price: 10846.15, change: 112.42, changePercent: 1.05, status: 'OPEN', updatedAt: now },
    { symbol: '399006.SZ', name: '创业板指', market: 'CN', price: 2264.9, change: 38.12, changePercent: 1.71, status: 'OPEN', updatedAt: now },
    { symbol: 'SPX.US', name: '标普500', market: 'US', price: 6084.22, change: 34.18, changePercent: 0.56, status: 'OPEN', updatedAt: now },
    { symbol: 'NDX.US', name: '纳斯达克100', market: 'US', price: 21582.4, change: 218.65, changePercent: 1.02, status: 'OPEN', updatedAt: now },
    { symbol: 'HSI.HK', name: '恒生指数', market: 'HK', price: 20418.75, change: 264.3, changePercent: 1.31, status: 'OPEN', updatedAt: now },
  ];
}

function createSeededState(withStarterPositions = true): PersistedMockState {
  const yesterday = new Date(Date.now() - 86400 * 1000).toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 86400 * 1000).toISOString();

  const user: UserProfile = {
    id: 'usr_demo_001',
    username: 'QuantTrader',
    email: 'trader@quantsim.local',
    createdAt: twoDaysAgo,
    isDemo: true,
  };

  if (!withStarterPositions) {
    const now = new Date().toISOString();
    return {
      user,
      cash: {
        CN: { currency: 'CNY', available: INITIAL_CASH.CN.amount, frozen: 0, initialCapital: INITIAL_CASH.CN.amount },
        US: { currency: 'USD', available: INITIAL_CASH.US.amount, frozen: 0, initialCapital: INITIAL_CASH.US.amount },
        HK: { currency: 'HKD', available: INITIAL_CASH.HK.amount, frozen: 0, initialCapital: INITIAL_CASH.HK.amount },
      },
      positions: {},
      orders: [],
      trades: [],
      cashFlows: [
        {
          id: `cf_reset_${Date.now()}`,
          currency: 'CNY',
          type: 'RESET',
          amount: INITIAL_CASH.CN.amount,
          balanceAfter: INITIAL_CASH.CN.amount,
          description: '模拟账户重置：A股初始资金 ¥500,000',
          createdAt: now,
        },
        {
          id: `cf_reset_us_${Date.now()}`,
          currency: 'USD',
          type: 'RESET',
          amount: INITIAL_CASH.US.amount,
          balanceAfter: INITIAL_CASH.US.amount,
          description: '模拟账户重置：美股初始资金 $50,000',
          createdAt: now,
        },
        {
          id: `cf_reset_hk_${Date.now()}`,
          currency: 'HKD',
          type: 'RESET',
          amount: INITIAL_CASH.HK.amount,
          balanceAfter: INITIAL_CASH.HK.amount,
          description: '模拟账户重置：港股初始资金 HK$150,000',
          createdAt: now,
        },
      ],
      watchlist: ['600519.SH', '300750.SZ', 'NVDA.US', 'AAPL.US', 'TSLA.US', '00700.HK', '01810.HK'],
    };
  }

  // 默认预置 3 笔昨日示范持仓，方便首次打开即完整体验资产看板与实时盈亏
  const cnBuyCost = 1528.0 * 100 + estimateOrderFee('CN', 'BUY', 1528.0, 100);
  const usBuyCost = 134.5 * 80 + estimateOrderFee('US', 'BUY', 134.5, 80);
  const hkBuyCost = 404.0 * 200 + estimateOrderFee('HK', 'BUY', 404.0, 200);

  return {
    user,
    cash: {
      CN: {
        currency: 'CNY',
        available: roundMoney(INITIAL_CASH.CN.amount - cnBuyCost, 2),
        frozen: 0,
        initialCapital: INITIAL_CASH.CN.amount,
      },
      US: {
        currency: 'USD',
        available: roundMoney(INITIAL_CASH.US.amount - usBuyCost, 2),
        frozen: 0,
        initialCapital: INITIAL_CASH.US.amount,
      },
      HK: {
        currency: 'HKD',
        available: roundMoney(INITIAL_CASH.HK.amount - hkBuyCost, 2),
        frozen: 0,
        initialCapital: INITIAL_CASH.HK.amount,
      },
    },
    positions: {
      '600519.SH': {
        symbol: '600519.SH',
        name: '贵州茅台',
        market: 'CN',
        currency: 'CNY',
        quantity: 100,
        availableQuantity: 100, // 昨日买入，今日可卖
        frozenQuantity: 0,
        avgCost: 1528.0,
      },
      'NVDA.US': {
        symbol: 'NVDA.US',
        name: '英伟达',
        market: 'US',
        currency: 'USD',
        quantity: 80,
        availableQuantity: 80,
        frozenQuantity: 0,
        avgCost: 134.5,
      },
      '00700.HK': {
        symbol: '00700.HK',
        name: '腾讯控股',
        market: 'HK',
        currency: 'HKD',
        quantity: 200,
        availableQuantity: 200,
        frozenQuantity: 0,
        avgCost: 404.0,
      },
    },
    orders: [
      {
        id: 'ord_seed_1',
        symbol: '600519.SH',
        name: '贵州茅台',
        market: 'CN',
        currency: 'CNY',
        side: 'BUY',
        orderType: 'LIMIT',
        price: 1528.0,
        filledPrice: 1528.0,
        quantity: 100,
        filledQuantity: 100,
        fee: estimateOrderFee('CN', 'BUY', 1528.0, 100),
        status: 'FILLED',
        createdAt: yesterday,
        updatedAt: yesterday,
      },
      {
        id: 'ord_seed_2',
        symbol: 'NVDA.US',
        name: '英伟达',
        market: 'US',
        currency: 'USD',
        side: 'BUY',
        orderType: 'MARKET',
        price: 134.5,
        filledPrice: 134.5,
        quantity: 80,
        filledQuantity: 80,
        fee: estimateOrderFee('US', 'BUY', 134.5, 80),
        status: 'FILLED',
        createdAt: yesterday,
        updatedAt: yesterday,
      },
      {
        id: 'ord_seed_3',
        symbol: '00700.HK',
        name: '腾讯控股',
        market: 'HK',
        currency: 'HKD',
        side: 'BUY',
        orderType: 'LIMIT',
        price: 404.0,
        filledPrice: 404.0,
        quantity: 200,
        filledQuantity: 200,
        fee: estimateOrderFee('HK', 'BUY', 404.0, 200),
        status: 'FILLED',
        createdAt: yesterday,
        updatedAt: yesterday,
      },
    ],
    trades: [
      {
        id: 'trd_seed_1',
        orderId: 'ord_seed_1',
        symbol: '600519.SH',
        name: '贵州茅台',
        market: 'CN',
        currency: 'CNY',
        side: 'BUY',
        price: 1528.0,
        quantity: 100,
        amount: 152800.0,
        fee: estimateOrderFee('CN', 'BUY', 1528.0, 100),
        executedAt: yesterday,
      },
      {
        id: 'trd_seed_2',
        orderId: 'ord_seed_2',
        symbol: 'NVDA.US',
        name: '英伟达',
        market: 'US',
        currency: 'USD',
        side: 'BUY',
        price: 134.5,
        quantity: 80,
        amount: 10760.0,
        fee: estimateOrderFee('US', 'BUY', 134.5, 80),
        executedAt: yesterday,
      },
      {
        id: 'trd_seed_3',
        orderId: 'ord_seed_3',
        symbol: '00700.HK',
        name: '腾讯控股',
        market: 'HK',
        currency: 'HKD',
        side: 'BUY',
        price: 404.0,
        quantity: 200,
        amount: 80800.0,
        fee: estimateOrderFee('HK', 'BUY', 404.0, 200),
        executedAt: yesterday,
      },
    ],
    cashFlows: [
      {
        id: 'cf_seed_init_cn',
        currency: 'CNY',
        type: 'INIT',
        amount: INITIAL_CASH.CN.amount,
        balanceAfter: INITIAL_CASH.CN.amount,
        description: '模拟账户初始资金注入 (A股)',
        createdAt: twoDaysAgo,
      },
      {
        id: 'cf_seed_buy_cn',
        currency: 'CNY',
        type: 'BUY',
        amount: -roundMoney(cnBuyCost, 2),
        balanceAfter: roundMoney(INITIAL_CASH.CN.amount - cnBuyCost, 2),
        symbol: '600519.SH',
        description: '买入 贵州茅台 100股 @ ¥1,528.00（含手续费）',
        createdAt: yesterday,
      },
      {
        id: 'cf_seed_buy_us',
        currency: 'USD',
        type: 'BUY',
        amount: -roundMoney(usBuyCost, 2),
        balanceAfter: roundMoney(INITIAL_CASH.US.amount - usBuyCost, 2),
        symbol: 'NVDA.US',
        description: '买入 英伟达 80股 @ $134.50（含手续费）',
        createdAt: yesterday,
      },
      {
        id: 'cf_seed_buy_hk',
        currency: 'HKD',
        type: 'BUY',
        amount: -roundMoney(hkBuyCost, 2),
        balanceAfter: roundMoney(INITIAL_CASH.HK.amount - hkBuyCost, 2),
        symbol: '00700.HK',
        description: '买入 腾讯控股 200股 @ HK$404.00（含手续费）',
        createdAt: yesterday,
      },
    ],
    watchlist: ['600519.SH', '300750.SZ', '688981.SH', 'NVDA.US', 'AAPL.US', 'TSLA.US', '00700.HK', '01810.HK'],
  };
}

/**
 * 前端内置高仿真引擎：
 * 用于后端开发前独立完整演示，支持实时价格跳动、多周期 K 线、五档盘口、
 * 多市场规则校验（含 A 股 T+1）、限价自动撮合与 localStorage 持久化。
 */
export class MockEngineClient implements IDataClient {
  readonly mode = 'mock' as const;

  private stocks = new Map<string, StockQuote>();
  private indices: MarketIndex[] = [];
  private state: PersistedMockState;
  private tickTimer: number | null = null;
  private subscribedSymbols = new Set<string>();
  private streamHandlers: {
    onEvent: (ev: WsInboundEvent) => void;
    onStatusChange: (status: ConnectionStatus) => void;
  } | null = null;

  constructor() {
    for (const s of createInitialStocks()) {
      this.stocks.set(s.symbol, s);
    }
    this.indices = createInitialIndices();
    this.state = this.loadState();
    if (!localStorage.getItem(TOKEN_KEY)) {
      localStorage.setItem(TOKEN_KEY, 'mock_jwt_demo_token');
    }
  }

  private loadState(): PersistedMockState {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedMockState;
        if (parsed && parsed.cash && parsed.positions) {
          return parsed;
        }
      }
    } catch {
      // ignore corrupted storage
    }
    const fresh = createSeededState(true);
    this.saveState(fresh);
    return fresh;
  }

  private saveState(next = this.state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }

  // Auth
  getStoredToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  clearToken(): void {
    localStorage.removeItem(TOKEN_KEY);
  }

  async register(payload: { username: string; email: string; password: string } & Capital): Promise<AuthResponse> {
    if (!payload.username.trim() || !payload.email.trim() || payload.password.length < 6) {
      throw new Error('请填写完整用户名、邮箱，且密码不少于 6 位');
    }
    const user: UserProfile = {
      id: `usr_${Date.now()}`,
      username: payload.username.trim(),
      email: payload.email.trim(),
      createdAt: new Date().toISOString(),
      isDemo: false,
    };
    this.state.user = user;
    await this.resetAccount(payload);
    const token = `mock_jwt_${Date.now()}`;
    localStorage.setItem(TOKEN_KEY, token);
    return { accessToken: token, user };
  }

  async login(payload: { account: string; password: string }): Promise<AuthResponse> {
    if (!payload.account.trim() || !payload.password.trim()) {
      throw new Error('请输入账号和密码');
    }
    const name = payload.account.includes('@') ? payload.account.split('@')[0] : payload.account.trim();
    this.state.user = {
      ...this.state.user,
      username: name,
      email: payload.account.includes('@') ? payload.account.trim() : this.state.user.email,
      isDemo: false,
    };
    this.saveState();
    const token = `mock_jwt_${Date.now()}`;
    localStorage.setItem(TOKEN_KEY, token);
    return { accessToken: token, user: this.state.user };
  }

  async getMe(): Promise<UserProfile | null> {
    if (!this.getStoredToken()) return null;
    return this.state.user;
  }

  async deposit(market: MarketType, amount: number) {
    const cash = this.state.cash[market];
    cash.available = roundMoney(cash.available + amount, 2);
    cash.initialCapital = roundMoney(cash.initialCapital + amount, 2);
    this.state.cashFlows.unshift({ id: crypto.randomUUID(), amount, type: 'DEPOSIT', currency: cash.currency,
      balanceAfter: cash.available, description: '模拟充值', createdAt: new Date().toISOString() });
    this.saveState();
  }

  async resetAccount(capital: Capital): Promise<PortfolioSummary> {
    const prevUser = this.state.user;
    this.state = createSeededState(false);
    const amounts = { CNY: capital.initialCashCny, USD: capital.initialCashUsd, HKD: capital.initialCashHkd };
    for (const c of Object.values(this.state.cash)) c.available = c.initialCapital = amounts[c.currency];
    for (const f of this.state.cashFlows) f.balanceAfter = f.amount = amounts[f.currency];
    this.state.user = prevUser;
    this.saveState();
    return this.getPortfolioSummary();
  }

  // Market Data
  async getIndices(): Promise<MarketIndex[]> {
    return this.indices.map((i) => ({ ...i }));
  }

  async getFxRates(): Promise<FxRates> {
    return { ...FX_RATES, updatedAt: new Date().toISOString() };
  }

  async getStocks(params?: {
    market?: MarketType | 'ALL';
    sort?: 'changePercent' | 'turnover' | 'volume';
    order?: 'asc' | 'desc';
    limit?: number;
  }): Promise<StockQuote[]> {
    let list = Array.from(this.stocks.values()).map((s) => ({ ...s }));
    if (params?.market && params.market !== 'ALL') {
      list = list.filter((s) => s.market === params.market);
    }
    if (params?.sort) {
      const dir = params.order === 'asc' ? 1 : -1;
      const key = params.sort;
      list.sort((a, b) => (a[key] - b[key]) * dir);
    }
    if (params?.limit) {
      list = list.slice(0, params.limit);
    }
    return list;
  }

  async getCatalog(params?: {
    market?: MarketType | 'ALL';
    sort?: CatalogSortKey;
    order?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
    highlights?: boolean;
  }): Promise<StockCatalogPage> {
    const market = params?.market ?? 'ALL';
    const sort = params?.sort ?? 'turnover';
    const order = params?.order ?? 'desc';
    const page = params?.page ?? 1;
    const pageSize = params?.pageSize ?? 50;
    const all = Array.from(this.stocks.values()).map((s) => ({ ...s }));
    const totalsByMarket: Record<MarketType, number> = {
      CN: all.filter((s) => s.market === 'CN').length,
      US: all.filter((s) => s.market === 'US').length,
      HK: all.filter((s) => s.market === 'HK').length,
    };
    const scoped = market === 'ALL' ? all : all.filter((s) => s.market === market);
    const dir = order === 'asc' ? 1 : -1;
    const sorted = [...scoped].sort((a, b) => (a[sort] - b[sort]) * dir);
    const start = (page - 1) * pageSize;
    const items = sorted.slice(start, start + pageSize);
    const highlights = params?.highlights
      ? {
          gainers: [...scoped].sort((a, b) => b.changePercent - a.changePercent).slice(0, 3),
          losers: [...scoped].sort((a, b) => a.changePercent - b.changePercent).slice(0, 3),
          active: [...scoped].sort((a, b) => b.turnover - a.turnover).slice(0, 3),
        }
      : null;
    return {
      market,
      page,
      pageSize,
      total: scoped.length,
      totalsByMarket,
      items,
      highlights,
    };
  }

  async searchStocks(query: string, market: MarketType | 'ALL' = 'ALL'): Promise<StockQuote[]> {
    const q = query.trim().toLowerCase();
    let list = Array.from(this.stocks.values());
    if (market !== 'ALL') {
      list = list.filter((s) => s.market === market);
    }
    if (!q) return list.slice(0, 12).map((s) => ({ ...s }));
    return list
      .filter(
        (s) =>
          s.symbol.toLowerCase().includes(q) ||
          s.code.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.enName.toLowerCase().includes(q) ||
          s.sector.toLowerCase().includes(q)
      )
      .map((s) => ({ ...s }));
  }

  async getQuote(symbol: string): Promise<StockQuote> {
    const found = this.stocks.get(symbol);
    if (!found) throw new Error(`未找到股票代码：${symbol}`);
    return { ...found };
  }

  async getKline(symbol: string, interval: KlineInterval, limit = 1500): Promise<KlineBar[]> {
    const quote = this.stocks.get(symbol);
    if (!quote) throw new Error(`未找到股票代码：${symbol}`);

    const stepSecMap: Record<KlineInterval, number> = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '1h': 3600,
      '1d': 86400,
      '1w': 86400 * 7,
    };
    const volScaleMap: Record<KlineInterval, number> = {
      '1m': 0.0028,
      '5m': 0.0055,
      '15m': 0.0085,
      '1h': 0.013,
      '1d': 0.024,
      '1w': 0.048,
    };

    const step = stepSecMap[interval];
    const volScale = volScaleMap[interval];
    const nowSec = Math.floor(Date.now() / 1000);
    const alignedEnd = Math.floor(nowSec / step) * step;

    // 确定性伪随机种子，使同一股票同一周期 K 线稳定连贯，最后一根精确锚定实时价
    let seed = 0;
    for (let i = 0; i < symbol.length; i++) {
      seed = (seed * 31 + symbol.charCodeAt(i)) % 100000;
    }
    seed += step;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    // 先反向生成收盘序列，使终点严格等于当前现价
    const closes = new Array<number>(limit);
    closes[limit - 1] = quote.price;
    for (let i = limit - 2; i >= 0; i--) {
      const drift = (rand() - 0.495) * volScale;
      closes[i] = Math.max(quote.price * 0.45, roundMoney(closes[i + 1] / (1 + drift), 2));
    }

    const bars: KlineBar[] = [];
    for (let i = 0; i < limit; i++) {
      const time = alignedEnd - (limit - 1 - i) * step;
      const open = i === 0 ? roundMoney(closes[0] * (1 + (rand() - 0.5) * volScale * 0.4), 2) : closes[i - 1];
      const close = closes[i];
      const bodyHigh = Math.max(open, close);
      const bodyLow = Math.min(open, close);
      const upperWick = rand() * volScale * 0.65 * close;
      const lowerWick = rand() * volScale * 0.65 * close;
      const high = roundMoney(bodyHigh + upperWick, 2);
      const low = Math.max(0.01, roundMoney(bodyLow - lowerWick, 2));
      const baseVol = Math.max(1000, Math.round((quote.volume / Math.max(20, limit)) * (0.4 + rand() * 1.4)));
      bars.push({ time, open, high, low, close, volume: baseVol });
    }

    return bars;
  }

  async getOrderBook(symbol: string): Promise<OrderBook> {
    const quote = this.stocks.get(symbol);
    if (!quote) throw new Error(`未找到股票代码：${symbol}`);

    const tickStep = quote.price >= 500 ? 0.1 : quote.price >= 50 ? 0.05 : 0.01;
    const asks = Array.from({ length: 5 }, (_, idx) => {
      const level = idx + 1;
      const price = roundMoney(quote.price + level * tickStep, quote.market === 'HK' && quote.price < 10 ? 3 : 2);
      const volume = Math.round((quote.lotSize || 100) * (3 + ((idx * 7 + Math.floor(quote.price)) % 28)));
      return { price, volume };
    });

    const bids = Array.from({ length: 5 }, (_, idx) => {
      const price = Math.max(
        0.01,
        roundMoney(quote.price - idx * tickStep, quote.market === 'HK' && quote.price < 10 ? 3 : 2)
      );
      const volume = Math.round((quote.lotSize || 100) * (4 + ((idx * 11 + Math.floor(quote.price * 2)) % 32)));
      return { price, volume };
    });

    const now = Date.now();
    const recentTrades: RecentTrade[] = Array.from({ length: 12 }, (_, idx) => {
      const t = new Date(now - idx * 3200);
      const side = (idx + Math.floor(quote.price * 10)) % 2 === 0 ? 'BUY' : 'SELL';
      const delta = side === 'BUY' ? 0 : -tickStep;
      return {
        id: `rt_${symbol}_${idx}`,
        time: t.toLocaleTimeString('zh-CN', { hour12: false }),
        price: Math.max(0.01, roundMoney(quote.price + delta, 2)),
        volume: Math.round((quote.lotSize || 10) * (1 + ((idx * 5) % 14))),
        side,
      };
    });

    return {
      symbol,
      asks,
      bids,
      recentTrades,
      updatedAt: new Date().toISOString(),
    };
  }

  // Trading & Orders
  async placeOrder(req: PlaceOrderRequest): Promise<OrderRecord> {
    const quote = this.stocks.get(req.symbol);
    if (!quote) throw new Error(`未找到股票代码：${req.symbol}`);

    const cashAccount = this.state.cash[quote.market];
    const existingPos = this.state.positions[quote.symbol];
    const availableShares = existingPos ? existingPos.availableQuantity : 0;

    const limitPrice = req.orderType === 'LIMIT' ? Number(req.price) : quote.price;
    const err = validateOrderInput({
      quote,
      side: req.side,
      orderType: req.orderType,
      price: limitPrice,
      quantity: req.quantity,
      availableCash: cashAccount.available,
      availableShares,
    });
    if (err) throw new Error(err);

    const now = new Date().toISOString();
    const orderId = `ord_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    // 判断是否立即成交：市价单立即成交；限价买单 >= 现价 或 限价卖单 <= 现价 立即成交，否则进入挂单队列
    const shouldFillNow =
      req.orderType === 'MARKET' ||
      (req.side === 'BUY' && limitPrice >= quote.price) ||
      (req.side === 'SELL' && limitPrice <= quote.price);

    if (shouldFillNow) {
      const fillPrice = req.orderType === 'MARKET' ? quote.price : req.side === 'BUY' ? Math.min(limitPrice, quote.price) : Math.max(limitPrice, quote.price);
      const fee = estimateOrderFee(quote.market, req.side, fillPrice, req.quantity);

      this.settleFilledOrder(quote, req.side, fillPrice, req.quantity, fee, orderId, now);

      const order: OrderRecord = {
        id: orderId,
        symbol: quote.symbol,
        name: quote.name,
        market: quote.market,
        currency: quote.currency,
        side: req.side,
        orderType: req.orderType,
        price: limitPrice,
        filledPrice: fillPrice,
        quantity: req.quantity,
        filledQuantity: req.quantity,
        fee,
        status: 'FILLED',
        createdAt: now,
        updatedAt: now,
      };
      this.state.orders.unshift(order);
      this.saveState();
      return { ...order };
    }

    // 进入 PENDING 挂单并冻结资金/持仓
    const estFee = estimateOrderFee(quote.market, req.side, limitPrice, req.quantity);
    if (req.side === 'BUY') {
      const freezeAmt = roundMoney(limitPrice * req.quantity + estFee, 2);
      cashAccount.available = roundMoney(cashAccount.available - freezeAmt, 2);
      cashAccount.frozen = roundMoney(cashAccount.frozen + freezeAmt, 2);
      this.state.cashFlows.unshift({
        id: `cf_${Date.now()}`,
        currency: quote.currency,
        type: 'FREEZE',
        amount: -freezeAmt,
        balanceAfter: cashAccount.available,
        symbol: quote.symbol,
        description: `限价买入挂单冻结 ${quote.name} ${req.quantity}股 @ ${limitPrice.toFixed(2)}`,
        createdAt: now,
      });
    } else if (existingPos) {
      existingPos.availableQuantity -= req.quantity;
      existingPos.frozenQuantity += req.quantity;
    }

    const pendingOrder: OrderRecord = {
      id: orderId,
      symbol: quote.symbol,
      name: quote.name,
      market: quote.market,
      currency: quote.currency,
      side: req.side,
      orderType: req.orderType,
      price: limitPrice,
      filledPrice: null,
      quantity: req.quantity,
      filledQuantity: 0,
      fee: estFee,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
    };
    this.state.orders.unshift(pendingOrder);
    this.saveState();
    return { ...pendingOrder };
  }

  private settleFilledOrder(
    quote: StockQuote,
    side: 'BUY' | 'SELL',
    fillPrice: number,
    quantity: number,
    fee: number,
    orderId: string,
    now: string,
    fromFrozenAmount?: number
  ) {
    const cashAccount = this.state.cash[quote.market];
    const gross = roundMoney(fillPrice * quantity, 2);

    if (side === 'BUY') {
      const totalCost = roundMoney(gross + fee, 2);
      if (fromFrozenAmount !== undefined) {
        cashAccount.frozen = Math.max(0, roundMoney(cashAccount.frozen - fromFrozenAmount, 2));
        const refund = roundMoney(fromFrozenAmount - totalCost, 2);
        if (refund > 0) {
          cashAccount.available = roundMoney(cashAccount.available + refund, 2);
        }
      } else {
        cashAccount.available = roundMoney(cashAccount.available - totalCost, 2);
      }

      const prev = this.state.positions[quote.symbol];
      if (prev) {
        const newQty = prev.quantity + quantity;
        const newAvg = roundMoney((prev.avgCost * prev.quantity + gross) / newQty, 4);
        prev.quantity = newQty;
        prev.avgCost = newAvg;
        // A 股 T+1：当日新买入不增加当日可卖数量
        if (quote.tPlus === 0) {
          prev.availableQuantity += quantity;
        }
      } else {
        this.state.positions[quote.symbol] = {
          symbol: quote.symbol,
          name: quote.name,
          market: quote.market,
          currency: quote.currency,
          quantity,
          availableQuantity: quote.tPlus === 0 ? quantity : 0,
          frozenQuantity: 0,
          avgCost: fillPrice,
        };
      }

      this.state.cashFlows.unshift({
        id: `cf_${Date.now()}_${Math.floor(Math.random() * 100)}`,
        currency: quote.currency,
        type: 'BUY',
        amount: -totalCost,
        balanceAfter: cashAccount.available,
        symbol: quote.symbol,
        description: `买入成交 ${quote.name} ${quantity}股 @ ${fillPrice.toFixed(2)}（费 ${fee.toFixed(2)}）`,
        createdAt: now,
      });
    } else {
      const netProceeds = roundMoney(gross - fee, 2);
      cashAccount.available = roundMoney(cashAccount.available + netProceeds, 2);

      const pos = this.state.positions[quote.symbol];
      if (pos) {
        if (fromFrozenAmount !== undefined) {
          pos.frozenQuantity = Math.max(0, pos.frozenQuantity - quantity);
        } else {
          pos.availableQuantity = Math.max(0, pos.availableQuantity - quantity);
        }
        pos.quantity = Math.max(0, pos.quantity - quantity);
        if (pos.quantity === 0) {
          delete this.state.positions[quote.symbol];
        }
      }

      this.state.cashFlows.unshift({
        id: `cf_${Date.now()}_${Math.floor(Math.random() * 100)}`,
        currency: quote.currency,
        type: 'SELL',
        amount: netProceeds,
        balanceAfter: cashAccount.available,
        symbol: quote.symbol,
        description: `卖出成交 ${quote.name} ${quantity}股 @ ${fillPrice.toFixed(2)}（费 ${fee.toFixed(2)}）`,
        createdAt: now,
      });
    }

    this.state.trades.unshift({
      id: `trd_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      orderId,
      symbol: quote.symbol,
      name: quote.name,
      market: quote.market,
      currency: quote.currency,
      side,
      price: fillPrice,
      quantity,
      amount: gross,
      fee,
      executedAt: now,
    });
  }

  async getOrders(params?: { status?: OrderStatus | 'ALL'; market?: MarketType | 'ALL' }): Promise<OrderRecord[]> {
    let list = this.state.orders.map((o) => ({ ...o }));
    if (params?.status && params.status !== 'ALL') {
      list = list.filter((o) => o.status === params.status);
    }
    if (params?.market && params.market !== 'ALL') {
      list = list.filter((o) => o.market === params.market);
    }
    return list;
  }

  async cancelOrder(orderId: string): Promise<OrderRecord> {
    const order = this.state.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('未找到该委托记录');
    if (order.status !== 'PENDING') throw new Error('仅待成交挂单可撤销');

    const now = new Date().toISOString();
    order.status = 'CANCELLED';
    order.updatedAt = now;

    const cashAccount = this.state.cash[order.market];
    if (order.side === 'BUY') {
      const frozenAmt = roundMoney(order.price * order.quantity + order.fee, 2);
      cashAccount.frozen = Math.max(0, roundMoney(cashAccount.frozen - frozenAmt, 2));
      cashAccount.available = roundMoney(cashAccount.available + frozenAmt, 2);
      this.state.cashFlows.unshift({
        id: `cf_unfreeze_${Date.now()}`,
        currency: order.currency,
        type: 'UNFREEZE',
        amount: frozenAmt,
        balanceAfter: cashAccount.available,
        symbol: order.symbol,
        description: `撤销买单解冻资金 ${order.name} ${order.quantity}股`,
        createdAt: now,
      });
    } else {
      const pos = this.state.positions[order.symbol];
      if (pos) {
        pos.frozenQuantity = Math.max(0, pos.frozenQuantity - order.quantity);
        pos.availableQuantity += order.quantity;
      }
    }

    this.saveState();
    return { ...order };
  }

  async getTrades(): Promise<TradeFill[]> {
    return this.state.trades.map((t) => ({ ...t }));
  }

  async getCashFlows(): Promise<CashFlowRecord[]> {
    return this.state.cashFlows.map((c) => ({ ...c }));
  }

  // Portfolio & Watchlist
  async getPositions(): Promise<PositionItem[]> {
    const items: PositionItem[] = [];
    let totalMvCny = 0;

    const rawList = Object.values(this.state.positions).map((p) => {
      const quote = this.stocks.get(p.symbol);
      const currentPrice = quote ? quote.price : p.avgCost;
      const prevClose = quote ? quote.prevClose : p.avgCost;
      const marketValue = roundMoney(currentPrice * p.quantity, 2);
      const costBasis = p.avgCost * p.quantity;
      const unrealizedPnl = roundMoney(marketValue - costBasis, 2);
      const unrealizedPnlPercent = costBasis > 0 ? roundMoney((unrealizedPnl / costBasis) * 100, 2) : 0;
      const todayPnl = roundMoney((currentPrice - prevClose) * p.quantity, 2);
      totalMvCny += marketValue * FX_RATES[p.currency];
      return {
        ...p,
        currentPrice,
        marketValue,
        unrealizedPnl,
        unrealizedPnlPercent,
        todayPnl,
      };
    });

    for (const r of rawList) {
      const mvCny = r.marketValue * FX_RATES[r.currency];
      items.push({
        ...r,
        weightPercent: totalMvCny > 0 ? roundMoney((mvCny / totalMvCny) * 100, 2) : 0,
      });
    }

    return items.sort((a, b) => b.marketValue * FX_RATES[b.currency] - a.marketValue * FX_RATES[a.currency]);
  }

  async getPortfolioSummary(): Promise<PortfolioSummary> {
    const positions = await this.getPositions();
    const accounts: Record<MarketType, MarketCashBalance> = {
      CN: {
        currency: 'CNY',
        market: 'CN',
        available: this.state.cash.CN.available,
        frozen: this.state.cash.CN.frozen,
        marketValue: 0,
        initialCapital: this.state.cash.CN.initialCapital,
      },
      US: {
        currency: 'USD',
        market: 'US',
        available: this.state.cash.US.available,
        frozen: this.state.cash.US.frozen,
        marketValue: 0,
        initialCapital: this.state.cash.US.initialCapital,
      },
      HK: {
        currency: 'HKD',
        market: 'HK',
        available: this.state.cash.HK.available,
        frozen: this.state.cash.HK.frozen,
        marketValue: 0,
        initialCapital: this.state.cash.HK.initialCapital,
      },
    };

    let todayPnlCny = 0;
    for (const p of positions) {
      accounts[p.market].marketValue = roundMoney(accounts[p.market].marketValue + p.marketValue, 2);
      todayPnlCny += p.todayPnl * FX_RATES[p.currency];
    }

    let totalCashCny = 0;
    let totalMarketValueCny = 0;
    let initialEquityCny = 0;

    (['CN', 'US', 'HK'] as MarketType[]).forEach((m) => {
      const acc = accounts[m];
      const rate = FX_RATES[acc.currency];
      totalCashCny += (acc.available + acc.frozen) * rate;
      totalMarketValueCny += acc.marketValue * rate;
      initialEquityCny += acc.initialCapital * rate;
    });

    totalCashCny = roundMoney(totalCashCny, 2);
    totalMarketValueCny = roundMoney(totalMarketValueCny, 2);
    initialEquityCny = roundMoney(initialEquityCny, 2);
    const totalEquityCny = roundMoney(totalCashCny + totalMarketValueCny, 2);
    const totalPnlCny = roundMoney(totalEquityCny - initialEquityCny, 2);
    const totalPnlPercent = initialEquityCny > 0 ? roundMoney((totalPnlCny / initialEquityCny) * 100, 2) : 0;
    todayPnlCny = roundMoney(todayPnlCny, 2);
    const prevEquity = totalEquityCny - todayPnlCny;
    const todayPnlPercent = prevEquity > 0 ? roundMoney((todayPnlCny / prevEquity) * 100, 2) : 0;

    return {
      baseCurrency: 'CNY',
      totalEquityCny,
      totalCashCny,
      totalMarketValueCny,
      initialEquityCny,
      totalPnlCny,
      totalPnlPercent,
      todayPnlCny,
      todayPnlPercent,
      accounts,
      updatedAt: new Date().toISOString(),
    };
  }

  async getEquityCurve(range: EquityRange, market: MarketType | 'ALL' = 'ALL'): Promise<EquityPoint[]> {
    const summary = await this.getPortfolioSummary();
    const daysMap: Record<EquityRange, number> = {
      '7D': 7,
      '1M': 30,
      '3M': 90,
      ALL: 120,
    };
    const days = daysMap[range];
    const points: EquityPoint[] = [];
    const acc = market !== 'ALL' ? summary.accounts[market] : null;
    const currentEq = acc ? roundMoney(acc.available + acc.frozen + acc.marketValue, 2) : summary.totalEquityCny;
    const baseEq = acc ? acc.initialCapital : summary.initialEquityCny;
    const targetReturnPct = acc
      ? baseEq > 0
        ? roundMoney(((currentEq - baseEq) / baseEq) * 100, 2)
        : 0
      : summary.totalPnlPercent;
    const now = Date.now();

    for (let i = 0; i < days; i++) {
      const d = new Date(now - (days - 1 - i) * 86400 * 1000);
      const dateStr = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const progress = i / Math.max(1, days - 1);
      const wave = Math.sin(i * 0.45) * 1.15 + Math.cos(i * 0.22) * 0.65;
      const pRet = i === days - 1 ? targetReturnPct : roundMoney(targetReturnPct * progress + wave * progress, 2);
      const bRet = roundMoney(progress * 2.1 + Math.sin(i * 0.35 + 1) * 0.85, 2);
      const val = i === days - 1 ? currentEq : roundMoney(baseEq * (1 + pRet / 100), 2);
      points.push({
        date: dateStr,
        portfolioValue: val,
        portfolioReturnPct: pRet,
        benchmarkReturnPct: bRet,
      });
    }
    return points;
  }

  async getWatchlist(): Promise<string[]> {
    return [...this.state.watchlist];
  }

  async addWatchlist(symbol: string): Promise<string[]> {
    if (!this.state.watchlist.includes(symbol)) {
      this.state.watchlist.unshift(symbol);
      this.saveState();
    }
    return [...this.state.watchlist];
  }

  async removeWatchlist(symbol: string): Promise<string[]> {
    this.state.watchlist = this.state.watchlist.filter((s) => s !== symbol);
    this.saveState();
    return [...this.state.watchlist];
  }

  // Real-time stream simulation (mimics /ws/quotes)
  connectStream(handlers: {
    onEvent: (ev: WsInboundEvent) => void;
    onStatusChange: (status: ConnectionStatus) => void;
  }): void {
    this.streamHandlers = handlers;
    handlers.onStatusChange('connected');

    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
    }

    this.tickTimer = window.setInterval(() => {
      this.emitSimulatedTicks();
    }, 1400);
  }

  private emitSimulatedTicks() {
    if (!this.streamHandlers) return;
    const now = new Date().toISOString();
    const allSymbols = Array.from(this.stocks.keys());

    // 每次随机扰动 5~7 只股票（优先包含被订阅的活跃标的）
    const activePool = Array.from(new Set([...this.subscribedSymbols, ...allSymbols.slice(0, 6)]));
    const pickCount = Math.min(activePool.length, 6);

    for (let i = 0; i < pickCount; i++) {
      const symbol = activePool[Math.floor(Math.random() * activePool.length)];
      const quote = this.stocks.get(symbol);
      if (!quote) continue;

      const stepPct = (Math.random() - 0.495) * 0.0038;
      let nextPrice = roundMoney(quote.price * (1 + stepPct), quote.market === 'HK' && quote.price < 10 ? 3 : 2);
      if (quote.priceLimitPct !== null) {
        const upper = roundMoney(quote.prevClose * (1 + quote.priceLimitPct / 100), 2);
        const lower = roundMoney(quote.prevClose * (1 - quote.priceLimitPct / 100), 2);
        nextPrice = Math.min(upper, Math.max(lower, nextPrice));
      }
      if (nextPrice <= 0) continue;

      const deltaVol = Math.round((quote.lotSize || 100) * (1 + Math.random() * 35));
      quote.price = nextPrice;
      quote.change = roundMoney(quote.price - quote.prevClose, 2);
      quote.changePercent = roundMoney((quote.change / quote.prevClose) * 100, 2);
      quote.high = Math.max(quote.high, quote.price);
      quote.low = Math.min(quote.low, quote.price);
      quote.volume += deltaVol;
      quote.turnover = roundMoney(quote.turnover + deltaVol * quote.price, 0);
      quote.updatedAt = now;

      this.streamHandlers.onEvent({
        type: 'quote',
        data: {
          symbol: quote.symbol,
          price: quote.price,
          change: quote.change,
          changePercent: quote.changePercent,
          high: quote.high,
          low: quote.low,
          volume: quote.volume,
          turnover: quote.turnover,
          updatedAt: now,
        },
      });

      this.checkLimitOrders(quote, now);
    }

    // 同步轻幅更新 1~2 个大盘指数
    const idx = this.indices[Math.floor(Math.random() * this.indices.length)];
    if (idx) {
      const prevBase = idx.price - idx.change;
      const move = idx.price * ((Math.random() - 0.495) * 0.0008);
      idx.price = roundMoney(idx.price + move, 2);
      idx.change = roundMoney(idx.price - prevBase, 2);
      idx.changePercent = roundMoney((idx.change / prevBase) * 100, 2);
      idx.updatedAt = now;
      this.streamHandlers.onEvent({
        type: 'index',
        data: {
          symbol: idx.symbol,
          price: idx.price,
          change: idx.change,
          changePercent: idx.changePercent,
          updatedAt: now,
        },
      });
    }
  }

  private checkLimitOrders(quote: StockQuote, now: string) {
    let changed = false;
    for (const order of this.state.orders) {
      if (order.status !== 'PENDING' || order.symbol !== quote.symbol) continue;
      const hitBuy = order.side === 'BUY' && quote.price <= order.price;
      const hitSell = order.side === 'SELL' && quote.price >= order.price;
      if (!hitBuy && !hitSell) continue;

      const fillPrice = order.side === 'BUY' ? Math.min(order.price, quote.price) : Math.max(order.price, quote.price);
      const actualFee = estimateOrderFee(quote.market, order.side, fillPrice, order.quantity);
      const frozenAmt = order.side === 'BUY' ? roundMoney(order.price * order.quantity + order.fee, 2) : 0;

      this.settleFilledOrder(quote, order.side, fillPrice, order.quantity, actualFee, order.id, now, frozenAmt);
      order.status = 'FILLED';
      order.filledPrice = fillPrice;
      order.filledQuantity = order.quantity;
      order.fee = actualFee;
      order.updatedAt = now;
      changed = true;

      this.streamHandlers?.onEvent({
        type: 'order_filled',
        data: {
          orderId: order.id,
          symbol: order.symbol,
          side: order.side,
          filledPrice: fillPrice,
          filledQuantity: order.quantity,
        },
      });
    }
    if (changed) {
      this.saveState();
    }
  }

  subscribe(symbols: string[]): void {
    for (const s of symbols) this.subscribedSymbols.add(s);
  }

  unsubscribe(symbols: string[]): void {
    for (const s of symbols) this.subscribedSymbols.delete(s);
  }

  disconnectStream(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.streamHandlers?.onStatusChange('disconnected');
  }
}
