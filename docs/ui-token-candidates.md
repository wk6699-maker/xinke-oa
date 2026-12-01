# UI 令牌候选清单（按页面，待视觉核对）

由 `node scripts/audit-token-candidates.mjs` 生成：只列「RGB 距离 > 10」的颜色，按文件分组、按次数排序。
这些颜色已超出「近同色」范围，替换会改变观感；勾掉一条前必须先在该页面对照截图。

核对方法：打开对应页 → 截图 → 对照「最近令牌」看是否同色同义 → 是则替换并在 `docs/ui-token-map.md` 记一行 → 重跑 `npm run gate`。

主表：88 条（出现 ≥ 2 次）、累计 266 次，分布在 12 个 CSS 文件。单次出现的 214 条见文末附录，优先级最低。

## src/App.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#102a2b` | 6 | `--ui-ink` | `#193230` | 13 |
| `#273b3a` | 5 | `--ui-ink` | `#193230` | 19.4 |
| `#304543` | 5 | `--ui-ink` | `#193230` | 35.4 |
| `#86aaa4` | 5 | `--ui-muted` | `#71837e` | 58.4 |
| `#1f7168` | 4 | `--ui-brand` | `#176b64` | 10.8 |
| `#173a3b` | 4 | `--ui-ink` | `#193230` | 13.7 |
| `#687773` | 4 | `--ui-muted` | `#71837e` | 18.6 |
| `#e4b960` | 4 | `--ui-danger-border` | `#f0c8c8` | 105.8 |
| `#27736a` | 3 | `--ui-brand` | `#176b64` | 18.9 |
| `#c45e59` | 3 | `--ui-danger` | `#b84e4e` | 22.8 |
| `#8b9996` | 3 | `--ui-muted` | `#71837e` | 41.7 |
| `#8c9996` | 3 | `--ui-muted` | `#71837e` | 42.3 |
| `#94a09d` | 3 | `--ui-muted` | `#71837e` | 55 |
| `#226c64` | 2 | `--ui-brand` | `#176b64` | 11 |
| `#243739` | 2 | `--ui-ink` | `#193230` | 15.1 |
| `#b9d5ce` | 2 | `--ui-border-strong` | `#c7dbd5` | 16.8 |
| `#1b4444` | 2 | `--ui-brand-dark` | `#0f514d` | 19.8 |
| `#a34e4a` | 2 | `--ui-danger` | `#b84e4e` | 21.4 |
| `#1d4141` | 2 | `--ui-ink` | `#193230` | 23 |
| `#7d9791` | 2 | `--ui-muted` | `#71837e` | 30.1 |
| `#315454` | 2 | `--ui-brand-dark` | `#0f514d` | 34.8 |
| `#a8c9c2` | 2 | `--ui-border-strong` | `#c7dbd5` | 40.6 |
| `#8d9997` | 2 | `--ui-muted` | `#71837e` | 43.5 |
| `#8d9b98` | 2 | `--ui-muted` | `#71837e` | 45.1 |
| `#9aa6a3` | 2 | `--ui-muted` | `#71837e` | 65.4 |

## src/dashboard-overrides.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#8b9996` | 6 | `--ui-muted` | `#71837e` | 41.7 |
| `#2d4140` | 3 | `--ui-ink` | `#193230` | 29.7 |
| `#b9d5ce` | 2 | `--ui-border-strong` | `#c7dbd5` | 16.8 |

## src/record-attachments.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#91a7a1` | 3 | `--ui-muted` | `#71837e` | 59.5 |
| `#a07633` | 2 | `--ui-danger` | `#b84e4e` | 53.9 |

