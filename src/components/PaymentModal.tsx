/**
 * 客户回款登记弹窗：新增或修改回款，处理未确认回款并填写收款金额、收款时间与凭证。
 */
import type { ChangeEvent, Dispatch, RefObject, SetStateAction } from "react";
import { Check } from "lucide-react";
import { Modal } from "./Common";
import { AttachmentPanel } from "./AttachmentPanel";
import { PaymentAccountSelect } from "./PaymentAccountSelect";
import { money } from "../services/formatters";
import type { Attachment, Client, PaymentItem, PendingAttachment, RecordItem } from "../types/domain";
import type { FundsAccountsData } from "../types/funds";

type PaymentDraft = {
  docId: string;
  paymentDate: string;
  expectedPaymentDate: string;
  method: string;
  amount: string;
  note: string;
};

type ReceiptSplit = { accountId: string; amount: string };

export default function PaymentModal({
  paymentModal,
  paymentSaveUnconfirmed,
  legacyPaymentPending,
  selected,
  editingPaymentId,
  formPayment,
  setFormPayment,
  selectedRecords,
  paidFor,
  payments,
  receiptAccounts,
  receiptSplits,
  setReceiptSplits,
  receiptAccountError,
  paymentError,
  paymentSaving,
  receiptRecoveryPending,
  canEditPaymentRecord,
  canCreatePayment,
  paymentAttachmentInput,
  savedPaymentAttachments,
  pendingPaymentAttachments,
  onAttachmentsChange,
  onRemoveSavedAttachment,
  onRemovePendingAttachment,
  onKeepServerSavedPayment,
  onClose,
  onSave,
}: {
  paymentModal: boolean;
  paymentSaveUnconfirmed: RefObject<boolean>;
  legacyPaymentPending: RefObject<boolean>;
  selected: Client | undefined;
  editingPaymentId: string | null;
  formPayment: PaymentDraft;
  setFormPayment: Dispatch<SetStateAction<PaymentDraft>>;
  selectedRecords: RecordItem[];
  paidFor: (record: RecordItem) => number;
  payments: PaymentItem[];
  receiptAccounts: FundsAccountsData | null;
  receiptSplits: ReceiptSplit[];
  setReceiptSplits: Dispatch<SetStateAction<ReceiptSplit[]>>;
  receiptAccountError: string;
  paymentError: string;
  paymentSaving: boolean;
  receiptRecoveryPending: boolean;
  canEditPaymentRecord: boolean;
  canCreatePayment: boolean;
  paymentAttachmentInput: RefObject<HTMLInputElement | null>;
  savedPaymentAttachments: Attachment[];
  pendingPaymentAttachments: PendingAttachment[];
  onAttachmentsChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemoveSavedAttachment: (attachment: Attachment) => void;
  onRemovePendingAttachment: (id: string) => void;
  onKeepServerSavedPayment: () => void;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!paymentModal) return null;
  return (
    <Modal
      title={`${paymentSaveUnconfirmed.current ? "处理未确认回款" : editingPaymentId ? "修改回款" : "添加回款"} · ${selected?.company ?? ""}`}
      onClose={onClose}
      className="payment-editor"
    >
      {paymentError && <p role="alert" className="form-error">{paymentError}</p>}
      {legacyPaymentPending.current && paymentError && (
        <div className="form-actions">
          <button type="button" className="button secondary" disabled={paymentSaving} onClick={() => void onKeepServerSavedPayment()}>
            使用已入账数据
          </button>
        </div>
      )}
      <fieldset className="form-grid payment-editor-fields" disabled={paymentSaving || receiptRecoveryPending}>
        <label className="full">
          欠款单据ID
          <select
            value={formPayment.docId}
            onChange={(e) =>
              setFormPayment({ ...formPayment, docId: e.target.value })
            }
          >
            {selectedRecords
              .filter(
                (r) => r.fee > paidFor(r) || r.docId === formPayment.docId,
              )
              .map((r) => (
                <option key={r.docId} value={r.docId}>
                  {r.docId} · {r.feeType || "未设置费用类型"} · 应收{" "}
                  {money(r.fee)} · 欠款{" "}
                  {money(
                    Math.max(
                      0,
                      r.fee -
                        paidFor(r) +
                        (editingPaymentId && r.docId === payments.find((p) => p.id === editingPaymentId)?.docId
                          ? (payments.find((p) => p.id === editingPaymentId)
                              ?.amount ?? 0)
                          : 0) -
                        (r.docId === formPayment.docId && Number.isFinite(Number(formPayment.amount))
                          ? Math.max(0, Number(formPayment.amount))
                          : 0),
                    ),
                  )}
                </option>
              ))}
          </select>
        </label>
        <label>
          收款时间
          <input
            type="date"
            value={formPayment.paymentDate}
            onChange={(e) =>
              setFormPayment({
                ...formPayment,
                paymentDate: e.target.value,
              })
            }
          />
        </label>
        <label>
          收款方式
          {legacyPaymentPending.current ? <>
            <PaymentAccountSelect preserveSavedMethod={!!editingPaymentId && formPayment.method !== "来往顶账"} label="收款方式" accounts={receiptAccounts} value={formPayment.method} disabled={!!legacyPaymentPending.current} onChange={method => setFormPayment({ ...formPayment, method })} />
          </> : <select
            required
            value={formPayment.method === '来往顶账' ? '来往顶账' : receiptSplits[0]?.accountId || ''}
            onChange={(e) => {
              const account = receiptAccounts?.accounts.find(item => item.id === e.target.value);
              setReceiptSplits([{ accountId: account?.id || '', amount: '' }]);
              setFormPayment({ ...formPayment, method: account ? ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind]) : e.target.value === '来往顶账' ? '来往顶账' : '' });
            }}
          >
            <option value="">请选择账户</option>
            {<>
                {receiptAccounts?.accounts.filter(account => account.enabled && account.effectiveRights?.includes('post')).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                {(!editingPaymentId || payments.find(payment => payment.id === editingPaymentId)?.method === '来往顶账') && <option value="来往顶账">来往顶账</option>}
              </>}
          </select>}
          {!editingPaymentId && receiptAccountError && <span role="alert">{receiptAccountError}</span>}
        </label>
        <label>
          收款金额（元）
          <input
            type="number"
            min="0"
            value={formPayment.amount}
            onChange={(e) =>
              setFormPayment({ ...formPayment, amount: e.target.value })
            }
          />
        </label>
        <label>
          剩余尾款支付时间
          <input
            type="date"
            value={formPayment.expectedPaymentDate}
            onChange={(e) =>
              setFormPayment((current) => ({
                ...current,
                expectedPaymentDate: e.target.value,
              }))
            }
          />
        </label>
        <label className="full">
          备注信息
          <textarea
            rows={3}
            value={formPayment.note}
            onChange={(e) =>
              setFormPayment({ ...formPayment, note: e.target.value })
            }
            placeholder="填写本次收款备注"
          />
        </label>
        <AttachmentPanel
          note="回款凭证选填，选中后立即上传"
          inputRef={paymentAttachmentInput}
          savedAttachments={savedPaymentAttachments}
          pendingAttachments={pendingPaymentAttachments}
          onChange={onAttachmentsChange}
          onRemoveSaved={onRemoveSavedAttachment}
          onRemovePending={onRemovePendingAttachment}
        />
      </fieldset>
      <div className="modal-actions">
        {payments.find(item => item.id === editingPaymentId)?.receiptReview?.status === 'rejected' && <p className="payment-rejection-reason">驳回原因：{payments.find(item => item.id === editingPaymentId)?.receiptReview?.rejectionReason}</p>}
        <button
          className="secondary-btn"
          onClick={onClose}
          disabled={paymentSaving}
        >
          取消
        </button>
        <button
          className="primary-btn"
          onClick={() => void onSave()}
          disabled={
            paymentSaving ||
            pendingPaymentAttachments.length > 0 ||
            (editingPaymentId ? !canEditPaymentRecord : !canCreatePayment)
          }
        >
          <Check size={16} />
          {paymentSaving
            ? "正在保存"
            : editingPaymentId
              ? "保存回款"
              : "添加回款"}
        </button>
      </div>
    </Modal>
  );
}
