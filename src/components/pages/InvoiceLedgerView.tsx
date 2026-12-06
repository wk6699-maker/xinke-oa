/**
 * 发票台账管理视图：懒加载 InvoiceLedger，供 App 装配层挂载。
 */
import { lazy } from 'react';
import { DeferredModule } from '../DeferredModule';
import type { InventoryData } from '../../types/inventory';
import type { BusinessInvoiceSource } from '../../services/businessInvoiceSources';
import type { OpenInvoiceCustomer } from '../InvoiceCustomerLink';

const InvoiceLedger = lazy(() => import('../InvoiceLedger').then(module => ({ default: module.InvoiceLedger })));

interface InvoiceLedgerViewProps {
  onOpenClient?: OpenInvoiceCustomer;
  onOpenSource?: (source: BusinessInvoiceSource, clientId?: string) => void;
  onAddClient?: (name: string, onCreated: (client: InventoryData['clients'][number]) => void, onClose: () => void) => void;
}

export function InvoiceLedgerView({ onOpenClient, onOpenSource, onAddClient }: InvoiceLedgerViewProps) {
  return (
    <DeferredModule name="发票台账管理">
      <InvoiceLedger onOpenClient={onOpenClient} onOpenSource={onOpenSource} onAddClient={onAddClient} />
    </DeferredModule>
  );
}
