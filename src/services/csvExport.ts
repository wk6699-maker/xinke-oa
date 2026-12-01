/**
 * CSV 导出：单元格转义（防公式注入）、UTF-8 BOM 与 CRLF 换行的序列化，以及浏览器端下载。
 */
export function serializeCsv(rows: readonly (readonly string[])[]): string {
  const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}

export function downloadCsv(rows: readonly (readonly string[])[], filename: string): void {
  const url = URL.createObjectURL(new Blob([serializeCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
