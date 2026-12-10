/**
 * 工资付款凭证上传：登记付款弹窗与登记工资弹窗共用。
 * 逐个文件上传并回调，中途失败时已成功的那些仍然留在表单里，不整体丢弃。
 */
import type { InventoryAttachment } from '../types/inventory';

/**
 * 把 file input 选中的文件取成快照。
 *
 * `input.files` 是**活引用**：紧跟着执行 `input.value = ''`（清空以便重选同一个文件）
 * 会把已经取到的 FileList 一起清空，于是后面的上传拿到空列表、静默什么都不做。
 * 所以必须在清空之前先把文件复制进普通数组。两个调用点都走这里，别再各写一份。
 */
export function pickedFiles(input: { files: FileList | null; value: string }): File[] {
  const files = Array.from(input.files || []);
  input.value = '';
  return files;
}

export async function uploadPayrollAttachments(
  files: FileList | File[],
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
