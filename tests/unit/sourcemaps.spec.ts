import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createStackUnmapper } from '../../server/sourcemaps.mjs';

/**
 * 票 09 服务端部分：把压缩后的 `1:48213` 还原成 `src/App.tsx:396:12`。
 *
 * 用 Node 内置的 `node:module` 的 SourceMap，零新增依赖 —— 票面点名了生产机不跑
 * `npm install`（scripts/deploy-production.ps1 只拷文件），所以任何新 dependencies
 * 都要人工补包，能不加就不加。
 *
 * 硬要求：**还原失败的帧必须原样保留并标注，一帧都不能丢**。丢帧比还原不出来更糟：
 * 前端报错时最需要的恰恰是「还原不了的那几帧」，它们往往指向第三方或动态求值的代码。
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 把整数编成 sourcemap 的 VLQ（符号位 + 5 bit 分组，组间用继续位连接）。 */
function encodeVlq(value: number): string {
  let vlq = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = '';
  do {
    let digit = vlq & 0b11111;
    vlq >>>= 5;
    if (vlq > 0) digit |= 0b100000;
    out += B64[digit];
  } while (vlq > 0);
  return out;
}

/**
 * 造一个可读的 sourcemap：`segments` 每项是
 * `[生成行, 生成列, 源文件索引, 源行, 源列]`，全部 0-based。
 */
function makeSourcemap(
  segments: [number, number, number, number, number][],
  sources = ['../src/App.tsx'],
) {
  const byLine = new Map<number, [number, number, number, number, number][]>();
  for (const seg of segments) {
    const list = byLine.get(seg[0]) ?? [];
    list.push(seg);
    byLine.set(seg[0], list);
  }
  const maxLine = segments.reduce((max, seg) => Math.max(max, seg[0]), 0);
  const lines: string[] = [];
  let prevSrc = 0;
  let prevSrcLine = 0;
  let prevSrcCol = 0;
  for (let line = 0; line <= maxLine; line += 1) {
    const segs = (byLine.get(line) ?? []).sort((a, b) => a[1] - b[1]);
    let prevGenCol = 0;
    const encoded: string[] = [];
    for (const [, genCol, srcIdx, srcLine, srcCol] of segs) {
      encoded.push(
        encodeVlq(genCol - prevGenCol) +
          encodeVlq(srcIdx - prevSrc) +
          encodeVlq(srcLine - prevSrcLine) +
          encodeVlq(srcCol - prevSrcCol),
      );
      prevGenCol = genCol;
      prevSrc = srcIdx;
      prevSrcLine = srcLine;
      prevSrcCol = srcCol;
    }
    lines.push(encoded.join(','));
  }
  return JSON.stringify({
    version: 3,
    file: 'index-abc.js',
    sources,
    sourcesContent: sources.map(() => '/* 压缩前 */'),
    names: [],
    mappings: lines.join(';'),
  });
}

/** 内存里放几张 sourcemap，用注入的 readFile 取，省得为每条用例落盘。 */
function memoryReader(files: Record<string, string>) {
  const asked: string[] = [];
  const readFile = (path: string) => {
    asked.push(path);
    const content = files[path];
    if (content === undefined) throw new Error(`ENOENT: ${path}`);
    return content;
  };
  return { readFile, asked };
}

/**
 * 生成代码第 1 行第 48213 列 → src/App.tsx 第 396 行第 12 列（1-based）。
 * 也就是票面点名的那组数字：`1:48213` 应该能查到 `src/App.tsx:396`。
 */
const REAL_WORLD_MAP = makeSourcemap([
  [0, 0, 0, 0, 0],
  [0, 48212, 0, 395, 11],
  [0, 60000, 0, 400, 2],
]);

