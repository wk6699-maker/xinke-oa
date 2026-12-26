import React, { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import PaymentModal from '../../src/components/PaymentModal';
import RecordModal from '../../src/components/RecordModal';
import { CostEditModal, type CostEditModalProps } from '../../src/components/modals/CostEditModal';
import type { RecordDraft } from '../../src/components/recordDraft';
import {
  SYNCING_LABEL,
  saveButtonBlocked,
  saveButtonLabel,
  saveFeedback,
} from '../../src/components/syncFeedback';
import { SYNC_MESSAGES, SYNC_SPIN_LIMIT_MS } from '../../src/hooks/useServerSync';

/**
 * 票 02「同步反馈补丁」：点保存立刻看到「正在同步」，失败文案给出下一步。
 *
 * 全仓没有 jsdom / @testing-library，所以这里分两层验证：
 * - 状态机（saveFeedback / saveButtonLabel / saveButtonBlocked）直接驱动三个阶段；
 * - 两个弹窗用静态渲染，验证真实按钮上确实落了「正在同步」与 disabled。
 * 「点下去立刻可见」的时延由 232 上的实测负责，不在单测里量。
 */

/** 从静态 markup 里切出含指定文案的那个 <button> 片段。 */
function buttonWith(html: string, label: string): string {
  const button = html
    .split('<button')
    .slice(1)
    .map((fragment) => `<button${fragment.split('</button>')[0]}</button>`)
    .find((fragment) => fragment.includes(label));
  if (!button) throw new Error(`没有找到文案为「${label}」的按钮`);
  return button;
}

const renderPayment = (overrides: Partial<React.ComponentProps<typeof PaymentModal>> = {}) =>
  renderToStaticMarkup(
    React.createElement(PaymentModal, {
      paymentModal: true,
      paymentSaveUnconfirmed: { current: false },
      legacyPaymentPending: { current: false },
      selected: undefined,
      editingPaymentId: null,
      formPayment: {
        docId: '',
        paymentDate: '',
        expectedPaymentDate: '',
        method: '',
        amount: '',
        note: '',
      },
      setFormPayment: () => {},
      selectedRecords: [],
      paidFor: () => 0,
      payments: [],
      receiptAccounts: null,
      receiptSplits: [],
      setReceiptSplits: () => {},
      receiptAccountError: '',
      paymentError: '',
      paymentSaving: false,
      receiptRecoveryPending: false,
      canEditPaymentRecord: true,
      canCreatePayment: true,
      paymentAttachmentInput: createRef<HTMLInputElement>(),
      savedPaymentAttachments: [],
      pendingPaymentAttachments: [],
      onAttachmentsChange: () => {},
      onRemoveSavedAttachment: () => {},
      onRemovePendingAttachment: () => {},
      onKeepServerSavedPayment: () => {},
      onClose: () => {},
      onSave: () => {},
      ...overrides,
    } as React.ComponentProps<typeof PaymentModal>),
  );

const costProps: CostEditModalProps = {
  costModal: 'new',
  selected: undefined,
  formCost: {
    invoiceStatus: 'notRequired',
    invoiceSupplierId: '',
    docId: '',
    supplier: '',
    reimburser: '',
    costType: '',
    amount: '0',
    paymentStatus: 'unpaid',
    note: '',
    createdAt: '2026-12-08',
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

const renderCost = (overrides: Partial<CostEditModalProps> = {}) =>
  renderToStaticMarkup(React.createElement(CostEditModal, { ...costProps, ...overrides }));

/** 费用明细弹窗的空草稿（票 01 把输入下沉到弹窗自己持有，父层只给初始快照）。 */
const recordSeed: RecordDraft = {
  invoiceStatus: 'notRequired',
  start: '',
  end: '',
  recordDate: '2026-12-09',
  fee: '0',
  paid: '0',
  paymentDate: '',
  method: '',
  feeType: '',
  employee: '',
  projectName: '',
  note: '',
};

const renderRecord = (overrides: Partial<React.ComponentProps<typeof RecordModal>> = {}) =>
  renderToStaticMarkup(
    React.createElement(RecordModal, {
      recordModal: 'new',
      selected: undefined,
      initialDraft: recordSeed,
      records: [],
      feeTypes: [],
      employees: [],
      recordDateInput: createRef<HTMLInputElement>(),
      recordPaymentDateInput: createRef<HTMLInputElement>(),
      recordAttachmentInput: createRef<HTMLInputElement>(),
      savedAttachments: [],
      pendingAttachments: [],
      onAttachmentsChange: () => {},
      onRemoveSavedAttachment: () => {},
      onRemovePendingAttachment: () => {},
      recordSaving: false,
      canCreateFee: true,
      canEditFee: true,
      onClose: () => {},
      onSubmit: () => {},
      ...overrides,
    } as React.ComponentProps<typeof RecordModal>),
  );

it('空闲 → 同步中 → 失败 → 空闲，四段投影各自只表达一件事', () => {
  const idle = saveFeedback(false, '');
  expect(idle).toEqual({ phase: 'idle', message: '' });
  expect(saveButtonBlocked(idle)).toBe(false);
  expect(saveButtonLabel(idle, '保存回款')).toBe('保存回款');

  const syncing = saveFeedback(true, '');
  expect(syncing.phase).toBe('syncing');
  expect(saveButtonBlocked(syncing)).toBe(true);
  expect(saveButtonLabel(syncing, '保存回款')).toBe(SYNCING_LABEL);

  const failed = saveFeedback(false, SYNC_MESSAGES.spinTimeout);
  expect(failed.phase).toBe('failed');
  expect(failed.message).toBe(SYNC_MESSAGES.spinTimeout);
  expect(saveButtonBlocked(failed)).toBe(false);
  expect(saveButtonLabel(failed, '保存回款')).toBe('保存回款');

  expect(saveFeedback(false, '')).toEqual(idle);
});

it('重试时上一轮的错误不再压住按钮：saving 优先于 error', () => {
  const retrying = saveFeedback(true, SYNC_MESSAGES.spinTimeout);
  expect(retrying).toEqual({ phase: 'syncing', message: '' });
  expect(saveButtonLabel(retrying, '保存回款')).toBe(SYNCING_LABEL);
  expect(saveButtonBlocked(retrying)).toBe(true);
});

it('同步中 PaymentModal 的主按钮显示「正在同步」并禁用，取消键一并禁用', () => {
  const html = renderPayment({ paymentSaving: true });
  const save = buttonWith(html, SYNCING_LABEL);
  expect(save).toContain('disabled=""');
  expect(save).toContain('primary-btn');
  expect(buttonWith(html, '取消')).toContain('disabled=""');
  expect(html).not.toContain('正在保存');
});

it('修改成本费用弹窗不渲染付款记录行，只保留「登记成本付款」按钮', () => {
  // 用户反馈：按钮下方还列着「付款记录：日期 · 金额 · 操作人 已入账」的行，要求去掉。
  // 成本对象带着付款记录时，弹窗里不能再出现这些行；按钮本身要留着。
  const cost = {
    id: 'cost-1',
    docId: 'doc-1',
    clientId: 'client-1',
    supplier: '上下游',
    amount: 5000,
    paymentStatus: 'unpaid' as const,
    paymentRecords: [
      { id: 'record-1', costIds: ['cost-1'], supplier: '上下游', amount: 100, totalAmount: 100, paymentDate: '2026-12-22', createdAt: '2026-12-22T10:00:00.000Z', operatorId: 'u1', operatorName: '王科', attachments: [], paymentReview: { status: 'verified' as const, version: 0, accountId: 'acct-1', rejectionReason: '' } },
      { id: 'record-2', costIds: ['cost-1'], supplier: '上下游', amount: 1, totalAmount: 1, paymentDate: '2026-12-22', createdAt: '2026-12-22T11:00:00.000Z', operatorId: 'u1', operatorName: '王科', attachments: [], paymentReview: { status: 'pending' as const, version: 1, accountId: '', rejectionReason: '' } },
    ],
    note: '',
    createdAt: '2026-12-22',
  };
  const html = renderCost({ costModal: cost, canCreateCostPayment: true, formCost: { ...costProps.formCost, amount: '5000', paymentStatus: 'unpaid' } });
  expect(html).not.toContain('付款记录：');
  expect(html).not.toContain('已入账');
  expect(html).not.toContain('待补录');
  expect(html).not.toContain('unpaid-cost-payment-record');
  expect(buttonWith(html, '登记成本付款')).toContain('登记成本付款');
  // 票 30：入口靠右显示，外层容器带 cost-edit-payment-actions（flex-end 由样式负责）。
  expect(html).toContain('class="full cost-edit-payment-actions"');
});

it('同步中 CostEditModal 的主按钮显示「正在同步」并禁用', () => {
  const html = renderCost({ costSaving: true });
  const save = buttonWith(html, SYNCING_LABEL);
  expect(save).toContain('disabled=""');
  expect(save).toContain('primary-btn');
  expect(html).not.toContain('正在保存');
});

it('同步中 RecordModal 的主按钮显示「正在同步」并禁用，取消键一并禁用', () => {
  // 票 #15：费用明细是最常走的录入路径，却是唯一没接上票 02 的弹窗 ——
  // 点保存后按钮一直写着「保存费用明细」，用户看不出请求在飞，于是反复点。
  const html = renderRecord({ recordSaving: true });
  const save = buttonWith(html, SYNCING_LABEL);
  expect(save).toContain('disabled=""');
  expect(save).toContain('primary-btn');
  expect(buttonWith(html, '取消')).toContain('disabled=""');
  expect(html).not.toContain('正在保存');
  expect(html).not.toContain('保存费用明细');
});

it('空闲时 RecordModal 的按钮回到「保存费用明细」且可用', () => {
  const html = renderRecord({ recordSaving: false });
  const save = buttonWith(html, '保存费用明细');
  expect(save).not.toContain('disabled=""');
  expect(save).not.toContain(SYNCING_LABEL);
});

it('失败后按钮恢复可用，并保留空闲文案', () => {
  const html = renderPayment({ paymentSaving: false, paymentError: SYNC_MESSAGES.spinTimeout });
  expect(html).toContain(SYNC_MESSAGES.spinTimeout);
  const save = buttonWith(html, '添加回款');
  expect(save).not.toContain('disabled=""');
  expect(save).not.toContain(SYNCING_LABEL);
});

it('三条阻塞文案都给下一步动作，不再出现「请稍后重试」', () => {
  const messages = Object.values(SYNC_MESSAGES);
  expect(messages).toHaveLength(3);
  for (const message of messages) {
    expect(message).not.toContain('请稍后重试');
    expect(message).toMatch(/请(等|刷新)/);
  }
  expect(SYNC_MESSAGES.busy).toContain('再点保存');
  expect(SYNC_MESSAGES.notLoaded).toContain('刷新页面');
  expect(SYNC_MESSAGES.spinTimeout).toContain('秒后再点保存');
});

it('自旋上限与文案里的秒数同源，改一处不会让说法和实现对不上', () => {
  expect(SYNC_SPIN_LIMIT_MS).toBe(20000);
  expect(SYNC_MESSAGES.spinTimeout).toContain(String(SYNC_SPIN_LIMIT_MS / 1000));
  expect(SYNC_MESSAGES.spinTimeout).toContain('20 秒');
});

it('文案不把 20 秒归因给服务端超时，只写用户该做什么', () => {
  // 20 秒是 src/hooks/useServerSync.ts 里纯前端的自旋上限，不是服务端超时：
  // Node 的 requestTimeout 只管收请求头与请求体，不管 handler 处理时长；
  // 232 上 nginx 实测 proxy_read_timeout 是 120s 而不是 60s。
  // 文案里一旦写「服务端超时」，用户与后来维护者都会照着错误的前提去查。
  const forbidden = ['服务端', '服务器', '超时', 'nginx', 'requestTimeout', 'proxy_read_timeout'];
  for (const [key, message] of Object.entries(SYNC_MESSAGES)) {
    for (const word of forbidden) {
      expect(message, `SYNC_MESSAGES.${key} 不应出现归因词「${word}」`).not.toContain(word);
    }
  }
});
