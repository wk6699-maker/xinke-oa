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