it('还原成功：输出原文文件名与 1-based 行列（票面的 1:48213 → src/App.tsx:396）', () => {
  const { readFile } = memoryReader({
    '/maps/build-1/index-abc.js.map': REAL_WORLD_MAP,
  });
  const { unmapStack } = createStackUnmapper({
    sourcemapRoot: '/maps',
    readFile,
  });
  const stack = [
    'TypeError: boom',
    '    at renderApp (https://oa.example.com/assets/index-abc.js:1:48213)',
  ].join('\n');

  const out = unmapStack(stack, 'build-1');
  expect(out).toContain('src/App.tsx:396:12');
  // 原帧文本必须还在，方便人对照
  expect(out).toContain('https://oa.example.com/assets/index-abc.js:1:48213');
  // 首行不是栈帧，原样保留
  expect(out.split('\n')[0]).toBe('TypeError: boom');
});

it('行列是 1-based：sourcemap 的 (0,0) 输出 1:1，不是 0:0', () => {
  const { readFile } = memoryReader({
    '/maps/b/index-abc.js.map': makeSourcemap([[0, 0, 0, 0, 0]]),
  });
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  const out = unmapStack('    at f (https://h/assets/index-abc.js:1:1)', 'b');
  expect(out).toContain('src/App.tsx:1:1');
  expect(out).not.toContain('src/App.tsx:0:0');
});

it('帧解析覆盖三种 URL 形态：带函数名 https / 裸 https / file://', () => {
  const { readFile, asked } = memoryReader({
    '/maps/b/index-abc.js.map': REAL_WORLD_MAP,
  });
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  const stack = [
    '    at renderApp (https://oa.example.com/assets/index-abc.js:1:48213)',
    '    at https://oa.example.com/assets/index-abc.js:1:48213',
    '    at renderApp (file:///Users/dev/app/dist/assets/index-abc.js:1:48213)',
  ].join('\n');

  const lines = unmapStack(stack, 'b').split('\n');
  expect(lines).toHaveLength(3);
  for (const line of lines) expect(line).toContain('src/App.tsx:396:12');
  // 三种形态都取 basename → index-abc.js → index-abc.js.map，路径一致
  expect(asked).toEqual(['/maps/b/index-abc.js.map']);
});

it('多帧混排：部分能还原、部分不能，全部保留，一帧都不丢', () => {
  const { readFile } = memoryReader({
    '/maps/b/index-abc.js.map': REAL_WORLD_MAP,
  });
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  const stack = [
    'Error: 提交失败',
    '    at submit (https://oa.example.com/assets/index-abc.js:1:48213)',
    '    at Array.map (<anonymous>)',
    '    at chunk-other.js:9:9',
    '    at async save (https://oa.example.com/assets/index-abc.js:1:1)',
    '',
  ].join('\n');

  const out = unmapStack(stack, 'b');
  const lines = out.split('\n');
  expect(lines).toHaveLength(6);
  expect(lines[0]).toBe('Error: 提交失败');
  expect(lines[1]).toContain('src/App.tsx:396:12');
  // 三个还原不了的帧：原帧文本必须逐字还在，并且标了「未能还原」
  expect(lines[2]).toContain('at Array.map (<anonymous>)');
  expect(lines[2]).toContain('未能还原');
  expect(lines[3]).toContain('at chunk-other.js:9:9');
  expect(lines[3]).toContain('未能还原');
  expect(lines[4]).toContain('src/App.tsx:1:1');
  expect(lines[5]).toBe('');
});

it('失败路径一：sourcemap 目录读不到 → 不抛错，只标该帧未还原', () => {
  const { readFile } = memoryReader({});
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  expect(() =>
    unmapStack('    at f (https://h/assets/index-abc.js:1:5)', 'build-missing'),
  ).not.toThrow();
  const out = unmapStack('    at f (https://h/assets/index-abc.js:1:5)', 'build-missing');
  expect(out).toContain('https://h/assets/index-abc.js:1:5');
  expect(out).toContain('未能还原');
});

it('失败路径二：sourcemap JSON 坏 → 不抛错，只标该帧未还原', () => {
  const { readFile } = memoryReader({
    '/maps/b/index-abc.js.map': '{ this is not json',
  });
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  let out = '';
  expect(() => {
    out = unmapStack('    at f (https://h/assets/index-abc.js:1:5)', 'b');
  }).not.toThrow();
  expect(out).toContain('未能还原');
  expect(out).toContain('https://h/assets/index-abc.js:1:5');
});

