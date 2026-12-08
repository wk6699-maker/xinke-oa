/**
 * 费用明细弹窗的输入草稿（票 01：受控输入下沉）。
 *
 * 弹窗打开时从父层拿一份初始快照，之后每次按键都通过 recordDraftReducer 生成新的草稿对象，
 * 只有弹窗自己重渲染；保存时才把整份草稿交回父层。这里只放纯逻辑，便于在没有 DOM 的单测里
 * 直接驱动状态机。
 */
export type RecordDraft = {
  invoiceStatus: string;
  start: string;
  end: string;
  recordDate: string;
  fee: string;
  paid: string;
  paymentDate: string;
  method: string;
  feeType: string;
  employee: string;
  projectName: string;
  note: string;
};

export type RecordDraftAction = { type: 'patch'; patch: Partial<RecordDraft> };

export function recordDraftReducer(draft: RecordDraft, action: RecordDraftAction): RecordDraft {
  switch (action.type) {
    case 'patch':
      return { ...draft, ...action.patch };
  }
}
