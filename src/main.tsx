/**
 * 应用入口：挂载 React 根节点，引入全局样式与设计令牌。
 *
 * 遥测在这里装配：`installTelemetry` 挂 window 的两类事件与 console.error，
 * 返回的三个钩子交给 `createRoot`。两套必须同时存在 —— React 19 的错误不会
 * 冒泡到 window（spec §24），只挂一边就会漏。
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { createFetchTransport, installTelemetry } from './services/telemetry';
import './tokens.css';
import './styles.css';
import './permission-panel-overrides.css';
import './dashboard-overrides.css';
import './region-directory.css';
import './ui-ux-overrides.css';
import './record-attachments.css';
import './mobile-overrides.css';

/**
 * 构建标识的注入位，由构建配置用 `define` 替换成字面量（票 09 接上生成逻辑）。
 *
 * 这里刻意用 `typeof` 探测而不是直接引用：未注入时 `typeof` 对未声明标识符
 * 是安全的，不会抛 ReferenceError；注入后整段被折叠成常量。
 * 缺失时不编造值 —— 事件里就不带这个键，而不是写空串冒充一个构建。
 */
declare const __BUILD_ID__: string | undefined;

function readBuildId(): string | undefined {
  return typeof __BUILD_ID__ === 'string' && __BUILD_ID__ ? __BUILD_ID__ : undefined;
}

const telemetry = installTelemetry({
  window,
  document,
  transport: createFetchTransport({ fetchImpl: (input, init) => fetch(input, init) }),
  // 第四类来源：业务代码里的 console.error 也进遥测（票 06）。
  console,
  buildId: readBuildId(),
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement, {
  onUncaughtError: telemetry.reactErrorHandlers.onUncaughtError,
  onCaughtError: telemetry.reactErrorHandlers.onCaughtError,
  onRecoverableError: telemetry.reactErrorHandlers.onRecoverableError,
}).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

