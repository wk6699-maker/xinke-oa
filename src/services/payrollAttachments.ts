/**
 * 工资付款凭证上传：登记付款弹窗与登记工资弹窗共用。
 * 逐个文件上传并回调，中途失败时已成功的那些仍然留在表单里，不整体丢弃。
 */
import type { InventoryAttachment } from '../types/inventory';

export async function uploadPayrollAttachments(
  files: FileList,
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  onUploaded: (attachment: InventoryAttachment) => void,
): Promise<void> {
  for (const file of Array.from(files)) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('读取附件失败'));
      reader.readAsDataURL(file);
    });
    const response = await apiFetch('/api/uploads', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: file.name, mime: file.type, dataUrl }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || '上传凭证失败');
    onUploaded(body.attachment as InventoryAttachment);
  }
}
