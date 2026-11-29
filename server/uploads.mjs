import { existsSync, readFileSync } from "node:fs";
import { basename, extname, resolve, sep } from "node:path";
import { contentTypes, send, sendUnauthorized } from "./http.mjs";
import { currentSession, pendingUploads } from "./session.mjs";
import { uploadsDir } from "./config.mjs";
import { hasAnyPermission } from "./access.mjs";
import { permits } from "./inventory.mjs";
import { canReadAllocatedInvoice, canReadInvoiceHistory } from "./invoice-access.mjs";

const allowedUploadExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".txt",
]);
function isAllowedUpload(name, mime) {
  const extension = extname(String(name || "")).toLowerCase();
  return allowedUploadExtensions.has(extension);
}
function uploadFilePath(filename) {
  const decoded = decodeURIComponent(filename);
  const filePath = resolve(uploadsDir, decoded);
  return filePath.startsWith(`${uploadsDir}${sep}`) ? filePath : null;
}
function attachmentPermission(payload, userId, attachmentId) {
  if (Object.values(payload.funds?.costPaymentReviews || {}).some(review => review.verificationAttachments?.some(file => file.id === attachmentId))) return permits(payload, userId, 'fundsReconcile') || permits(payload, userId, 'costPaymentStatistics');
  if (Object.values(payload.funds?.receiptReviews || {}).some(review => review.verificationAttachments?.some(file => file.id === attachmentId))) return permits(payload, userId, 'fundsReconcile') || permits(payload, userId, 'payment');
  const nativeInvoices = payload.inventory?.invoiceRegistry?.model?.invoices.filter(item => item.attachments?.some(file => file.id === attachmentId)) || [];
  if (nativeInvoices.some(item => canReadAllocatedInvoice(payload.inventory, item.id, key => permits(payload, userId, key), payload))) return true;
  if (payload.inventory?.invoiceRegistry?.audit?.some(event => [event.before, event.snapshot].some(snapshot => snapshot?.invoice?.attachments?.some(file => file.id === attachmentId)) && canReadInvoiceHistory(payload.inventory, event, key => permits(payload, userId, key), payload))) return true;
  if (payload.inventory?.invoiceEntries?.some(item => item.attachments?.some(file => file.id === attachmentId))) return permits(payload, userId, 'invoiceLedgerView');
  if (payload.inventory?.financeApprovals?.some(item => [...(item.data.attachments || []), ...(item.payment?.attachments || [])].some(file => file.id === attachmentId))) return permits(payload, userId, 'financeApprovalView');
  const supplierPayment = payload?.inventory?.documents?.some(document =>
    document.supplierPayments?.some(payment => payment.attachments?.some(file => file.id === attachmentId)),
  );
  if (supplierPayment) return permits(payload, userId, 'inventory') && permits(payload, userId, 'inventoryCost');
  const supplierRefund = payload?.inventory?.refunds?.some(refund =>
    refund.supplierId && refund.attachments?.some(file => file.id === attachmentId),
  );
  if (supplierRefund) return permits(payload, userId, 'inventory') && permits(payload, userId, 'inventoryCost');
  const customerRefund = payload?.inventory?.refunds?.some(refund => !refund.supplierId && refund.attachments?.some(file => file.id === attachmentId));
  if (customerRefund) return permits(payload, userId, 'customerRefunds') || permits(payload, userId, 'inventory') && permits(payload, userId, 'inventorySalePrice') && permits(payload, userId, 'clients');
  const collections = [
    ["customerInfos", ["info", "infoCreate", "infoEdit", "infoDelete"]],
    ["records", ["fee", "feeCreate", "feeEdit", "feeDelete"]],
    [
      "payments",
      [
        "payment",
        "paymentCreate",
        "paymentEdit",
        "paymentDelete",
        "feePayment",
      ],
    ],
    ["costs", ["cost", "costCreate", "costEdit", "costDelete", "costPaymentStatistics", "costPaymentCreate", "costPaymentEdit", "costPaymentDelete"]],
    [
      "dailyExpenses",
      [
        "dailyExpenses",
        "dailyExpenseCreate",
        "dailyExpenseEdit",
        "dailyExpenseDelete",
        "dailyExpensePay",
      ],
    ],
  ];
  for (const [key, permissions] of collections) {
    const item = (payload?.[key] || []).find((record) =>
      [...(record.attachments || []), ...(['costs', 'dailyExpenses'].includes(key) ? (record.paymentRecords || []).flatMap(payment => payment.attachments || []) : [])].some(
        (attachment) => attachment.id === attachmentId,
      ),
    );
    if (item) return hasAnyPermission(payload, userId, permissions);
  }
  return false;
}

async function serveUpload(req, res, pathname, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, { error: "Method not allowed" });
    return;
  }
  let filename;
  try {
    filename = decodeURIComponent(pathname.slice("/uploads/".length));
  } catch {
    send(res, 400, { error: "Invalid URL" });
    return;
  }
  const filePath = uploadFilePath(filename);
  const state = await deps.readState();
  const pending = pendingUploads.get(filename);
  if (
    !attachmentPermission(state.payload, session.userId, filename) &&
    pending?.userId !== session.userId
  ) {
    send(res, 403, { error: "Forbidden" });
    return;
  }
  if (!filePath || basename(filePath) !== filename || !existsSync(filePath)) {
    send(res, 404, { error: "File not found" });
    return;
  }
  try {
    const body = readFileSync(filePath);
    res.writeHead(200, {
      ...res.getHeaders(),
      "content-type":
        contentTypes[extname(filePath).toLowerCase()] ||
        "application/octet-stream",
      "content-disposition": "inline",
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  } catch {
    send(res, 404, { error: "File not found" });
  }
}

export { isAllowedUpload, uploadFilePath, attachmentPermission, serveUpload };
