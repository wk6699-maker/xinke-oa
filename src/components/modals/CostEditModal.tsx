/**
 * 成本编辑弹窗：成本草稿、付款记录锁定、供应商发票要求、附件与成本付款登记。
 */
import { Check, Plus } from "lucide-react";
import type { ChangeEvent, Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { Modal } from "../Common";
import { AttachmentPanel } from "../AttachmentPanel";
import { PaymentAccountSelect, accountPaymentMethod } from "../PaymentAccountSelect";
import type { CostDraft } from "../../hooks/useCostDomain";
import type {
  Attachment,
  Client,
  CostItem,
  CostPaymentRecord,
  PendingAttachment,
} from "../../types/domain";
import type { CostPaymentCommand } from "../../types/costPayment";
import type { FundsAccountsData } from "../../types/funds";
import { invoiceTypes } from "../../../shared/invoice-ledger.mjs";
import { costPaymentStatus, costRemainingAmount } from "../../services/costPaymentSummary";
import { money } from "../../services/formatters";
import { saveButtonBlocked, saveButtonLabel, saveFeedback } from "../syncFeedback";
import { isPostedReviewProjection } from "../../services/fundsHistoryPresentation";

export type CostEditModalProps = {
  costModal: CostItem | "new" | null;
  selected: Client | undefined;
  clients?: Client[];
  formCost: CostDraft;
  setFormCost: Dispatch<SetStateAction<CostDraft>>;
  suppliers: string[];
  reimbursers: string[];
  costTypes: string[];
  receiptAccounts: FundsAccountsData | null;
  costAccountId: string;
  setCostAccountId: (id: string) => void;
  receiptAccountError: string;
  costAttachmentInput: RefObject<HTMLInputElement | null>;
  savedCostAttachments: Attachment[];
  pendingCostAttachments: PendingAttachment[];
  handleCostAttachments: (event: ChangeEvent<HTMLInputElement>) => void;
  removeSavedCostAttachment: (attachment: Attachment) => void;
  removePendingCostAttachment: (id: string) => void;
  canCreateCostPayment: boolean;
  setDirectCostPaymentId: (id: string) => void;
  closeCostModal: () => void;
  costSaving: boolean;
  costSaveRequest: MutableRefObject<CostPaymentCommand | null>;
  saveCost: () => void;
  rejectedCostPayment: CostPaymentRecord | undefined;
  canEditCostPayment: boolean;
  canCreateCost: boolean;
  canEditCost: boolean;
};

export function CostEditModal({
  costModal,
  selected,
  clients = [],
  formCost,
  setFormCost,
  suppliers,
  reimbursers,
  costTypes,
  receiptAccounts,
  costAccountId,
  setCostAccountId,
  receiptAccountError,
  costAttachmentInput,
  savedCostAttachments,
  pendingCostAttachments,
  handleCostAttachments,
  removeSavedCostAttachment,
  removePendingCostAttachment,
  canCreateCostPayment,
  setDirectCostPaymentId,
  closeCostModal,
  costSaving,
  costSaveRequest,
  saveCost,
  rejectedCostPayment,
  canEditCostPayment,
  canCreateCost,
  canEditCost,
}: CostEditModalProps) {
  if (!costModal) return null;
  const company = selected?.company ?? clients.find((item) => item.id === formCost.clientId)?.company ?? "";
  const feedback = saveFeedback(costSaving, "");
  const idleLabel = rejectedCostPayment ? "重新提交核实" : "保存成本费用";
  return (
    <Modal
      title={`${costModal === "new" ? "添加成本费用" : "修改成本费用"} · ${company}`}
      className="cost-edit-modal"
      onClose={closeCostModal}
    >
      {!!costSaveRequest.current && <p role="status">保存结果尚未确认，当前信息已锁定。请重试原请求，不会重复登记。</p>}
      <fieldset className="form-grid" disabled={costSaving || !!costSaveRequest.current} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        {!selected && <label className="full">
          客户
          <select
            required
            aria-label="客户"
            value={formCost.clientId}
            onChange={(e) =>
              setFormCost({ ...formCost, clientId: e.target.value, docId: "" })
            }
          >
            <option value="">请选择客户</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.company || client.id}
              </option>
            ))}
          </select>
        </label>}
        <div className="full cost-party-fields">
          <label className="supplier-field">
            <span>供应商</span>
            <fieldset disabled={costModal !== "new" && !!costModal.paymentRecords?.length} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <select required aria-label="供应商" value={formCost.supplier} onChange={event => setFormCost(current => ({ ...current, supplier: event.target.value }))}>
                <option value="">请选择供应商</option>
                {suppliers.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </fieldset>
          </label>
          <label className="cost-invoice-field">
            供应商发票要求
            <select
              value={formCost.invoiceStatus}
              onChange={(event) => setFormCost({ ...formCost, invoiceStatus: event.target.value })}
              disabled={!!(costModal && costModal !== "new" && costModal.sourceId)}
            >
              {formCost.invoiceStatus === 'unknown' && <option value="unknown" disabled>请选择</option>}
              {formCost.invoiceStatus === 'required' && <option value="required" disabled>需要发票（请选择票种）</option>}
              {Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              <option value="notRequired">不含票</option>
            </select>
          </label>
          <label>
            报销人
            <select
              required
              value={formCost.reimburser}
              aria-label="报销人"
              onChange={(e) =>
                setFormCost({ ...formCost, reimburser: e.target.value })
              }
            >
              <option value="">请选择报销人</option>
              {reimbursers.map((reimburser) => (
                <option key={reimburser} value={reimburser}>
                  {reimburser}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="cost-type-field">
          <span>费用类型</span>
          <select
            required
            value={formCost.costType}
            aria-label="费用类型"
            onChange={(e) =>
              setFormCost({ ...formCost, costType: e.target.value })
            }
          >
            <option value="">请选择费用类型</option>
            {costTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <label>
          时间选择
          <input
            type="date"
            value={formCost.createdAt}
            onChange={(e) =>
              setFormCost({ ...formCost, createdAt: e.target.value })
            }
          />
        </label>
        <label>
          成本费用（元）
          <input
            type="number"
            min="0"
            value={formCost.amount}
            disabled={costModal !== "new" && !!costModal.paymentRecords?.length}
            onChange={(e) =>
              setFormCost({ ...formCost, amount: e.target.value })
            }
          />
        </label>
        <label>
          付款状态
          <select
            aria-label="付款状态"
            disabled={costModal !== "new" && !!costModal.paymentRecords?.length && !(rejectedCostPayment && canEditCostPayment && rejectedCostPayment.costIds.length === 1)}
            value={formCost.paymentStatus}
            onChange={(event) => setFormCost({ ...formCost, paymentStatus: event.target.value as "paid" | "unpaid" | "" })}
          >
            <option value="" disabled>请选择付款状态</option>
            <option value="paid">已付款</option>
            <option value="unpaid">未付款</option>
          </select>
        </label>
        {formCost.paymentStatus === 'paid' && (rejectedCostPayment || costModal === 'new' || !costModal.paymentRecords?.length && !costModal.sourceId) && <label>
          付款方式
          <PaymentAccountSelect accounts={receiptAccounts} accountId={costAccountId} value={receiptAccounts?.accounts.find(account => account.id === costAccountId) ? accountPaymentMethod(receiptAccounts.accounts.find(account => account.id === costAccountId)!) : ''} disabled={costSaving || !!costSaveRequest.current} onChange={(_, id) => setCostAccountId(id)} />
          {receiptAccountError && <span role="alert">{receiptAccountError}</span>}
        </label>}
        <label className="full">
          备注
          <textarea
            rows={3}
            value={formCost.note}
            onChange={(e) =>
              setFormCost({ ...formCost, note: e.target.value })
            }
            placeholder="填写成本费用说明"
          />
        </label>
        <AttachmentPanel
          note={formCost.paymentStatus === "unpaid" ? "未付款可不上传成本凭证，选中后立即上传" : costModal !== "new" && costModal.paymentRecords?.length ? "已保存付款凭证，可补充成本附件" : "成本凭证必填，选中后立即上传"}
          inputRef={costAttachmentInput}
          savedAttachments={savedCostAttachments}
          pendingAttachments={pendingCostAttachments}
          onChange={handleCostAttachments}
          onRemoveSaved={removeSavedCostAttachment}
          onRemovePending={removePendingCostAttachment}
        />
        {costModal !== 'new' && canCreateCostPayment && !costModal.sourceId && costPaymentStatus(costModal) === 'unpaid' && costRemainingAmount(costModal) > 0 && <div className="full"><button type="button" className="secondary-btn" disabled={costSaving || pendingCostAttachments.length > 0} onClick={() => { const id = costModal.id; closeCostModal(); setDirectCostPaymentId(id); }}><Plus size={16} />登记成本付款</button></div>}
        {costModal !== "new" && costModal.paymentRecords?.map(record => <div className="full unpaid-cost-payment-record" key={record.id}>
          <strong>付款记录：{record.paymentDate} · {money(record.amount)} · {record.operatorName}</strong>
          <span>{isPostedReviewProjection(record.paymentReview) ? '已入账' : record.paymentReview?.status === 'verified' ? '已核实入账' : record.paymentReview?.status === 'rejected' ? `已驳回：${record.paymentReview.rejectionReason}` : record.paymentReview ? '待核实' : '未选择账户'}</span>
          {record.attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer">{file.name}</a>)}
        </div>)}
      </fieldset>
      <div className="modal-actions">
        <button
          className="secondary-btn"
          onClick={closeCostModal}
          disabled={costSaving}
        >
          取消
        </button>
        <button
          className="primary-btn"
          onClick={saveCost}
          disabled={
            saveButtonBlocked(feedback) ||
            (!!rejectedCostPayment && !canEditCostPayment) ||
            pendingCostAttachments.length > 0 ||
            (costModal === "new" ? !canCreateCost : !canEditCost)
          }
        >
          <Check size={16} />
          {saveButtonLabel(feedback, idleLabel)}
        </button>
      </div>
    </Modal>
  );
}
