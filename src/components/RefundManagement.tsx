/**
 * 退款管理板块：原「客户退款管理」与「供应商退款管理」两个财务组平级入口合并成一个板块。
 * 外壳照资金账户管理那套（`.inventory-page` → `.financial-record-panel` → `.supplier-accounting-header`
 * → `.funds-tabs-row`），两个页签各自承载原页面主体；页签按权限显隐，页签选择交给导航快照。
 */
import { useMemo, useState, type ComponentProps } from 'react';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { boardHeaderToolbarContext } from './boardHeaderToolbar';
import { CustomerRefundsView } from './pages/CustomerRefundsView';
import { InventoryView } from './pages/InventoryView';
import './FundsAccounts.css';

export type RefundTab = 'customer' | 'supplier';

type InventoryEmbedProps = Omit<ComponentProps<typeof InventoryView>, 'view' | 'sourceId' | 'onChanged'>;

export interface RefundManagementProps extends InventoryEmbedProps {
  tab: RefundTab;
  onTabChange: (tab: RefundTab) => void;
  canViewCustomerRefunds: boolean;
  canViewSupplierRefunds: boolean;
  sourceId?: string;
  onChanged: () => void;
}

interface RefundTabDefinition {
  key: RefundTab;
  label: string;
  visible: boolean;
}

export function RefundManagement({
  tab,
  onTabChange,
  canViewCustomerRefunds,
  canViewSupplierRefunds,
  sourceId,
  onChanged,
  ...inventoryProps
}: RefundManagementProps) {
  // 页签状态走页面快照：刷新或前进后退回到同一页签；快照恢复只切页签，不重置主体数据。
  useNavigationSnapshot('refund-management', { tab: [tab, onTabChange] });
  const tabs: RefundTabDefinition[] = [
    { key: 'supplier', label: '供应商退款管理', visible: canViewSupplierRefunds },
    { key: 'customer', label: '客户退款管理', visible: canViewCustomerRefunds },
  ];
  const visibleTabs = tabs.filter((entry) => entry.visible);
  // 当前页签没有权限时收敛到第一个可见页签，不把页面留在空白面板上。
  const activeTab = visibleTabs.some((entry) => entry.key === tab) ? tab : visibleTabs[0]?.key;
  // 卡片头签行的工具条槽位：只有活跃页签拿得到，隐藏页签的工具条不渲染。
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const customerToolbar = useMemo(
    () => ({ slot: activeTab === 'customer' ? toolbarSlot : null, embedded: true }),
    [activeTab, toolbarSlot],
  );
  const supplierToolbar = useMemo(
    () => ({ slot: activeTab === 'supplier' ? toolbarSlot : null, embedded: true }),
    [activeTab, toolbarSlot],
  );
  if (!activeTab) return null;
  return (
    <section className="inventory-page" aria-label="退款管理">
      <section className="financial-record-panel">
        <div className="supplier-accounting-header">
          <h3>退款管理</h3>
          <div className="board-header-toolbar" ref={setToolbarSlot} aria-label="退款管理工具栏" />
        </div>
        <div className="funds-tabs-row">
          <div role="tablist" aria-label="退款管理页面" className="funds-page-tabs">
            {visibleTabs.map((entry) => (
              <button
                key={entry.key}
                type="button"
                id={`refund-tab-${entry.key}`}
                role="tab"
                aria-selected={activeTab === entry.key}
                aria-controls={`refund-panel-${entry.key}`}
                onClick={() => onTabChange(entry.key)}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>
        {canViewCustomerRefunds && (
          <boardHeaderToolbarContext.Provider value={customerToolbar}>
            <div
              role="tabpanel"
              id="refund-panel-customer"
              aria-labelledby="refund-tab-customer"
              hidden={activeTab !== 'customer'}
            >
              <CustomerRefundsView sourceId={sourceId} onChanged={onChanged} />
            </div>
          </boardHeaderToolbarContext.Provider>
        )}
        {canViewSupplierRefunds && (
          <boardHeaderToolbarContext.Provider value={supplierToolbar}>
            <div
              role="tabpanel"
              id="refund-panel-supplier"
              aria-labelledby="refund-tab-supplier"
              hidden={activeTab !== 'supplier'}
            >
              <InventoryView {...inventoryProps} view="financialReturns" sourceId={sourceId} onChanged={onChanged} />
            </div>
          </boardHeaderToolbarContext.Provider>
        )}
      </section>
    </section>
  );
}
