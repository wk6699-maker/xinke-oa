# UI 令牌候选清单（按页面，待视觉核对）

由 `node scripts/audit-token-candidates.mjs` 生成：只列「RGB 距离 > 10」的颜色，按文件分组、按次数排序。
这些颜色已超出「近同色」范围，替换会改变观感；勾掉一条前必须先在该页面对照截图。

核对方法：打开对应页 → 截图 → 对照「最近令牌」看是否同色同义 → 是则替换并在 `docs/ui-token-map.md` 记一行 → 重跑 `npm run gate`。

主表：0 条（出现 ≥ 2 次）、累计 0 次，分布在 0 个 CSS 文件。单次出现的 89 条见文末附录，优先级最低。

## 附录：单次出现的颜色

| 文件 | 原色 | 最近令牌 | 距离 |
| --- | --- | --- | --- |
| `src/App.css` | `#27313a` | `--ui-ink-input` | 14.1 |
| `src/App.css` | `#b8dfd2` | `--ui-border-tint` | 10.8 |
| `src/App.css` | `#9bb8b3` | `--ui-hover-border` | 13.9 |
| `src/App.css` | `#4b978a` | `--ui-success` | 37.3 |
| `src/App.css` | `#26806d` | `--ui-success` | 16.4 |
| `src/App.css` | `#b4c4c0` | `--ui-border-mist` | 13.2 |
| `src/App.css` | `#66827d` | `--ui-muted` | 11.1 |
| `src/App.css` | `#37756d` | `--ui-success` | 17.7 |
| `src/App.css` | `#4c8b69` | `--ui-success` | 31.3 |
| `src/App.css` | `#6d7b78` | `--ui-muted` | 10.8 |
| `src/App.css` | `#277a6f` | `--ui-brand-strong` | 13.9 |
| `src/App.css` | `#7d8b87` | `--ui-icon-muted` | 15.6 |
| `src/App.css` | `#7c8986` | `--ui-muted` | 14.9 |
| `src/App.css` | `#1b8179` | `--ui-success` | 23 |
| `src/App.css` | `#48615d` | `--ui-ink-soft` | 14.1 |
| `src/App.css` | `#9abbb4` | `--ui-hover-border` | 11 |
| `src/App.css` | `#7b8986` | `--ui-muted` | 14.1 |
| `src/App.css` | `#2f7c61` | `--ui-brand-strong` | 20.6 |
| `src/App.css` | `#936e2f` | `--ui-warning-text` | 15.8 |
| `src/App.css` | `#5d59a0` | `--ui-text-tertiary` | 36.6 |
| `src/App.css` | `#efedff` | `--ui-bg` | 14.4 |
| `src/App.css` | `#3f6e92` | `--ui-success` | 35.3 |
| `src/App.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/App.css` | `#a1afac` | `--ui-ink-faint` | 14.5 |
| `src/components/CustomerInfoRow.css` | `#16704d` | `--ui-brand-link` | 20.4 |
| `src/components/CustomerInfoRow.css` | `#394b44` | `--ui-ink-strong` | 10.9 |
| `src/components/DashboardFinanceSummary.css` | `#16756b` | `--ui-brand-strong` | 10.3 |
| `src/components/DispatchDocumentDetails.css` | `#16734e` | `--ui-brand-link` | 19.2 |
| `src/components/DispatchDocumentDetails.css` | `#b7ddc5` | `--ui-border-tint` | 12.2 |
| `src/components/InventoryPanel.css` | `#805400` | `--ui-warning` | 52.8 |
| `src/components/InventoryPanel.css` | `#fff3d6` | `--ui-warning-soft` | 17.1 |
| `src/components/InventoryPanel.css` | `#176342` | `--ui-brand-dark` | 22.6 |
| `src/components/InventoryPanel.css` | `#a13636` | `--ui-danger-muted` | 31.3 |
| `src/components/InventoryPanel.css` | `#176a8a` | `--ui-payroll-teal` | 25.9 |
| `src/components/InventoryPanel.css` | `#6f9b83` | `--ui-icon-muted` | 20.2 |
| `src/components/InventoryPanel.css` | `#a53030` | `--ui-danger-dark` | 31.1 |
| `src/components/InventoryPanel.css` | `#286648` | `--ui-sidebar-hover` | 23.4 |
| `src/components/InvoiceLedger.css` | `#c62d3e` | `--ui-danger` | 33.3 |
| `src/components/InvoiceLedger.css` | `#a23c27` | `--ui-danger-dark` | 34.3 |
| `src/components/InvoiceLedger.css` | `#245b50` | `--ui-sidebar-hover` | 15.3 |
| `src/components/InvoiceLedger.css` | `#26785f` | `--ui-brand-strong` | 13.4 |
| `src/components/InvoiceLedger.css` | `#176342` | `--ui-brand-dark` | 22.6 |
| `src/components/InvoiceLedger.css` | `#a13636` | `--ui-danger-muted` | 31.3 |
| `src/components/InvoiceLedger.css` | `#a4adaa` | `--ui-ink-faint` | 14.1 |
| `src/components/PayrollPanel.css` | `#18181b` | `--ui-overlay` | 16.3 |
| `src/components/PayrollPanel.css` | `#0369a1` | `--ui-payroll-teal` | 30.8 |
| `src/components/PayrollPanel.css` | `#71717a` | `--ui-text-tertiary` | 15.6 |
| `src/components/PurchaseSourcePicker.css` | `#c93434` | `--ui-danger` | 27.4 |
| `src/dashboard-overrides.css` | `#b4c4c0` | `--ui-border-mist` | 13.2 |
| `src/dashboard-overrides.css` | `#a1afac` | `--ui-ink-faint` | 14.5 |
| `src/dashboard-overrides.css` | `#7a8a87` | `--ui-muted` | 14.5 |
| `src/dashboard-overrides.css` | `#425451` | `--ui-sidebar-hover` | 17.3 |
| `src/mobile-overrides.css` | `#24685f` | `--ui-brand-strong` | 13.7 |
| `src/record-attachments.css` | `#3d7169` | `--ui-ink-soft` | 23.4 |
| `src/region-directory.css` | `#a0b4ae` | `--ui-ink-faint` | 18.8 |
| `src/region-directory.css` | `#2e625c` | `--ui-sidebar-hover` | 16.4 |
| `src/styles.css` | `#27313a` | `--ui-ink-input` | 14.1 |
| `src/styles.css` | `#b8dfd2` | `--ui-border-tint` | 10.8 |
| `src/styles.css` | `#9bb8b3` | `--ui-hover-border` | 13.9 |
| `src/styles.css` | `#4b978a` | `--ui-success` | 37.3 |
| `src/styles.css` | `#26806d` | `--ui-success` | 16.4 |
| `src/styles.css` | `#b4c4c0` | `--ui-border-mist` | 13.2 |
| `src/styles.css` | `#66827d` | `--ui-muted` | 11.1 |
| `src/styles.css` | `#37756d` | `--ui-success` | 17.7 |
| `src/styles.css` | `#4c8b69` | `--ui-success` | 31.3 |
| `src/styles.css` | `#6d7b78` | `--ui-muted` | 10.8 |
| `src/styles.css` | `#277a6f` | `--ui-brand-strong` | 13.9 |
| `src/styles.css` | `#7d8b87` | `--ui-icon-muted` | 15.6 |
| `src/styles.css` | `#7c8986` | `--ui-muted` | 14.9 |
| `src/styles.css` | `#1b8179` | `--ui-success` | 23 |
| `src/styles.css` | `#48615d` | `--ui-ink-soft` | 14.1 |
| `src/styles.css` | `#9abbb4` | `--ui-hover-border` | 11 |
| `src/styles.css` | `#7b8986` | `--ui-muted` | 14.1 |
| `src/styles.css` | `#2f7c61` | `--ui-brand-strong` | 20.6 |
| `src/styles.css` | `#936e2f` | `--ui-warning-text` | 15.8 |
| `src/styles.css` | `#5d59a0` | `--ui-text-tertiary` | 36.6 |
| `src/styles.css` | `#efedff` | `--ui-bg` | 14.4 |
| `src/styles.css` | `#3f6e92` | `--ui-success` | 35.3 |
| `src/styles.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/styles.css` | `#a1afac` | `--ui-ink-faint` | 14.5 |
| `src/ui-ux-overrides.css` | `#e7bf68` | `--ui-gold` | 10.4 |
| `src/ui-ux-overrides.css` | `#617a74` | `--ui-ink-muted` | 11 |
| `src/ui-ux-overrides.css` | `#298565` | `--ui-success` | 21.2 |
| `src/ui-ux-overrides.css` | `#a9d5c9` | `--ui-border-mist` | 13.9 |
| `src/ui-ux-overrides.css` | `#9d3d3d` | `--ui-danger-muted` | 22.2 |
| `src/ui-ux-overrides.css` | `#aab8b4` | `--ui-border-table` | 14.3 |
| `src/ui-ux-overrides.css` | `#167c4b` | `--ui-success-strong` | 14.6 |
| `src/ui-ux-overrides.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/ui-ux-overrides.css` | `#fecaca` | `--ui-danger-border` | 14.3 |

