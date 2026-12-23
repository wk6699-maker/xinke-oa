/**
 * 进销存视图：懒加载 InventoryPanel，供 App 装配层挂载。
 */
import { lazy } from 'react';
import { DeferredModule } from '../DeferredModule';
import type { SettlementJump } from '../SupplierSettlementDetails';
import type { InventoryData } from '../../types/inventory';

const InventoryPanel = lazy(() => import('../InventoryPanel').then(module => ({ default: module.InventoryPanel })));

interface InventoryViewProps {
  incomingSettlementJump?: SettlementJump | null;
  onSettlementJumpConsumed?: () => void;
  onCustomerRefund?: (id: string) => void;
  employees: string[];
  onFinancialSettlement?: (kind: 'purchase' | 'supplierReturn') => void;
  onAddClient?: (name: string, onCreated: (client: InventoryData['clients'][number]) => void, onClose: () => void) => void;
  canCreateCostPayment?: boolean;
  canEditCostPayment?: boolean;
  canDeleteCostPayment?: boolean;
  onPayCosts?: (command: import('../../types/costPayment').CostPaymentCommand) => Promise<unknown>;
  directCostPaymentId?: string | null;
  onDirectCostPayment?: (costId: string, paymentId?: string) => void;
  sourceId?: string;
  sourceAsList?: boolean;
  view: string;
  onViewChange: (view: string) => void;
  onChanged: () => void;
  onClient: (clientId: string, docId: string) => void;
}

export function InventoryView(props: InventoryViewProps) {
  return (
    <DeferredModule name="进销存管理">
      <InventoryPanel {...props} />
    </DeferredModule>
  );
}
