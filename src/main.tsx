/**
 * 应用入口：挂载 React 根节点，引入全局样式与设计令牌。
 *
 * 遥测在这里装配：`installTelemetry` 挂 window 的两类事件，返回的三个钩子
 * 交给 `createRoot`。两套必须同时存在 —— React 19 的错误不会冒泡到 window
 * （spec §24），只挂一边就会漏。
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

const telemetry = installTelemetry({
  window,
  document,
  transport: createFetchTransport({ fetchImpl: (input, init) => fetch(input, init) }),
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
