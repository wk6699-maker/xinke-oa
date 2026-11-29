import { expect, test } from 'vitest';
import { loadConfigFromFile } from 'vite';

test('the default Vite config excludes generated test artifacts from watching', async () => {
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' });
  const ignored = loaded?.config.server?.watch?.ignored;
  expect(ignored).toBeInstanceOf(RegExp);
  const pattern = ignored as RegExp;
  for (const directory of ['.scratch', 'test-results', 'playwright-report']) {
    expect(pattern.test(`D:/Procjet/xinke_oa/${directory}/trace.html`)).toBe(true);
    expect(pattern.test(`D:\\Procjet\\xinke_oa\\${directory}\\download.crdownload`)).toBe(true);
  }
  expect(pattern.test('D:/Procjet/xinke_oa/src/App.tsx')).toBe(false);
});
