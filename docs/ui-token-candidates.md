# UI 令牌候选清单（按页面，待视觉核对）

由 `node scripts/audit-token-candidates.mjs` 生成：只列「RGB 距离 > 10」的颜色，按文件分组、按次数排序。
这些颜色已超出「近同色」范围，替换会改变观感；勾掉一条前必须先在该页面对照截图。

核对方法：打开对应页 → 截图 → 对照「最近令牌」看是否同色同义 → 是则替换并在 `docs/ui-token-map.md` 记一行 → 重跑 `npm run gate`。

主表：34 条（出现 ≥ 2 次）、累计 88 次，分布在 8 个 CSS 文件。单次出现的 139 条见文末附录，优先级最低。

## src/App.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#304543` | 5 | `--ui-ink-input` | `#273f3c` | 12.9 |
| `#94a09d` | 3 | `--ui-sidebar-muted-strong` | `#8d9997` | 11.6 |
| `#1d4141` | 2 | `--ui-sidebar-raised` | `#173a3b` | 11 |
| `#1b4444` | 2 | `--ui-sidebar-raised` | `#173a3b` | 14 |
| `#7d9791` | 2 | `--ui-sidebar-muted-strong` | `#8d9997` | 17.2 |
| `#9aa6a3` | 2 | `--ui-sidebar-muted` | `#86aaa4` | 20.4 |
| `#a34e4a` | 2 | `--ui-danger` | `#b84e4e` | 21.4 |

## src/record-attachments.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#91a7a1` | 3 | `--ui-sidebar-muted` | `#86aaa4` | 11.8 |
| `#a07633` | 2 | `--ui-danger` | `#b84e4e` | 53.9 |

## src/styles.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#304543` | 5 | `--ui-ink-input` | `#273f3c` | 12.9 |
| `#94a09d` | 3 | `--ui-sidebar-muted-strong` | `#8d9997` | 11.6 |
| `#1d4141` | 2 | `--ui-sidebar-raised` | `#173a3b` | 11 |
| `#1b4444` | 2 | `--ui-sidebar-raised` | `#173a3b` | 14 |
| `#7d9791` | 2 | `--ui-sidebar-muted-strong` | `#8d9997` | 17.2 |
| `#9aa6a3` | 2 | `--ui-sidebar-muted` | `#86aaa4` | 20.4 |
| `#a34e4a` | 2 | `--ui-danger` | `#b84e4e` | 21.4 |

## src/ui-ux-overrides.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#000` | 3 | `--ui-sidebar` | `#102a2b` | 62.2 |
| `#304543` | 2 | `--ui-ink-input` | `#273f3c` | 12.9 |
| `#79aaa1` | 2 | `--ui-sidebar-muted` | `#86aaa4` | 13.3 |
| `#9cc4ba` | 2 | `--ui-border-mist` | `#a8c9c2` | 15.3 |
| `#8db8ae` | 2 | `--ui-sidebar-muted` | `#86aaa4` | 18.6 |
| `#dc2626` | 2 | `--ui-warning` | `#b45309` | 66.8 |

## src/components/InventoryPanel.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#25372c` | 5 | `--ui-ink` | `#193230` | 13.6 |
| `#b42318` | 3 | `--ui-warning` | `#b45309` | 50.3 |
| `#d1d5db` | 2 | `--ui-border-soft-2` | `#d4dfda` | 10.5 |
| `#17281e66` | 2 | `--ui-sidebar` | `#102a2b` | 14.9 |

## src/components/InvoiceLedger.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#a7b8c2` | 2 | `--ui-border-mist` | `#a8c9c2` | 17 |

## src/components/PayrollPanel.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#27272a` | 4 | `--ui-ink` | `#193230` | 18.8 |
| `#52525b` | 4 | `--ui-ink-soft` | `#526864` | 23.8 |
| `#087f8c` | 3 | `--ui-brand-strong` | `#1f7168` | 45 |
| `#b91c1c` | 3 | `--ui-warning` | `#b45309` | 58.4 |
| `#d4d4d8` | 2 | `--ui-border-soft-2` | `#d4dfda` | 11.2 |
| `#15803d` | 2 | `--ui-brand-link` | `#08755b` | 34.5 |

## src/components/PurchaseSourcePicker.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#667085` | 2 | `--ui-muted` | `#71837e` | 23 |

## 附录：单次出现的颜色

