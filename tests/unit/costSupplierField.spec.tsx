import React, { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CostEditModal, type CostEditModalProps } from '../../src/components/modals/CostEditModal';
import { CostSupplierField } from '../../src/components/CostSupplierField';
import { AddSupplierModal } from '../../src/components/AddSupplierModal';

/**
 * 添加成本费用弹窗的上下游字段：输入框筛选、选中后下方显示上下游信息、
 * 输入未匹配名称时字段后出现 + 按钮，点击弹出「添加上下游」表单（名称、联系人、电话）。
 */

const baseProps: CostEditModalProps = {
  costModal: 'new',
  selected: undefined,
  formCost: {
    invoiceStatus: 'notRequired',
    invoiceSupplierId: '',
    clientId: 'client-1',
    docId: '',
    supplier: '',
    reimburser: '',
    costType: '',
    amount: '0',
    paymentStatus: 'unpaid',
    note: '',
    createdAt: '2026-12-29',
  },
  setFormCost: () => {},
  selectedRecords: [],
  suppliers: [],
  reimbursers: [],
  costTypes: [],
  receiptAccounts: null,
  costAccountId: '',
  setCostAccountId: () => {},
  receiptAccountError: '',
  costAttachmentInput: createRef<HTMLInputElement>(),
  savedCostAttachments: [],
  pendingCostAttachments: [],
  handleCostAttachments: () => {},
  removeSavedCostAttachment: () => {},
  removePendingCostAttachment: () => {},
  canCreateCostPayment: false,
  setDirectCostPaymentId: () => {},
  closeCostModal: () => {},
  costSaving: false,
  costSaveRequest: { current: null },
  saveCost: () => {},
  rejectedCostPayment: undefined,
  canEditCostPayment: true,
  canCreateCost: true,
  canEditCost: true,
};

const render = (overrides: Partial<CostEditModalProps> = {}) =>
  renderToStaticMarkup(<CostEditModal {...baseProps} {...overrides} />);

it('上下游字段是输入框而不是下拉选择', () => {
  const html = render({ suppliers: ['甲上下游'] });
  expect(html).toContain('role="combobox"');
  expect(html).toContain('aria-label="上下游"');
  expect(html).not.toContain('<option value="">请选择上下游</option>');
  expect(html).toContain('placeholder="请选择或输入上下游"');
});

it('弹窗第一行三列依次是上下游、上下游发票要求、报销人', () => {
  const html = render({ suppliers: ['甲上下游'], reimbursers: ['张三'], costTypes: ['服务费'] });
  expect(html).toContain('class="cost-party-fields"');
  const party = html.slice(html.indexOf('cost-party-fields'), html.indexOf('cost-type-field'));
  expect(party).toContain('aria-label="上下游"');
  expect(party).toContain('上下游发票要求');
  expect(party).toContain('aria-label="报销人"');
  const order = ['aria-label="上下游"', '上下游发票要求', 'aria-label="报销人"'].map(token => party.indexOf(token));
  expect(order[0]).toBeGreaterThan(-1);
  expect(order[1]).toBeGreaterThan(order[0]);
  expect(order[2]).toBeGreaterThan(order[1]);
});

it('已选上下游时在下方显示上下游信息', () => {
  const html = renderToStaticMarkup(
    <CostSupplierField
      value="甲上下游"
      onChange={() => {}}
      suppliers={['甲上下游']}
      supplierDetails={{ 甲上下游: { contact: '张三', phone: '13800000000' } }}
      canAdd
      onAddSupplier={async () => true}
    />,
  );
  expect(html).toContain('aria-label="上下游信息"');
  expect(html).toContain('联系人：张三');
  expect(html).toContain('电话：13800000000');
  expect(html).not.toContain('新增上下游');
});

it('已选上下游但没有联系方式时显示占位信息', () => {
  const html = renderToStaticMarkup(
    <CostSupplierField value="甲上下游" onChange={() => {}} suppliers={['甲上下游']} canAdd onAddSupplier={async () => true} />,
  );
  expect(html).toContain('暂无联系人、电话信息');
});

it('未选上下游时不显示 + 与信息条', () => {
  const html = renderToStaticMarkup(
    <CostSupplierField value="" onChange={() => {}} suppliers={['甲上下游']} canAdd onAddSupplier={async () => true} />,
  );
  expect(html).not.toContain('新增上下游');
  expect(html).not.toContain('上下游信息');
});

it('没有新增权限时不提供 + 按钮', () => {
  const html = renderToStaticMarkup(
    <CostSupplierField value="新上下游" onChange={() => {}} suppliers={[]} canAdd={false} onAddSupplier={async () => true} />,
  );
  expect(html).not.toContain('新增上下游');
});

it('添加上下游弹窗包含名称、联系人、联系电话三个输入', () => {
  const html = renderToStaticMarkup(
    <AddSupplierModal initialName="新上下游" onClose={() => {}} onSubmit={async () => true} />,
  );
  expect(html).toContain('添加上下游');
  expect(html).toContain('placeholder="请输入上下游名称"');
  expect(html).toContain('placeholder="请输入联系人"');
  expect(html).toContain('placeholder="请输入联系电话"');
  expect(html).toContain('value="新上下游"');
  expect(html).toContain('>保存</button>');
});
