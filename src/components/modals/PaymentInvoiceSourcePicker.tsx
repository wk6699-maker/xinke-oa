import { Modal } from "../Common";
import type { BusinessInvoiceSource } from "../../services/businessInvoiceSources";
import type { RecordItem } from "../../types/domain";

export type PaymentInvoiceSourcePickerProps = {
  sources: readonly RecordItem[];
  onClose: () => void;
  onSelect: (source: BusinessInvoiceSource) => void;
};

export function PaymentInvoiceSourcePicker({
  sources,
  onClose,
  onSelect,
}: PaymentInvoiceSourcePickerProps) {
  return (
    <Modal title="选择回款关联费用" onClose={onClose}>
      <div className="invoice-form">
        {!sources.length && (
          <p role="status">暂无可查看的费用来源，请核实客户及费用单据关联。</p>
        )}
        {sources.map((record) => (
          <button
            type="button"
            key={record.id}
            onClick={() =>
              onSelect({
                sourceType: "fee",
                sourceId: record.id,
                documentId: record.docId,
              })
            }
          >
            {record.docId} · {record.id} · {record.feeType || "未设置费用类型"}
          </button>
        ))}
      </div>
    </Modal>
  );
}
