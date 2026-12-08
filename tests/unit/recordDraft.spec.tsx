import React, { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import RecordModal from '../../src/components/RecordModal';
import { recordDraftReducer, type RecordDraft } from '../../src/components/recordDraft';
import type { Client } from '../../src/types/domain';

/**
 * 票 01「受控输入下沉」：费用明细弹窗的输入状态由弹窗自己持有。
 *
 * 全仓没有 jsdom / @testing-library，本文件不用 DOM 环境：
 * - 状态机（recordDraftReducer）用连续按键直接驱动，验证「打字只改弹窗自己的草稿」；
 * - 结构性用静态渲染验证弹窗按父层给的一次性快照渲染输入值。
 * 真实重渲染开销由 232 上的探针度量，不进单测。
 */

/** 父层交给弹窗的初始快照，字段与 useRecordDomain 里 formRecord 的初始形状一致。 */
const seed: RecordDraft = {
  invoiceStatus: 'notRequired',
  start: '',
  end: '',
  recordDate: '2026-12-08',
  fee: '0',
  paid: '0',
  paymentDate: '',
  method: '',
  feeType: '',
  employee: '',
  projectName: '',
  note: '',
};

const typedNote = '客户要求分两期开票，第一期覆盖实施费用与培训支出，第二期覆盖运维服务费用以及结算差旅支出，请按此口径录入信息';

it('连续 54 次按键只在弹窗自己的草稿里累积，父层快照不被写回', () => {
  expect([...typedNote]).toHaveLength(54);
  let draft = seed;
  for (const character of typedNote) {
    draft = recordDraftReducer(draft, { type: 'patch', patch: { note: draft.note + character } });
  }
  expect(draft.note).toBe(typedNote);
  expect(seed.note).toBe('');
  expect(draft).not.toBe(seed);
});

it('提交时交出去的是一整份草稿：字段集合与父层快照一致，值逐项等于用户输入', () => {
  const edits: Partial<RecordDraft>[] = [
    { invoiceStatus: 'required' },
    { recordDate: '2026-12-01' },
    { start: '2026-12-01' },
    { end: '2026-12-31' },
    { feeType: '服务费' },
    { employee: '张三' },
    { fee: '12000' },
    { paid: '0' },
    { paymentDate: '2026-12-20' },
    { method: '银行转账' },
    { projectName: '一期实施' },
    { note: typedNote },
  ];
  const draft = edits.reduce<RecordDraft>(
    (current, patch) => recordDraftReducer(current, { type: 'patch', patch }),
    seed,
  );
  expect(Object.keys(draft)).toEqual(Object.keys(seed));
  expect(draft).toEqual({
    invoiceStatus: 'required',
    start: '2026-12-01',
    end: '2026-12-31',
    recordDate: '2026-12-01',
    fee: '12000',
    paid: '0',
    paymentDate: '2026-12-20',
    method: '银行转账',
    feeType: '服务费',
    employee: '张三',
    projectName: '一期实施',
    note: typedNote,
  });
  // 草稿是独立对象：父层快照不会因为弹窗里的编辑被改动。
  expect(seed).toEqual({
    invoiceStatus: 'notRequired',
    start: '',
    end: '',
    recordDate: '2026-12-08',
    fee: '0',
    paid: '0',
    paymentDate: '',
    method: '',
    feeType: '',
    employee: '',
    projectName: '',
    note: '',
  });
});

it('弹窗用父层给的一次性快照渲染输入值，父层只交出快照与提交回调', () => {
  const html = renderToStaticMarkup(
    <RecordModal
      recordModal="new"
      selected={{ id: 'client', company: '测试公司' } as Client}
      initialDraft={{ ...seed, feeType: '服务费', note: typedNote }}
      records={[]}
      feeTypes={['服务费']}
      employees={['张三']}
      recordDateInput={createRef<HTMLInputElement>()}
      recordPaymentDateInput={createRef<HTMLInputElement>()}
      recordAttachmentInput={createRef<HTMLInputElement>()}
      savedAttachments={[]}
      pendingAttachments={[]}
      onAttachmentsChange={() => {}}
      onRemoveSavedAttachment={() => {}}
      onRemovePendingAttachment={() => {}}
      recordSaving={false}
      canCreateFee
      canEditFee
      onClose={() => {}}
      onSubmit={() => {}}
    />,
  );
  expect(html).toContain(typedNote);
  expect(html).toContain('测试公司');
});