| 文件 | 原色 | 最近令牌 | 距离 |
| --- | --- | --- | --- |
| `src/App.css` | `#27313a` | `--ui-ink-input` | 14.1 |
| `src/App.css` | `#b8dfd2` | `--ui-border-tint` | 10.8 |
| `src/App.css` | `#9bb8b3` | `--ui-border-mist` | 26.1 |
| `src/App.css` | `#4b978a` | `--ui-success` | 37.3 |
| `src/App.css` | `#82908f` | `--ui-sidebar-muted-strong` | 16.3 |
| `src/App.css` | `#26806d` | `--ui-success` | 16.4 |
| `src/App.css` | `#b4c4c0` | `--ui-border-mist` | 13.2 |
| `src/App.css` | `#96a19e` | `--ui-sidebar-muted-strong` | 13.9 |
| `src/App.css` | `#96a29f` | `--ui-sidebar-muted-strong` | 15 |
| `src/App.css` | `#9ba7a4` | `--ui-sidebar-muted` | 21.2 |
| `src/App.css` | `#66827d` | `--ui-muted` | 11.1 |
| `src/App.css` | `#37756d` | `--ui-success` | 17.7 |
| `src/App.css` | `#4c8b69` | `--ui-success` | 31.3 |
| `src/App.css` | `#6d7b78` | `--ui-muted` | 10.8 |
| `src/App.css` | `#277a6f` | `--ui-brand-strong` | 13.9 |
| `src/App.css` | `#7d8b87` | `--ui-muted` | 17 |
| `src/App.css` | `#a4bfba` | `--ui-border-mist` | 13.4 |
| `src/App.css` | `#7fa49d` | `--ui-sidebar-muted` | 11.6 |
| `src/App.css` | `#749791` | `--ui-sidebar-muted-strong` | 25.8 |
| `src/App.css` | `#9fc2bb` | `--ui-border-mist` | 13.4 |
| `src/App.css` | `#94b5ae` | `--ui-sidebar-muted` | 20.4 |
| `src/App.css` | `#8bb4ab` | `--ui-sidebar-muted` | 13.2 |
| `src/App.css` | `#7c8986` | `--ui-muted` | 14.9 |
| `src/App.css` | `#2f4c48` | `--ui-sidebar-hover` | 14.6 |
| `src/App.css` | `#93a09d` | `--ui-sidebar-muted-strong` | 11 |
| `src/App.css` | `#1b8179` | `--ui-success` | 23 |
| `src/App.css` | `#48615d` | `--ui-ink-soft` | 14.1 |
| `src/App.css` | `#7b9690` | `--ui-sidebar-muted-strong` | 19.5 |
| `src/App.css` | `#93bbb3` | `--ui-sidebar-muted` | 26.1 |
| `src/App.css` | `#9abbb4` | `--ui-border-mist` | 24.2 |
| `src/App.css` | `#97a5a2` | `--ui-sidebar-muted` | 17.8 |
| `src/App.css` | `#7b8986` | `--ui-muted` | 14.1 |
| `src/App.css` | `#2f7c61` | `--ui-brand-strong` | 20.6 |
| `src/App.css` | `#936e2f` | `--ui-warning` | 57.1 |
| `src/App.css` | `#a84e4e` | `--ui-danger` | 16 |
| `src/App.css` | `#5d59a0` | `--ui-ink-muted` | 57.2 |
| `src/App.css` | `#efedff` | `--ui-bg` | 14.4 |
| `src/App.css` | `#3f6e92` | `--ui-success` | 35.3 |
| `src/App.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/App.css` | `#a1afac` | `--ui-sidebar-muted` | 28.6 |
| `src/components/CustomerInfoRow.css` | `#16704d` | `--ui-brand-link` | 20.4 |
| `src/components/CustomerInfoRow.css` | `#394b44` | `--ui-sidebar-hover` | 20 |
| `src/components/DashboardFinanceSummary.css` | `#16756b` | `--ui-brand-strong` | 10.3 |
| `src/components/DispatchDocumentDetails.css` | `#16734e` | `--ui-brand-link` | 19.2 |
| `src/components/DispatchDocumentDetails.css` | `#b7ddc5` | `--ui-border-tint` | 12.2 |
| `src/components/DispatchDocumentDetails.css` | `#b42318` | `--ui-warning` | 50.3 |
| `src/components/FundsAccounts.css` | `#15803d` | `--ui-brand-link` | 34.5 |
| `src/components/InventoryPanel.css` | `#805400` | `--ui-warning` | 52.8 |
| `src/components/InventoryPanel.css` | `#fff3d6` | `--ui-warning-soft` | 17.1 |
| `src/components/InventoryPanel.css` | `#176342` | `--ui-brand-dark` | 22.6 |
| `src/components/InventoryPanel.css` | `#a13636` | `--ui-danger` | 41 |
| `src/components/InventoryPanel.css` | `#176a8a` | `--ui-brand-strong` | 35.6 |
| `src/components/InventoryPanel.css` | `#6f9b83` | `--ui-muted` | 24.6 |
| `src/components/InventoryPanel.css` | `#a53030` | `--ui-danger` | 46.5 |
| `src/components/InventoryPanel.css` | `#286648` | `--ui-sidebar-hover` | 23.4 |
| `src/components/InvoiceLedger.css` | `#c62d3e` | `--ui-danger` | 39.3 |
| `src/components/InvoiceLedger.css` | `#a23c27` | `--ui-warning` | 41.9 |
| `src/components/InvoiceLedger.css` | `#245b50` | `--ui-sidebar-hover` | 15.3 |
| `src/components/InvoiceLedger.css` | `#8bb5a7` | `--ui-sidebar-muted` | 12.4 |
| `src/components/InvoiceLedger.css` | `#26785f` | `--ui-brand-strong` | 13.4 |
| `src/components/InvoiceLedger.css` | `#176342` | `--ui-brand-dark` | 22.6 |
| `src/components/InvoiceLedger.css` | `#a13636` | `--ui-danger` | 41 |
| `src/components/InvoiceLedger.css` | `#a4adaa` | `--ui-sidebar-muted` | 30.7 |
| `src/components/PayrollPanel.css` | `#18181b` | `--ui-sidebar` | 25.4 |
| `src/components/PayrollPanel.css` | `#dc2626` | `--ui-warning` | 66.8 |
| `src/components/PayrollPanel.css` | `#0369a1` | `--ui-brand-strong` | 64 |
| `src/components/PayrollPanel.css` | `#71717a` | `--ui-muted` | 18.4 |
| `src/components/PurchaseSourcePicker.css` | `#c93434` | `--ui-danger` | 40.5 |
| `src/dashboard-overrides.css` | `#b4c4c0` | `--ui-border-mist` | 13.2 |
| `src/dashboard-overrides.css` | `#a1afac` | `--ui-sidebar-muted` | 28.6 |
| `src/dashboard-overrides.css` | `#7a8a87` | `--ui-muted` | 14.5 |
| `src/dashboard-overrides.css` | `#77aaa0` | `--ui-sidebar-muted` | 15.5 |
| `src/dashboard-overrides.css` | `#425451` | `--ui-sidebar-hover` | 17.3 |
| `src/mobile-overrides.css` | `#24685f` | `--ui-brand-strong` | 13.7 |
| `src/record-attachments.css` | `#344a47` | `--ui-sidebar-hover` | 16.7 |
| `src/record-attachments.css` | `#83928f` | `--ui-sidebar-muted-strong` | 14.6 |
| `src/record-attachments.css` | `#3d7169` | `--ui-ink-soft` | 23.4 |
| `src/record-attachments.css` | `#dc2626` | `--ui-warning` | 66.8 |
| `src/region-directory.css` | `#7d918c` | `--ui-sidebar-muted-strong` | 21 |
| `src/region-directory.css` | `#a0b4ae` | `--ui-sidebar-muted` | 29.6 |
| `src/region-directory.css` | `#2e625c` | `--ui-sidebar-hover` | 16.4 |
| `src/region-directory.css` | `#94a09d` | `--ui-sidebar-muted-strong` | 11.6 |
| `src/region-directory.css` | `#7c918c` | `--ui-sidebar-muted-strong` | 21.8 |
| `src/region-directory.css` | `#9aa8a4` | `--ui-sidebar-muted` | 20.1 |
| `src/region-directory.css` | `#97a5a2` | `--ui-sidebar-muted` | 17.8 |
| `src/styles.css` | `#27313a` | `--ui-ink-input` | 14.1 |
| `src/styles.css` | `#b8dfd2` | `--ui-border-tint` | 10.8 |
| `src/styles.css` | `#9bb8b3` | `--ui-border-mist` | 26.1 |
| `src/styles.css` | `#4b978a` | `--ui-success` | 37.3 |
| `src/styles.css` | `#82908f` | `--ui-sidebar-muted-strong` | 16.3 |
| `src/styles.css` | `#26806d` | `--ui-success` | 16.4 |
| `src/styles.css` | `#b4c4c0` | `--ui-border-mist` | 13.2 |
| `src/styles.css` | `#96a19e` | `--ui-sidebar-muted-strong` | 13.9 |
| `src/styles.css` | `#96a29f` | `--ui-sidebar-muted-strong` | 15 |
| `src/styles.css` | `#9ba7a4` | `--ui-sidebar-muted` | 21.2 |
| `src/styles.css` | `#66827d` | `--ui-muted` | 11.1 |
| `src/styles.css` | `#37756d` | `--ui-success` | 17.7 |
| `src/styles.css` | `#4c8b69` | `--ui-success` | 31.3 |
| `src/styles.css` | `#6d7b78` | `--ui-muted` | 10.8 |
| `src/styles.css` | `#277a6f` | `--ui-brand-strong` | 13.9 |
| `src/styles.css` | `#7d8b87` | `--ui-muted` | 17 |
| `src/styles.css` | `#a4bfba` | `--ui-border-mist` | 13.4 |
| `src/styles.css` | `#7fa49d` | `--ui-sidebar-muted` | 11.6 |
| `src/styles.css` | `#749791` | `--ui-sidebar-muted-strong` | 25.8 |
| `src/styles.css` | `#9fc2bb` | `--ui-border-mist` | 13.4 |
| `src/styles.css` | `#94b5ae` | `--ui-sidebar-muted` | 20.4 |
| `src/styles.css` | `#8bb4ab` | `--ui-sidebar-muted` | 13.2 |
| `src/styles.css` | `#7c8986` | `--ui-muted` | 14.9 |
| `src/styles.css` | `#2f4c48` | `--ui-sidebar-hover` | 14.6 |
| `src/styles.css` | `#93a09d` | `--ui-sidebar-muted-strong` | 11 |
| `src/styles.css` | `#1b8179` | `--ui-success` | 23 |
| `src/styles.css` | `#48615d` | `--ui-ink-soft` | 14.1 |
| `src/styles.css` | `#7b9690` | `--ui-sidebar-muted-strong` | 19.5 |
| `src/styles.css` | `#93bbb3` | `--ui-sidebar-muted` | 26.1 |
| `src/styles.css` | `#9abbb4` | `--ui-border-mist` | 24.2 |
| `src/styles.css` | `#97a5a2` | `--ui-sidebar-muted` | 17.8 |
| `src/styles.css` | `#7b8986` | `--ui-muted` | 14.1 |
| `src/styles.css` | `#2f7c61` | `--ui-brand-strong` | 20.6 |
| `src/styles.css` | `#936e2f` | `--ui-warning` | 57.1 |
| `src/styles.css` | `#a84e4e` | `--ui-danger` | 16 |
| `src/styles.css` | `#5d59a0` | `--ui-ink-muted` | 57.2 |
| `src/styles.css` | `#efedff` | `--ui-bg` | 14.4 |
| `src/styles.css` | `#3f6e92` | `--ui-success` | 35.3 |
| `src/styles.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/styles.css` | `#a1afac` | `--ui-sidebar-muted` | 28.6 |
| `src/ui-ux-overrides.css` | `#174b49` | `--ui-brand-dark` | 10.8 |
| `src/ui-ux-overrides.css` | `#e7bf68` | `--ui-gold` | 10.4 |
| `src/ui-ux-overrides.css` | `#617a74` | `--ui-ink-muted` | 11 |
| `src/ui-ux-overrides.css` | `#298565` | `--ui-success` | 21.2 |
| `src/ui-ux-overrides.css` | `#a9d5c9` | `--ui-border-mist` | 13.9 |
| `src/ui-ux-overrides.css` | `#9d3d3d` | `--ui-danger` | 36.2 |
| `src/ui-ux-overrides.css` | `#aab8b4` | `--ui-border-mist` | 22.1 |
| `src/ui-ux-overrides.css` | `#8fbeb3` | `--ui-sidebar-muted` | 26.6 |
| `src/ui-ux-overrides.css` | `#2f4945` | `--ui-brand-deep` | 13.6 |
| `src/ui-ux-overrides.css` | `#167c4b` | `--ui-brand-link` | 22.4 |
| `src/ui-ux-overrides.css` | `#b42318` | `--ui-warning` | 50.3 |
| `src/ui-ux-overrides.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/ui-ux-overrides.css` | `#b91c1c` | `--ui-warning` | 58.4 |
| `src/ui-ux-overrides.css` | `#fecaca` | `--ui-danger-border` | 14.3 |