## src/styles.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#102a2b` | 6 | `--ui-ink` | `#193230` | 13 |
| `#273b3a` | 5 | `--ui-ink` | `#193230` | 19.4 |
| `#304543` | 5 | `--ui-ink` | `#193230` | 35.4 |
| `#86aaa4` | 5 | `--ui-muted` | `#71837e` | 58.4 |
| `#1f7168` | 4 | `--ui-brand` | `#176b64` | 10.8 |
| `#173a3b` | 4 | `--ui-ink` | `#193230` | 13.7 |
| `#687773` | 4 | `--ui-muted` | `#71837e` | 18.6 |
| `#e4b960` | 4 | `--ui-danger-border` | `#f0c8c8` | 105.8 |
| `#27736a` | 3 | `--ui-brand` | `#176b64` | 18.9 |
| `#c45e59` | 3 | `--ui-danger` | `#b84e4e` | 22.8 |
| `#8b9996` | 3 | `--ui-muted` | `#71837e` | 41.7 |
| `#8c9996` | 3 | `--ui-muted` | `#71837e` | 42.3 |
| `#94a09d` | 3 | `--ui-muted` | `#71837e` | 55 |
| `#226c64` | 2 | `--ui-brand` | `#176b64` | 11 |
| `#243739` | 2 | `--ui-ink` | `#193230` | 15.1 |
| `#1b4444` | 2 | `--ui-brand-dark` | `#0f514d` | 19.8 |
| `#a34e4a` | 2 | `--ui-danger` | `#b84e4e` | 21.4 |
| `#1d4141` | 2 | `--ui-ink` | `#193230` | 23 |
| `#7d9791` | 2 | `--ui-muted` | `#71837e` | 30.1 |
| `#315454` | 2 | `--ui-brand-dark` | `#0f514d` | 34.8 |
| `#a8c9c2` | 2 | `--ui-border-strong` | `#c7dbd5` | 40.6 |
| `#8d9997` | 2 | `--ui-muted` | `#71837e` | 43.5 |
| `#8d9b98` | 2 | `--ui-muted` | `#71837e` | 45.1 |
| `#9aa6a3` | 2 | `--ui-muted` | `#71837e` | 65.4 |

## src/ui-ux-overrides.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#d5e3df` | 3 | `--ui-border` | `#dfe9e6` | 13.6 |
| `#273b3a` | 3 | `--ui-ink` | `#193230` | 19.4 |
| `#263f3b` | 3 | `--ui-ink` | `#193230` | 21.4 |
| `#000` | 3 | `--ui-ink` | `#193230` | 73.7 |
| `#1f7168` | 2 | `--ui-brand` | `#176b64` | 10.8 |
| `#2d4541` | 2 | `--ui-ink` | `#193230` | 32.4 |
| `#304543` | 2 | `--ui-ink` | `#193230` | 35.4 |
| `#8c9996` | 2 | `--ui-muted` | `#71837e` | 42.3 |
| `#79aaa1` | 2 | `--ui-muted` | `#71837e` | 53 |
| `#9cc4ba` | 2 | `--ui-border-strong` | `#c7dbd5` | 55.7 |
| `#dc2626` | 2 | `--ui-warning` | `#b45309` | 66.8 |
| `#8db8ae` | 2 | `--ui-muted` | `#71837e` | 76.8 |

## src/components/DashboardFinanceSummary.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#243739` | 2 | `--ui-ink` | `#193230` | 15.1 |

## src/components/DispatchDocumentDetails.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#d6dfd9` | 6 | `--ui-border-strong` | `#c7dbd5` | 16 |
| `#69776f` | 3 | `--ui-muted` | `#71837e` | 20.8 |

## src/components/FundsAccounts.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#08755b` | 4 | `--ui-brand` | `#176b64` | 20.1 |
| `#64726d` | 4 | `--ui-ink-soft` | `#526864` | 22.5 |
| `#273f3c` | 2 | `--ui-ink` | `#193230` | 22.6 |

## src/components/InventoryPanel.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#d4dfda` | 8 | `--ui-border-strong` | `#c7dbd5` | 14.5 |
| `#25372c` | 5 | `--ui-ink` | `#193230` | 13.6 |
| `#b42318` | 3 | `--ui-warning` | `#b45309` | 50.3 |
| `#d1d5db` | 2 | `--ui-border-strong` | `#c7dbd5` | 13.1 |
| `#17281e66` | 2 | `--ui-ink` | `#193230` | 20.7 |
| `#254b3c` | 2 | `--ui-brand-dark` | `#0f514d` | 28.4 |

