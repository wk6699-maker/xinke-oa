import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadCsv, serializeCsv } from '../../src/services/csvExport';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('CSV export', () => {
  it('preserves Unicode, empty cells, commas, quotes and embedded newlines', () => {
    expect(serializeCsv([['客户', '', 'a,b', 'a"b', 'a\nb'], ['next', '12.00']]))
      .toBe('\uFEFF"客户","","a,b","a""b","a\nb"\r\n"next","12.00"');
    expect(serializeCsv([])).toBe('\uFEFF');
  });

  it.each(['=SUM(1,2)', '+1', '-1', '@name', '\tvalue', '\rvalue'])(
    'neutralizes spreadsheet formulas starting with %j', value => {
      expect(serializeCsv([[value]])).toBe(`\uFEFF"'${value}"`);
    },
  );

  it('downloads UTF-8 CSV and releases the object URL after the click', async () => {
    vi.useFakeTimers();
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv-test');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const anchor = { href: '', download: '', click: vi.fn() };
    const createElement = vi.fn().mockReturnValue(anchor);
    vi.stubGlobal('document', { createElement });

    downloadCsv([['name'], ['value']], 'records.csv');

    expect(createElement).toHaveBeenCalledWith('a');
    expect(anchor.href).toBe('blob:csv-test');
    expect(anchor.download).toBe('records.csv');
    expect(anchor.click).toHaveBeenCalledOnce();
    const blob = createUrl.mock.calls[0][0];
    expect(blob).toBeInstanceOf(Blob);
    if (!(blob instanceof Blob)) throw new Error('Expected a CSV blob');
    expect(blob.type).toBe('text/csv;charset=utf-8');
    expect([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)]).toEqual([239, 187, 191]);
    expect(await blob.text()).toBe('"name"\r\n"value"');
    vi.advanceTimersByTime(999);
    expect(revokeUrl).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:csv-test');
  });

  it('also releases the object URL when the browser cannot start the download', () => {
    vi.useFakeTimers();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:failed-download');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.stubGlobal('document', { createElement: () => { throw new Error('Download blocked'); } });

    expect(() => downloadCsv([['value']], 'records.csv')).toThrow('Download blocked');
    vi.advanceTimersByTime(1000);
    expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:failed-download');
  });
});