it('失败路径三：findEntry 返回 {} → 标未还原（{} 是真值，不能只判 truthy）', () => {
  // 空 mappings 的 sourcemap：SourceMap#findEntry() 实测返回 `{}` —— 一个真值对象，
  // 但 originalSource 是 undefined。任何 `if (entry)` 的写法都会把它当成功，
  // 然后在拼字符串时输出 "undefined:NaN:NaN"。所以判定必须看 originalSource。
  const emptyMap = JSON.stringify({
    version: 3,
    file: 'index-abc.js',
    sources: ['../src/App.tsx'],
    names: [],
    mappings: '',
  });
  const { readFile } = memoryReader({ '/maps/b/index-abc.js.map': emptyMap });
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  const out = unmapStack('    at f (https://h/assets/index-abc.js:1:5)', 'b');
  expect(out).toContain('未能还原');
  expect(out).not.toContain('undefined');
  expect(out).not.toContain('NaN');
});

it('buildId 带路径分隔符或 .. 时拒绝读文件（前端上报的值不能拿来读任意路径）', () => {
  const { readFile, asked } = memoryReader({});
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  const out = unmapStack('    at f (https://h/assets/index-abc.js:1:5)', '../../etc');
  expect(out).toContain('未能还原');
  expect(asked).toEqual([]);
});

it('同一份 sourcemap 只读一次：多帧指向同一个 js 时不重复读盘', () => {
  const { readFile, asked } = memoryReader({
    '/maps/b/index-abc.js.map': REAL_WORLD_MAP,
  });
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: '/maps', readFile });
  const stack = [
    '    at a (https://h/assets/index-abc.js:1:1)',
    '    at b (https://h/assets/index-abc.js:1:48213)',
    '    at c (https://h/assets/index-abc.js:1:60001)',
  ].join('\n');
  unmapStack(stack, 'b');
  expect(asked).toHaveLength(1);
});

it('默认 readFile 真的去读 <sourcemapRoot>/<buildId>/<basename>.map', () => {
  const root = mkdtempSync(join(tmpdir(), 'xinke-maps-'));
  try {
    mkdirSync(join(root, 'build-real'), { recursive: true });
    writeFileSync(
      join(root, 'build-real', 'index-abc.js.map'),
      REAL_WORLD_MAP,
      'utf8',
    );
    // 不传 readFile，走默认的 fs 实现
    const { unmapStack } = createStackUnmapper({ sourcemapRoot: root });
    const out = unmapStack(
      '    at renderApp (https://oa.example.com/assets/index-abc.js:1:48213)',
      'build-real',
    );
    expect(out).toContain('src/App.tsx:396:12');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('空 stack 与不含栈帧的文本原样返回，不抛错', () => {
  const { unmapStack } = createStackUnmapper({
    sourcemapRoot: '/maps',
    readFile: () => {
      throw new Error('不该被读到');
    },
  });
  expect(unmapStack('', 'b')).toBe('');
  expect(unmapStack('just a message', 'b')).toBe('just a message');
});

// 真实生产里 buildId 来自构建时刻或 git 短哈希；这两种形态都要能定位目录。
const realish = mkdtempSync(join(tmpdir(), 'xinke-maps-real-'));
afterAll(() => rmSync(realish, { recursive: true, force: true }));
beforeAll(() => {
  mkdirSync(join(realish, 'f22842a'), { recursive: true });
  writeFileSync(join(realish, 'f22842a', 'index-abc.js.map'), REAL_WORLD_MAP);
});

it('git 短哈希形态的 buildId 也能定位到目录', () => {
  const { unmapStack } = createStackUnmapper({ sourcemapRoot: realish });
  const out = unmapStack(
    '    at renderApp (https://oa.example.com/assets/index-abc.js:1:48213)',
    'f22842a',
  );
  expect(out).toContain('src/App.tsx:396:12');
});
