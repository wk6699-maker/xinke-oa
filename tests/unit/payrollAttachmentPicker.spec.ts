import { expect, it } from 'vitest';
import { pickedFiles } from '../../src/services/payrollAttachments';

/**
 * `input.files` 是活引用（同一个 FileList 对象随 `input.value = ''` 一起变空）。
 * 这里用一个「清空就变空」的假对象复刻那个行为，防止有人把 `Array.from` 挪到清空之后，
 * 让凭证上传重新变成静默失败。
 */
function liveInput(names: string[]) {
  const files = names.map(name => ({ name }) as File);
  const input = {
    files: files as unknown as FileList,
    value: 'C:\\fakepath\\x.png',
    // 真浏览器：FileList 是同一个活对象，value 置空时**原地**被清空（不是换成新数组）。
    clear() { (this.files as unknown as File[]).length = 0; this.value = ''; },
  };
  return input;
}

it('copies the picked files before clearing the input, so a live FileList cannot empty itself', () => {
  const input = liveInput(['付款回单.png', '银行流水.pdf']);
  const proxy = {
    get files() { return input.files; },
    set value(next: string) { input.value = next; if (!next) input.clear(); },
    get value() { return input.value; },
  };

  const picked = pickedFiles(proxy as unknown as { files: FileList | null; value: string });

  expect(picked.map(file => file.name)).toEqual(['付款回单.png', '银行流水.pdf']);
  // 清空动作确实发生了（否则同一个文件重选不会触发 change）
  expect(input.value).toBe('');
  expect(input.files.length).toBe(0);
});

it('returns an empty array when nothing was chosen', () => {
  const proxy = { files: null, value: '' };
  expect(pickedFiles(proxy)).toEqual([]);
});
