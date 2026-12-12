import { createContext, useContext } from 'react';
import { useTerminalStore as useLive, type TerminalState } from './useTerminalStore';
import { getDataClient, type IDataClient } from '../services/dataClient';
import type { MarketType } from '../types/domain';
export type { NavTab, TradingMode } from './useTerminalStore';

type View = TerminalState & {
  historyMode?: boolean;
  loadHistoryPage?: (market?: MarketType | 'ALL') => Promise<void>;
  directory: Pick<IDataClient, 'searchStocks' | 'getCatalog'>;
};

export const HistoricalTerminal = createContext<View | null>(null);

export function useTerminalStore(): View {
  const history = useContext(HistoricalTerminal);
  const live = useLive();
  return history ?? { ...live, historyMode: false, directory: getDataClient() };
}
