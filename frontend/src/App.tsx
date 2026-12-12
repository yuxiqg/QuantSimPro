import { useEffect, useState } from 'react';
import { AuthModal, ConfirmResetModal } from './components/AuthModal';
import { MarketTickerBar } from './components/MarketTickerBar';
import { SearchModal } from './components/SearchModal';
import { ToastContainer } from './components/ToastContainer';
import { TopBar } from './components/TopBar';
import { MarketsPage } from './pages/MarketsPage';
import { OrdersPage } from './pages/OrdersPage';
import { PortfolioPage } from './pages/PortfolioPage';
import { TradePage } from './pages/TradePage';
import { HistoryPage } from './pages/HistoryPage';
import { DepositModal } from './components/Funding';
import { useTerminalStore } from './store/useTerminalStore';

import { useTerminalStore as useView } from './store/terminalView';
import type { ReactNode } from 'react';

export default function App() {
  const { tradingMode, bootstrap, user } = useTerminalStore();
  useEffect(() => { void bootstrap(); }, [bootstrap]);
  return <>
    {tradingMode === 'history' && user
      ? <HistoryPage key={user.id}>{bar => <Terminal bar={bar}/>}</HistoryPage>
      : <Terminal/>}
    <AuthModal />
    <ToastContainer />
  </>;
}

function Terminal({bar}: {bar?:ReactNode}) {
  const { activeTab, resetAccount, user, historyMode } = useView();
  const [depositOpen, setDepositOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  return <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
    <TopBar onDeposit={() => setDepositOpen(true)} onRequestReset={() => setResetOpen(true)} />
    {bar ?? <MarketTickerBar/>}
    <main className="flex-1 flex flex-col">
      {activeTab === 'trade' && <TradePage />}
      {activeTab === 'markets' && <MarketsPage />}
      {activeTab === 'portfolio' && (
        <PortfolioPage
          onRequestReset={() => setResetOpen(true)}
          onDeposit={() => setDepositOpen(true)}
        />
      )}
      {activeTab === 'orders' && <OrdersPage />}
    </main>
    <SearchModal />
    {depositOpen && user && <DepositModal close={() => setDepositOpen(false)} />}
    <ConfirmResetModal historical={!!historyMode} open={resetOpen} onClose={() => setResetOpen(false)} onConfirm={resetAccount} />
  </div>;
}
