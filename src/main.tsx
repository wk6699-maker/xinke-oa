/**
 * 应用入口：挂载 React 根节点，引入全局样式与设计令牌。
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './tokens.css';
import './styles.css';
import './permission-panel-overrides.css';
import './dashboard-overrides.css';
import './region-directory.css';
import './ui-ux-overrides.css';
import './record-attachments.css';
import './mobile-overrides.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
