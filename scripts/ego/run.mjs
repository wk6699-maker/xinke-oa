#!/usr/bin/env node
/**
 * ego-browser 运行器：把 *.ego.mjs 脚本交给 ego-browser nodejs 执行。
 *
 * 存在的理由（两条 ego-browser 的硬约束）：
 * 1. ego-browser nodejs 的脚本运行在 `/`，且 process.env 不继承 shell 环境变量，
 *    所以项目根与入参必须在启动前拼进脚本文本里。
 * 2. ego-browser 是原生二进制、不是可 import 的库，只能以子进程方式驱动。
 *
 * 用法：node scripts/ego/run.mjs <脚本相对路径> [--] [脚本参数...]
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const [scriptArg, ...rest] = process.argv.slice(2);
if (!scriptArg) {
  console.error('用法: node scripts/ego/run.mjs <脚本相对路径> [参数...]');
  process.exit(2);
}

const scriptPath = resolve(projectRoot, scriptArg);
const args = rest[0] === '--' ? rest.slice(1) : rest;

let body;
try {
  body = readFileSync(scriptPath, 'utf8');
} catch (error) {
  console.error(`读取脚本失败: ${scriptPath}\n${error.message}`);
  process.exit(2);
}

// ego 脚本看不到 shell 环境变量：先把要透传的值算成纯对象，再整体序列化注入。
// 白名单前缀，避免把整个 shell 环境（可能含凭据）抄进脚本文本。
const envKeys = Object.keys(process.env).filter((key) => /^(TEST_|BASE_URL|PREVIEW_URL|UI_)/.test(key) || key === 'TEST_COOKIE');
const envSnapshot = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const prelude = [
  `const PROJECT_ROOT = ${JSON.stringify(projectRoot)};`,
  `const SCRIPT_PATH = ${JSON.stringify(scriptPath)};`,
  `const ARGS = ${JSON.stringify(args)};`,
  `const ENV = ${JSON.stringify(envSnapshot)};`,
  '',
].join('\n');

const child = spawn('ego-browser', ['nodejs'], { stdio: ['pipe', 'inherit', 'inherit'] });
child.on('error', (error) => {
  console.error(`无法启动 ego-browser: ${error.message}`);
  process.exit(2);
});
child.stdin.on('error', () => { /* 子进程提前退出时的 EPIPE 交给 exit 处理 */ });
child.stdin.end(prelude + body);
child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`ego-browser 被信号 ${signal} 终止`);
    process.exitCode = 1;
  } else {
    process.exitCode = code ?? 1;
  }
});
