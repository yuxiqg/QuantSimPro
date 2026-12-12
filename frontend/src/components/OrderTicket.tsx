import { AlertCircle, Info, Minus, Plus, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTerminalStore } from '../store/terminalView';
import type { OrderSide, OrderType, StockQuote } from '../types/domain';
import {
  CURRENCY_SYMBOL,
  estimateOrderFee,
  formatMoney,
  formatPrice,
  MARKET_META,
  roundMoney,
  validateOrderInput,
} from '../utils/finance';

export function OrderTicket({ quote }: { quote: StockQuote }) {
  const {
    portfolio,
    positions,
    selectedLimitPrice,
    setSelectedLimitPrice,
    submitOrder,
    historyMode,
    user,
    setAuthModalOpen,
  } = useTerminalStore();

  const [side, setSide] = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('LIMIT');
  const [priceInput, setPriceInput] = useState<string>(quote.price.toFixed(2));
  const [qtyInput, setQtyInput] = useState<string>(String(quote.lotSize));
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // 切换标的时重置价格与默认最小手数
  useEffect(() => {
    setPriceInput(quote.price.toFixed(quote.market === 'HK' && quote.price < 10 ? 3 : 2));
    setQtyInput(String(quote.lotSize));
    setSubmitError(null);
  }, [quote.symbol, quote.lotSize, quote.market]);

  // 点击五档盘口回填限价
  useEffect(() => {
    if (selectedLimitPrice !== null) {
      setOrderType('LIMIT');
      setPriceInput(selectedLimitPrice.toFixed(quote.market === 'HK' && selectedLimitPrice < 10 ? 3 : 2));
      setSelectedLimitPrice(null);
    }
  }, [selectedLimitPrice, quote.market, setSelectedLimitPrice]);

  const cashAccount = portfolio?.accounts[quote.market];
  const availableCash = cashAccount?.available ?? 0;
  const currentPos = positions.find((p) => p.symbol === quote.symbol);
  const totalShares = currentPos?.quantity ?? 0;
  const availableShares = currentPos?.availableQuantity ?? 0;

  const parsedPrice = Number(priceInput);
  const parsedQty = Number(qtyInput);
  const effectivePrice = orderType === 'MARKET' ? quote.price : Number.isFinite(parsedPrice) ? parsedPrice : 0;
  const validQty = Number.isInteger(parsedQty) && parsedQty > 0 ? parsedQty : 0;

  const estGross = roundMoney(effectivePrice * validQty, 2);
  const estFee = estimateOrderFee(quote.market, side, effectivePrice, validQty);
  const estTotal = side === 'BUY' ? roundMoney(estGross + estFee, 2) : Math.max(0, roundMoney(estGross - estFee, 2));

  const priceDecimals = quote.market === 'HK' && quote.price < 10 ? 3 : 2;
  const priceStep = quote.price >= 500 ? 0.5 : quote.price >= 50 ? 0.1 : quote.price < 1 ? 0.001 : 0.01;
  const deviationPct =
    orderType === 'LIMIT' && effectivePrice > 0 ? Math.abs((effectivePrice - quote.price) / quote.price) * 100 : 0;

  const validationError =
    historyMode && quote.status === 'CLOSED'
      ? '该时刻暂无成交，请推进时间或更换股票'
      : validateOrderInput({
          quote,
          side,
          orderType,
          price: effectivePrice,
          quantity: parsedQty,
          availableCash,
          availableShares,
        });

  const maxBuyShares = (() => {
    if (effectivePrice <= 0 || availableCash <= 0) return 0;
    const rawMax = Math.floor((availableCash * 0.9985) / effectivePrice);
    return Math.floor(rawMax / quote.lotSize) * quote.lotSize;
  })();

  const applyAllocation = (ratio: number) => {
    if (side === 'BUY') {
      const target = Math.floor((maxBuyShares * ratio) / quote.lotSize) * quote.lotSize;
      setQtyInput(String(Math.max(quote.lotSize, target)));
    } else {
      if (availableShares <= 0) {
        setQtyInput('0');
        return;
      }
      if (ratio >= 1) {
        setQtyInput(String(availableShares));
      } else {
        const target = Math.floor((availableShares * ratio) / quote.lotSize) * quote.lotSize;
        setQtyInput(String(Math.max(Math.min(quote.lotSize, availableShares), target)));
      }
    }
    setSubmitError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    if (validationError) {
      setSubmitError(validationError);
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      await submitOrder({
        symbol: quote.symbol,
        side,
        orderType,
        price: orderType === 'LIMIT' ? effectivePrice : undefined,
        quantity: validQty,
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '下单失败');
    } finally {
      setSubmitting(false);
    }
  };

  const meta = MARKET_META[quote.market];
  const isHistory = Boolean(historyMode);

  return (
    <div className="p-2.5 flex flex-col gap-2 flex-1">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold text-[var(--text-primary)]">委托下单</div>
        <span className="text-[10px] text-[var(--text-muted)]">{meta.tRule}</span>
      </div>

      {/* Buy / Sell Tabs */}
      <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => {
            setSide('BUY');
            setSubmitError(null);
          }}
          className={`py-1.5 rounded-md text-xs font-bold cursor-pointer transition-all ${
            side === 'BUY'
              ? 'bg-up-solid text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          买入 {quote.code}
        </button>
        <button
          type="button"
          onClick={() => {
            setSide('SELL');
            setSubmitError(null);
          }}
          className={`py-1.5 rounded-md text-xs font-bold cursor-pointer transition-all ${
            side === 'SELL'
              ? 'bg-down-solid text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          卖出 {quote.code}
        </button>
      </div>

      {/* Order Type Switch */}
      <div className="flex items-center gap-4 border-b border-[var(--border-subtle)] text-[11.5px]">
        <button
          type="button"
          onClick={() => setOrderType('LIMIT')}
          className={`pb-2 font-semibold border-b-2 transition-colors cursor-pointer -mb-px ${
            orderType === 'LIMIT'
              ? isHistory
                ? 'border-[var(--amber)] text-[var(--text-primary)]'
                : 'border-[var(--accent)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
          }`}
        >
          限价委托
        </button>
        <button
          type="button"
          onClick={() => setOrderType('MARKET')}
          className={`pb-2 font-semibold border-b-2 transition-colors cursor-pointer -mb-px ${
            orderType === 'MARKET'
              ? isHistory
                ? 'border-[var(--amber)] text-[var(--text-primary)]'
                : 'border-[var(--accent)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
          }`}
        >
          市价委托
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-2">
        {/* Price Input */}
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className="text-[var(--text-secondary)]">委托价格 ({CURRENCY_SYMBOL[quote.currency]})</span>
            {orderType === 'LIMIT' && (
              <button
                type="button"
                onClick={() => setPriceInput(quote.price.toFixed(priceDecimals))}
                className="text-[var(--accent)] hover:underline cursor-pointer"
              >
                跟随现价 {formatPrice(quote.price, quote.market)}
              </button>
            )}
          </div>

          {orderType === 'MARKET' ? (
            <div className="h-[34px] px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>{historyMode ? '按回放时刻收盘价成交' : '按当前最优市价即时成交'}</span>
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                ≈ {formatPrice(quote.price, quote.market)}
              </span>
            </div>
          ) : (
            <div className="flex items-center h-[34px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] focus-within:border-[var(--accent)] overflow-hidden">
              <button
                type="button"
                onClick={() =>
                  setPriceInput(
                    Math.max(
                      priceDecimals === 3 ? 0.001 : 0.01,
                      roundMoney(effectivePrice - priceStep, priceDecimals)
                    ).toFixed(priceDecimals)
                  )
                }
                className="h-full px-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <input
                type="number"
                step="any"
                value={priceInput}
                onChange={(e) => {
                  setPriceInput(e.target.value);
                  setSubmitError(null);
                }}
                className="flex-1 bg-transparent text-center font-mono-num text-xs font-bold text-[var(--text-primary)] outline-none min-w-0"
              />
              <button
                type="button"
                onClick={() => setPriceInput(roundMoney(effectivePrice + priceStep, priceDecimals).toFixed(priceDecimals))}
                className="h-full px-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {deviationPct >= 5 && (
            <div className="mt-1 flex items-center gap-1 text-[10px] text-amber-400">
              <Info className="w-3 h-3 shrink-0" />
              <span>委托价偏离最新价 {deviationPct.toFixed(1)}%，请注意核对</span>
            </div>
          )}
        </div>

        {/* Quantity Input */}
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className="text-[var(--text-secondary)]">委托数量 (股)</span>
            <span className="text-[var(--text-muted)] font-mono-num">
              {side === 'BUY'
                ? `最多可买 ${maxBuyShares.toLocaleString()} 股`
                : `可卖 ${availableShares.toLocaleString()} / 持仓 ${totalShares.toLocaleString()} 股`}
            </span>
          </div>

          <div className="flex items-center h-[34px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] focus-within:border-[var(--accent)] overflow-hidden">
            <button
              type="button"
              onClick={() => setQtyInput(String(Math.max(quote.lotSize, validQty - quote.lotSize)))}
              className="h-full px-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              type="number"
              step={1}
              min={1}
              value={qtyInput}
              onChange={(e) => {
                setQtyInput(e.target.value);
                setSubmitError(null);
              }}
              className="flex-1 bg-transparent text-center font-mono-num text-xs font-bold text-[var(--text-primary)] outline-none min-w-0"
            />
            <button
              type="button"
              onClick={() => setQtyInput(String(validQty + quote.lotSize))}
              className="h-full px-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Allocation Quick Buttons */}
          <div className="grid grid-cols-4 gap-1.5 mt-1.5">
            {[
              { label: '25%', ratio: 0.25 },
              { label: '50%', ratio: 0.5 },
              { label: '75%', ratio: 0.75 },
              { label: '全仓', ratio: 1 },
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                onClick={() => applyAllocation(btn.ratio)}
                className="py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] text-[10.5px] font-semibold text-[var(--text-secondary)] cursor-pointer transition-colors"
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Cost Summary */}
        <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2.5 py-2 space-y-1 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-muted)]">{meta.label}可用资金</span>
            <span className="font-mono-num font-bold text-[var(--text-primary)]">
              {formatMoney(availableCash, quote.currency)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-muted)]">预估交易额</span>
            <span className="font-mono-num text-[var(--text-secondary)]">
              {formatMoney(estGross, quote.currency)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-muted)]">预估佣金 / 税费</span>
            <span className="font-mono-num text-[var(--text-secondary)]">
              {formatMoney(estFee, quote.currency)}
            </span>
          </div>
          <div className="pt-1.5 mt-0.5 border-t border-[var(--border-subtle)] flex items-center justify-between font-bold">
            <span className="text-[var(--text-secondary)]">{side === 'BUY' ? '预计支出总额' : '预计净到账'}</span>
            <span className="font-mono-num text-xs text-[var(--text-primary)]">
              {formatMoney(estTotal, quote.currency)}
            </span>
          </div>
        </div>

        {quote.tPlus === 1 && side === 'BUY' && (
          <div className="flex items-start gap-1.5 text-[10.5px] text-[var(--text-muted)] leading-relaxed">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
            <span>A股执行 T+1 制度：今日买入成交的股份将在下一交易日解锁可卖。</span>
          </div>
        )}

        {(submitError || (parsedQty > 0 && validationError)) && (
          <div className="flex items-start gap-1.5 p-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-400 leading-snug">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{submitError || validationError}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || (Boolean(user) && Boolean(validationError))}
          className={`w-full h-9 rounded-lg font-bold text-xs text-white transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
            side === 'BUY' ? 'bg-up-solid hover:opacity-90' : 'bg-down-solid hover:opacity-90'
          }`}
        >
          {!user
            ? '登录后开始交易'
            : submitting
            ? '正在提交委托...'
            : `${side === 'BUY' ? '确认买入' : '确认卖出'} · ${quote.name}`}
        </button>
      </form>
    </div>
  );
}
