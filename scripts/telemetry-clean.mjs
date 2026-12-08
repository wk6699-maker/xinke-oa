#!/usr/bin/env node
/**
 * 手动清理遥测日志：`npm run telemetry:clean`。
 *
 * 跑一轮「切分 → 归档 → 删除」，stdout 是 NDJSON，可以直接
 * `node scripts/telemetry-clean.mjs | jq 'select(.event=="telemetry_retention_delete")'`
 * 看删了哪些。生产上手动清理时把输出接到 journald 里留痕：
 *   node scripts/telemetry-clean.mjs | systemd-cat -t xinke-oa-telemetry
 *
 * 配置走环境变量，与常驻轮转器同一套（TELEMETRY_DIR / TELEMETRY_KEEP_DAYS /
 * TELEMETRY_MAX_BYTES），非法值直接非零退出并打印原因。
 */
import { createLogger } from '../server/logging.mjs';
import { resolveRetentionConfig, runRetention } from '../server/telemetryRetention.mjs';

const log = createLogger({ level: process.env.LOG_LEVEL ?? 'info' });

let config;
try {
  config = resolveRetentionConfig(process.env);
} catch (error) {
  // 走 stderr 而不是结构化日志：这是「配置写错了，作业没跑」，
  // 人要在终端里一眼看到，不该混进遥测的 NDJSON 流里。
  process.stderr.write(`遥测清理中止：${error.message}\n`);
  process.exitCode = 1;
}

if (config) {
  const started = Date.now();
  const result = runRetention({ ...config, now: () => new Date(), log });
  log.info(
    {
      event: 'telemetry_retention_summary',
      directory: config.directory,
      keepDays: config.keepDays,
      maxBytes: config.maxBytes,
      rotated: result.rotated.length,
      archived: result.archived.length,
      deleted: result.deleted.length,
      freedBytes: result.freedBytes,
      durationMs: Date.now() - started,
    },
    'telemetry retention finished',
  );
}
