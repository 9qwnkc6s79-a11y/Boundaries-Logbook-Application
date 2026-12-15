import React from 'react';
import { UserRole, type ToastSalesData, type User } from '../types';
import Layout from './Layout';
import StaffDashboard from './StaffDashboard';
import WeeklyReport from './WeeklyReport';
import { useHideSales } from '../utils/hideSalesContext';
import { formatLaborPercent, formatSalesAmount, formatSignedCash } from '../utils/hideSales';

const MOCK_SALES: ToastSalesData = {
  startDate: '2026-12-15',
  endDate: '2026-12-15',
  totalSales: 18432.55,
  totalOrders: 142,
  averageCheck: 12.98,
  totalTips: 0,
  averageTurnTime: 3.4,
  paymentMethods: {},
  hourlySales: {},
  lastUpdated: '2026-12-15T12:00:00.000Z',
};

const user: User = {
  id: 'fixture-user',
  name: 'Demo Lead',
  email: 'demo@example.com',
  role: UserRole.MANAGER,
  storeId: 'store-elm',
};

/**
 * Local-only page (?hideSalesFixture=1) so the header, dashboard, and the
 * shared sales formatter can be checked with fake numbers. Not included in
 * production builds (gated on import.meta.env.DEV).
 */
const HideSalesFixture: React.FC = () => {
  const { hidden } = useHideSales();
  const net = formatSalesAmount(MOCK_SALES.totalSales, hidden, 'whole');
  const avg = formatSalesAmount(MOCK_SALES.averageCheck, hidden, 'cents');
  const cash = formatSalesAmount(842.15, hidden, 'cents');
  const mtd = formatSalesAmount(45678.9, hidden, 'currency');
  const labor = formatLaborPercent(24.6, hidden);
  const variance = formatSignedCash(-15.25, hidden);
  const weekNet = formatSalesAmount(MOCK_SALES.totalSales, hidden, 'cents');

  return (
    <Layout
      user={user}
      activeTab="dashboard"
      onTabChange={() => {}}
      onLogout={() => {}}
      stores={[{ id: 'store-elm', name: 'Boundaries Little Elm' }, { id: 'store-prosper', name: 'Boundaries Prosper' }]}
      currentStoreId="store-elm"
      onStoreChange={() => {}}
      manual={[]}
      recipes={[]}
      version="fixture"
      toastSales={MOCK_SALES}
      toastClockedIn={[]}
      salesComparison={{ salesDiff: 100, salesPercent: 8.2, ordersDiff: 4, ordersPercent: 3 }}
      org={{ id: 'org', name: 'BREWSHIFT', primaryColor: '#0F2B3C', accentColor: '#B87333', stores: [], createdAt: '' }}
    >
      <div className="max-w-3xl space-y-6">
        <p className="text-[10px] font-black uppercase tracking-widest text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
          Fixture only. These figures are fake (not Toast). Eye icon hides them. Orders and turn time stay visible.
        </p>

        <div id="staff-sales">
          <StaffDashboard
            currentUser={user}
            allUsers={[user]}
            submissions={[]}
            templates={[]}
            progress={[]}
            curriculum={[]}
            toastSales={MOCK_SALES}
            toastClockedIn={[]}
          />
        </div>

        <section id="manager-sales" className="bg-white p-4 md:p-6 rounded-xl border border-neutral-100 shadow-sm space-y-3">
          <h2 className="text-sm font-black text-[#0F2B3C] uppercase tracking-tight">Manager Hub sales surfaces</h2>
          <p className="text-2xl font-black text-green-600">{net}</p>
          <p className="text-sm font-bold text-neutral-600">{MOCK_SALES.totalOrders} orders · avg {avg}</p>
          <p className="text-sm font-bold text-neutral-700">Expected deposit {cash}</p>
          <p className="text-sm font-bold text-neutral-700">Variance {variance}</p>
          <p className="text-sm font-bold text-neutral-700">MTD sales {mtd}</p>
          <p className="text-sm font-bold text-neutral-700">MTD labor % {labor}</p>
          <p className="text-sm font-bold text-neutral-500">Turn time {MOCK_SALES.averageTurnTime.toFixed(1)} min</p>
        </section>

        <section id="weekly-sales" className="space-y-3">
          <WeeklyReport
            currentStoreId="store-elm"
            storeName="Little Elm"
            submissions={[]}
            templates={[]}
            allUsers={[user]}
          />
          <p className="text-xs font-bold text-neutral-500">
            CSV net sales cell: {weekNet}. Orders cell stays {MOCK_SALES.totalOrders}.
          </p>
        </section>
      </div>
    </Layout>
  );
};

export default HideSalesFixture;
