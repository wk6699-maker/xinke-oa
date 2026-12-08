/**
 * 遥测模块的对外入口。装配层（main.tsx）只认这一个文件。
 */
export {
  createTelemetryCollector,
  type TelemetryClock,
  type TelemetryCollector,
  type TelemetryCollectorOptions,
  type TelemetryTransport,
} from './collector';
export {
  normalizeTelemetryEvent,
  pathnameOnly,
  clampStack,
  clampMeta,
  telemetryFingerprint,
  TELEMETRY_KINDS,
  TELEMETRY_LIMITS,
  type TelemetryEvent,
  type TelemetryKind,
  type TelemetryMeta,
  type TelemetryMetaKey,
  type TelemetryRecord,
} from './event';
export { createFetchTransport, TELEMETRY_ENDPOINT } from './transport';
export {
  installTelemetry,
  componentNameFromStack,
  type InstalledTelemetry,
  type InstallTelemetryOptions,
  type ReactErrorHandlers,
  type TelemetryDocument,
  type TelemetryWindow,
} from './install';
export {
  createPerfCollector,
  LONG_TASK_THRESHOLD_MS,
  SLOW_REQUEST_THRESHOLD_MS,
  INPUT_DELAY_BUDGET,
  type PerfCollector,
  type PerfCollectorDeps,
  type PerfClock,
  type PerfEmit,
  type PerfKinds,
  type PerfObserverCtor,
  type PerfObserverEntry,
  type PerfObserverLike,
  type InputDelayStats,
  type LongTaskStats,
  type PaintStats,
  type LcpStats,
} from './perf';
export {
  createHeartbeat,
  readMemoryFrom,
  describeHeartbeat,
  CRASH_HEARTBEAT_INTERVAL_MS,
  LIVENESS_HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_INTERVAL_MS,
  CRASH_HEARTBEAT_STALE_MS,
  HEARTBEAT_STORAGE_KEYS,
  type Heartbeat,
  type HeartbeatDeps,
  type HeartbeatEmit,
  type HeartbeatClock,
  type HeartbeatStorage,
  type HeartbeatStartResult,
} from './heartbeat';
