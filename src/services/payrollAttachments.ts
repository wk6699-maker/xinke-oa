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