## src/components/InvoiceLedger.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#08755b` | 5 | `--ui-brand` | `#176b64` | 20.1 |
| `#64726d` | 2 | `--ui-ink-soft` | `#526864` | 22.5 |
| `#a7b8c2` | 2 | `--ui-border-strong` | `#c7dbd5` | 51.1 |

## src/components/PayrollPanel.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#27272a` | 4 | `--ui-ink` | `#193230` | 18.8 |
| `#52525b` | 4 | `--ui-ink-soft` | `#526864` | 23.8 |
| `#087f8c` | 3 | `--ui-success` | `#328278` | 46.6 |
| `#b91c1c` | 3 | `--ui-warning` | `#b45309` | 58.4 |
| `#d4d4d8` | 2 | `--ui-border-strong` | `#c7dbd5` | 15.1 |
| `#15803d` | 2 | `--ui-brand` | `#176b64` | 44.3 |

## src/components/PurchaseSourcePicker.css

| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |
| --- | --- | --- | --- | --- |
| `#667085` | 2 | `--ui-muted` | `#71837e` | 23 |

## 附录：单次出现的颜色

| 文件 | 原色 | 最近令牌 | 距离 |
| --- | --- | --- | --- |
| `src/App.css` | `#27313a` | `--ui-ink` | 17.2 |
| `src/App.css` | `#b8dfd2` | `--ui-border-strong` | 15.8 |
| `src/App.css` | `#87aaa5` | `--ui-muted` | 59.4 |
| `src/App.css` | `#9bb8b3` | `--ui-border-strong` | 65.7 |
| `src/App.css` | `#4b978a` | `--ui-success` | 37.3 |
| `src/App.css` | `#82908f` | `--ui-muted` | 27.3 |
| `src/App.css` | `#2a4140` | `--ui-ink` | 27.7 |
| `src/App.css` | `#899895` | `--ui-muted` | 39.3 |
| `src/App.css` | `#d7e2df` | `--ui-border` | 12.7 |
| `src/App.css` | `#c75b55` | `--ui-danger` | 21 |
| `src/App.css` | `#26806d` | `--ui-success` | 16.4 |
| `src/App.css` | `#23383a` | `--ui-ink` | 15.4 |
| `src/App.css` | `#b4c4c0` | `--ui-border-strong` | 36.5 |
| `src/App.css` | `#96a19e` | `--ui-muted` | 57.4 |
| `src/App.css` | `#8c9b98` | `--ui-muted` | 44.5 |
| `src/App.css` | `#5f7370` | `--ui-ink-soft` | 20.8 |
| `src/App.css` | `#96a29f` | `--ui-muted` | 58.5 |
| `src/App.css` | `#9ba7a4` | `--ui-muted` | 67.1 |
| `src/App.css` | `#66827d` | `--ui-muted` | 11.1 |
| `src/App.css` | `#909d9a` | `--ui-muted` | 49.2 |
| `src/App.css` | `#37756d` | `--ui-success` | 17.7 |
| `src/App.css` | `#4c8b69` | `--ui-success` | 31.3 |
| `src/App.css` | `#1127276b` | `--ui-ink` | 16.3 |
| `src/App.css` | `#0e242433` | `--ui-ink` | 21.5 |
| `src/App.css` | `#6d7b78` | `--ui-muted` | 10.8 |
| `src/App.css` | `#277a6f` | `--ui-success` | 16.3 |
| `src/App.css` | `#7d8b87` | `--ui-muted` | 17 |
| `src/App.css` | `#61716d` | `--ui-ink-soft` | 19.7 |
| `src/App.css` | `#203a38` | `--ui-ink` | 13.3 |
| `src/App.css` | `#bc5b57` | `--ui-danger` | 16.3 |
| `src/App.css` | `#a4bfba` | `--ui-border-strong` | 52.3 |
| `src/App.css` | `#7fa49d` | `--ui-muted` | 47.4 |
| `src/App.css` | `#749791` | `--ui-muted` | 27.7 |
| `src/App.css` | `#667673` | `--ui-muted` | 20.3 |
| `src/App.css` | `#9fc2bb` | `--ui-border-strong` | 53.9 |
| `src/App.css` | `#82aaa2` | `--ui-muted` | 55.7 |
| `src/App.css` | `#94b5ae` | `--ui-border-strong` | 74.6 |
| `src/App.css` | `#15393733` | `--ui-ink` | 10.7 |
| `src/App.css` | `#8bb4ab` | `--ui-muted` | 71.4 |
| `src/App.css` | `#7c8986` | `--ui-muted` | 14.9 |
| `src/App.css` | `#2f4c48` | `--ui-brand-dark` | 32.8 |
| `src/App.css` | `#cfe0dc` | `--ui-border-strong` | 11.7 |
| `src/App.css` | `#93a09d` | `--ui-muted` | 54.4 |
| `src/App.css` | `#1b8179` | `--ui-success` | 23 |
| `src/App.css` | `#48615d` | `--ui-ink-soft` | 14.1 |
| `src/App.css` | `#7b9690` | `--ui-muted` | 28 |
| `src/App.css` | `#93bbb3` | `--ui-border-strong` | 69.9 |
| `src/App.css` | `#9abbb4` | `--ui-border-strong` | 64.3 |
| `src/App.css` | `#97a5a2` | `--ui-muted` | 62.4 |
| `src/App.css` | `#7b8986` | `--ui-muted` | 14.1 |
| `src/App.css` | `#2f7c61` | `--ui-success` | 24 |
| `src/App.css` | `#936e2f` | `--ui-warning` | 57.1 |
| `src/App.css` | `#a84e4e` | `--ui-danger` | 16 |
| `src/App.css` | `#5d59a0` | `--ui-muted` | 57.6 |
| `src/App.css` | `#efedff` | `--ui-bg` | 14.4 |
| `src/App.css` | `#3f6e92` | `--ui-success` | 35.3 |
| `src/App.css` | `#657571` | `--ui-muted` | 22.6 |
| `src/App.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/App.css` | `#a1afac` | `--ui-border-strong` | 71.1 |
| `src/components/CustomerInfoRow.css` | `#16704d` | `--ui-brand` | 23.6 |
| `src/components/CustomerInfoRow.css` | `#394b44` | `--ui-brand-dark` | 43.4 |
| `src/components/CustomerInfoRow.css` | `#60716a` | `--ui-ink-soft` | 17.7 |
| `src/components/CustomerInfoRow.css` | `#293d34` | `--ui-ink` | 19.8 |
| `src/components/DashboardFinanceSummary.css` | `#16756b` | `--ui-brand` | 12.2 |
| `src/components/DispatchDocumentDetails.css` | `#243b36` | `--ui-ink` | 15.4 |
| `src/components/DispatchDocumentDetails.css` | `#65776f` | `--ui-muted` | 22.6 |
| `src/components/DispatchDocumentDetails.css` | `#16734e` | `--ui-brand` | 23.4 |
| `src/components/DispatchDocumentDetails.css` | `#b7ddc5` | `--ui-border-strong` | 22.7 |
| `src/components/DispatchDocumentDetails.css` | `#b42318` | `--ui-warning` | 50.3 |
| `src/components/FundsAccounts.css` | `#d4dfda` | `--ui-border-strong` | 14.5 |
| `src/components/FundsAccounts.css` | `#254b3c` | `--ui-brand-dark` | 28.4 |
| `src/components/FundsAccounts.css` | `#65716f` | `--ui-ink-soft` | 23.7 |
| `src/components/FundsAccounts.css` | `#15803d` | `--ui-brand` | 44.3 |
| `src/components/InventoryPanel.css` | `#805400` | `--ui-warning` | 52.8 |
| `src/components/InventoryPanel.css` | `#fff3d6` | `--ui-warning-soft` | 17.1 |
| `src/components/InventoryPanel.css` | `#176342` | `--ui-brand-dark` | 22.6 |
| `src/components/InventoryPanel.css` | `#a13636` | `--ui-danger` | 41 |
| `src/components/InventoryPanel.css` | `#626970` | `--ui-ink-soft` | 20 |
| `src/components/InventoryPanel.css` | `#176a8a` | `--ui-brand` | 38 |
| `src/components/InventoryPanel.css` | `#6f9b83` | `--ui-muted` | 24.6 |
| `src/components/InventoryPanel.css` | `#6a766f` | `--ui-muted` | 21 |
| `src/components/InventoryPanel.css` | `#a53030` | `--ui-danger` | 46.5 |
| `src/components/InventoryPanel.css` | `#286648` | `--ui-brand-dark` | 33 |
| `src/components/InventoryPanel.css` | `#69756e` | `--ui-muted` | 22.7 |
| `src/components/InventoryPanel.css` | `#153e3b` | `--ui-ink` | 16.8 |
| `src/components/InventoryPanel.css` | `#087f5b` | `--ui-brand` | 26.6 |
| `src/components/InvoiceLedger.css` | `#c62d3e` | `--ui-danger` | 39.3 |
| `src/components/InvoiceLedger.css` | `#a23c27` | `--ui-warning` | 41.9 |
| `src/components/InvoiceLedger.css` | `#245b50` | `--ui-brand-dark` | 23.5 |
| `src/components/InvoiceLedger.css` | `#8bb5a7` | `--ui-muted` | 69.7 |
| `src/components/InvoiceLedger.css` | `#26785f` | `--ui-brand` | 20.5 |
| `src/components/InvoiceLedger.css` | `#176342` | `--ui-brand-dark` | 22.6 |
| `src/components/InvoiceLedger.css` | `#a13636` | `--ui-danger` | 41 |
| `src/components/InvoiceLedger.css` | `#bfd5cf` | `--ui-border-strong` | 11.7 |
| `src/components/InvoiceLedger.css` | `#8a9592` | `--ui-muted` | 36.7 |
| `src/components/InvoiceLedger.css` | `#dce2df` | `--ui-border` | 10.3 |
| `src/components/InvoiceLedger.css` | `#a4adaa` | `--ui-border-strong` | 72 |
| `src/components/PayrollPanel.css` | `#18181b` | `--ui-ink` | 33.4 |
| `src/components/PayrollPanel.css` | `#dc2626` | `--ui-warning` | 66.8 |
| `src/components/PayrollPanel.css` | `#0369a1` | `--ui-brand` | 64.2 |
| `src/components/PayrollPanel.css` | `#71717a` | `--ui-muted` | 18.4 |
| `src/components/PurchaseSourcePicker.css` | `#c93434` | `--ui-danger` | 40.5 |
| `src/dashboard-overrides.css` | `#23383a` | `--ui-ink` | 15.4 |
| `src/dashboard-overrides.css` | `#b4c4c0` | `--ui-border-strong` | 36.5 |
| `src/dashboard-overrides.css` | `#243739` | `--ui-ink` | 15.1 |
| `src/dashboard-overrides.css` | `#c45e59` | `--ui-danger` | 22.8 |
| `src/dashboard-overrides.css` | `#a1afac` | `--ui-border-strong` | 71.1 |
| `src/dashboard-overrides.css` | `#7a8a87` | `--ui-muted` | 14.5 |
| `src/dashboard-overrides.css` | `#77aaa0` | `--ui-muted` | 52.1 |
| `src/dashboard-overrides.css` | `#657673` | `--ui-muted` | 20.8 |
| `src/dashboard-overrides.css` | `#223a39` | `--ui-ink` | 15 |
| `src/dashboard-overrides.css` | `#425451` | `--ui-ink-soft` | 31.9 |
| `src/mobile-overrides.css` | `#315454` | `--ui-brand-dark` | 34.8 |
| `src/mobile-overrides.css` | `#24685f` | `--ui-brand` | 14.2 |
| `src/record-attachments.css` | `#344a47` | `--ui-brand-dark` | 38.1 |
| `src/record-attachments.css` | `#83928f` | `--ui-muted` | 28.9 |
| `src/record-attachments.css` | `#879794` | `--ui-muted` | 37 |
| `src/record-attachments.css` | `#3d7169` | `--ui-ink-soft` | 23.4 |
| `src/record-attachments.css` | `#dc2626` | `--ui-warning` | 66.8 |
| `src/record-attachments.css` | `#263c35` | `--ui-ink` | 17.1 |
| `src/record-attachments.css` | `#8b9996` | `--ui-muted` | 41.7 |
| `src/region-directory.css` | `#7d918c` | `--ui-muted` | 23.2 |
| `src/region-directory.css` | `#a0b4ae` | `--ui-border-strong` | 67.5 |
| `src/region-directory.css` | `#2e625c` | `--ui-brand` | 26 |
| `src/region-directory.css` | `#94a09d` | `--ui-muted` | 55 |
| `src/region-directory.css` | `#8b9996` | `--ui-muted` | 41.7 |
| `src/region-directory.css` | `#5f746f` | `--ui-ink-soft` | 20.8 |
| `src/region-directory.css` | `#273b3a` | `--ui-ink` | 19.4 |
| `src/region-directory.css` | `#86aaa4` | `--ui-muted` | 58.4 |
| `src/region-directory.css` | `#7c918c` | `--ui-muted` | 22.6 |
| `src/region-directory.css` | `#9aa8a4` | `--ui-muted` | 67 |
| `src/region-directory.css` | `#2f5751` | `--ui-brand-dark` | 32.8 |
| `src/region-directory.css` | `#97a5a2` | `--ui-muted` | 62.4 |
| `src/styles.css` | `#27313a` | `--ui-ink` | 17.2 |
| `src/styles.css` | `#b8dfd2` | `--ui-border-strong` | 15.8 |
| `src/styles.css` | `#87aaa5` | `--ui-muted` | 59.4 |
| `src/styles.css` | `#9bb8b3` | `--ui-border-strong` | 65.7 |
| `src/styles.css` | `#4b978a` | `--ui-success` | 37.3 |
| `src/styles.css` | `#82908f` | `--ui-muted` | 27.3 |
| `src/styles.css` | `#2a4140` | `--ui-ink` | 27.7 |
| `src/styles.css` | `#899895` | `--ui-muted` | 39.3 |
| `src/styles.css` | `#d7e2df` | `--ui-border` | 12.7 |
| `src/styles.css` | `#c75b55` | `--ui-danger` | 21 |
| `src/styles.css` | `#26806d` | `--ui-success` | 16.4 |
| `src/styles.css` | `#23383a` | `--ui-ink` | 15.4 |
| `src/styles.css` | `#b4c4c0` | `--ui-border-strong` | 36.5 |
| `src/styles.css` | `#96a19e` | `--ui-muted` | 57.4 |
| `src/styles.css` | `#8c9b98` | `--ui-muted` | 44.5 |
| `src/styles.css` | `#5f7370` | `--ui-ink-soft` | 20.8 |
| `src/styles.css` | `#96a29f` | `--ui-muted` | 58.5 |
| `src/styles.css` | `#9ba7a4` | `--ui-muted` | 67.1 |
| `src/styles.css` | `#66827d` | `--ui-muted` | 11.1 |
| `src/styles.css` | `#909d9a` | `--ui-muted` | 49.2 |
| `src/styles.css` | `#37756d` | `--ui-success` | 17.7 |
| `src/styles.css` | `#4c8b69` | `--ui-success` | 31.3 |
| `src/styles.css` | `#1127276b` | `--ui-ink` | 16.3 |
| `src/styles.css` | `#0e242433` | `--ui-ink` | 21.5 |
| `src/styles.css` | `#6d7b78` | `--ui-muted` | 10.8 |
| `src/styles.css` | `#277a6f` | `--ui-success` | 16.3 |
| `src/styles.css` | `#7d8b87` | `--ui-muted` | 17 |
| `src/styles.css` | `#61716d` | `--ui-ink-soft` | 19.7 |
| `src/styles.css` | `#203a38` | `--ui-ink` | 13.3 |
| `src/styles.css` | `#bc5b57` | `--ui-danger` | 16.3 |
| `src/styles.css` | `#a4bfba` | `--ui-border-strong` | 52.3 |
| `src/styles.css` | `#7fa49d` | `--ui-muted` | 47.4 |
| `src/styles.css` | `#749791` | `--ui-muted` | 27.7 |
| `src/styles.css` | `#667673` | `--ui-muted` | 20.3 |
| `src/styles.css` | `#9fc2bb` | `--ui-border-strong` | 53.9 |
| `src/styles.css` | `#82aaa2` | `--ui-muted` | 55.7 |
| `src/styles.css` | `#94b5ae` | `--ui-border-strong` | 74.6 |
| `src/styles.css` | `#15393733` | `--ui-ink` | 10.7 |
| `src/styles.css` | `#8bb4ab` | `--ui-muted` | 71.4 |
| `src/styles.css` | `#7c8986` | `--ui-muted` | 14.9 |
| `src/styles.css` | `#2f4c48` | `--ui-brand-dark` | 32.8 |
| `src/styles.css` | `#cfe0dc` | `--ui-border-strong` | 11.7 |
| `src/styles.css` | `#93a09d` | `--ui-muted` | 54.4 |
| `src/styles.css` | `#1b8179` | `--ui-success` | 23 |
| `src/styles.css` | `#48615d` | `--ui-ink-soft` | 14.1 |
| `src/styles.css` | `#7b9690` | `--ui-muted` | 28 |
| `src/styles.css` | `#93bbb3` | `--ui-border-strong` | 69.9 |
| `src/styles.css` | `#9abbb4` | `--ui-border-strong` | 64.3 |
| `src/styles.css` | `#97a5a2` | `--ui-muted` | 62.4 |
| `src/styles.css` | `#7b8986` | `--ui-muted` | 14.1 |
| `src/styles.css` | `#2f7c61` | `--ui-success` | 24 |
| `src/styles.css` | `#936e2f` | `--ui-warning` | 57.1 |
| `src/styles.css` | `#a84e4e` | `--ui-danger` | 16 |
| `src/styles.css` | `#5d59a0` | `--ui-muted` | 57.6 |
| `src/styles.css` | `#efedff` | `--ui-bg` | 14.4 |
| `src/styles.css` | `#3f6e92` | `--ui-success` | 35.3 |
| `src/styles.css` | `#657571` | `--ui-muted` | 22.6 |
| `src/styles.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/styles.css` | `#b9d5ce` | `--ui-border-strong` | 16.8 |
| `src/styles.css` | `#a1afac` | `--ui-border-strong` | 71.1 |
| `src/ui-ux-overrides.css` | `#103b3a` | `--ui-ink` | 16.2 |
| `src/ui-ux-overrides.css` | `#a5c8c1` | `--ui-border-strong` | 43.8 |
| `src/ui-ux-overrides.css` | `#b0ccc7` | `--ui-border-strong` | 30.8 |
| `src/ui-ux-overrides.css` | `#174b49` | `--ui-brand-dark` | 10.8 |
| `src/ui-ux-overrides.css` | `#123d3b` | `--ui-ink` | 17.1 |
| `src/ui-ux-overrides.css` | `#e7bf68` | `--ui-danger-border` | 96.8 |
| `src/ui-ux-overrides.css` | `#617a74` | `--ui-muted` | 20.9 |
| `src/ui-ux-overrides.css` | `#298565` | `--ui-success` | 21.2 |
| `src/ui-ux-overrides.css` | `#a9d5c9` | `--ui-border-strong` | 32.9 |
| `src/ui-ux-overrides.css` | `#9d3d3d` | `--ui-danger` | 36.2 |
| `src/ui-ux-overrides.css` | `#102a2b` | `--ui-ink` | 13 |
| `src/ui-ux-overrides.css` | `#aab8b4` | `--ui-border-strong` | 56.2 |
| `src/ui-ux-overrides.css` | `#8fbeb3` | `--ui-border-strong` | 71.6 |
| `src/ui-ux-overrides.css` | `#2f4945` | `--ui-brand-dark` | 33.9 |
| `src/ui-ux-overrides.css` | `#687773` | `--ui-muted` | 18.6 |
| `src/ui-ux-overrides.css` | `#167c4b` | `--ui-brand` | 30.2 |
| `src/ui-ux-overrides.css` | `#b42318` | `--ui-warning` | 50.3 |
| `src/ui-ux-overrides.css` | `#8d9b98` | `--ui-muted` | 45.1 |
| `src/ui-ux-overrides.css` | `#6d8b84` | `--ui-muted` | 10.8 |
| `src/ui-ux-overrides.css` | `#b91c1c` | `--ui-warning` | 58.4 |
| `src/ui-ux-overrides.css` | `#fecaca` | `--ui-danger-border` | 14.3 |

