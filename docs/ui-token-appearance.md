# 候选色在基线截图中的可见性

扫描 `docs/ui-baseline/*.png` 的精确 RGB 像素，判断候选色是否在截图里出现过（只对纯色填充有效，文字抗锯齿会混色）。

主表 88 条：截图可见 **30 条**，未见 **58 条**（未见不等于未使用，可能只在未截图的页面/状态下出现）。

## 截图可见

| 文件 | 原色 | 次数 | 最近令牌 | 距离 | 出现在 |
| --- | --- | --- | --- | --- | --- |
| `src/App.css` | `#102a2b` | 6 | `--ui-ink` | 13.0 | borrowing, funds-accounts, inventory, invoice-ledger, overview |
| `src/App.css` | `#86aaa4` | 5 | `--ui-muted` | 58.4 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/App.css` | `#1f7168` | 4 | `--ui-brand` | 10.8 | overview |
| `src/App.css` | `#173a3b` | 4 | `--ui-ink` | 13.7 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/App.css` | `#e4b960` | 4 | `--ui-danger-border` | 105.8 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/App.css` | `#c45e59` | 3 | `--ui-danger` | 22.8 | overview |
| `src/App.css` | `#b9d5ce` | 2 | `--ui-border-strong` | 16.8 | funds-accounts, invoice-ledger |
| `src/App.css` | `#315454` | 2 | `--ui-brand-dark` | 34.8 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/App.css` | `#a8c9c2` | 2 | `--ui-border-strong` | 40.6 | overview |
| `src/App.css` | `#8d9997` | 2 | `--ui-muted` | 43.5 | borrowing |
| `src/dashboard-overrides.css` | `#b9d5ce` | 2 | `--ui-border-strong` | 16.8 | funds-accounts, invoice-ledger |
| `src/styles.css` | `#102a2b` | 6 | `--ui-ink` | 13.0 | borrowing, funds-accounts, inventory, invoice-ledger, overview |
| `src/styles.css` | `#86aaa4` | 5 | `--ui-muted` | 58.4 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/styles.css` | `#1f7168` | 4 | `--ui-brand` | 10.8 | overview |
| `src/styles.css` | `#173a3b` | 4 | `--ui-ink` | 13.7 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/styles.css` | `#e4b960` | 4 | `--ui-danger-border` | 105.8 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/styles.css` | `#c45e59` | 3 | `--ui-danger` | 22.8 | overview |
| `src/styles.css` | `#315454` | 2 | `--ui-brand-dark` | 34.8 | borrowing, funds-accounts, inventory, invoice-ledger |
| `src/styles.css` | `#a8c9c2` | 2 | `--ui-border-strong` | 40.6 | overview |
| `src/styles.css` | `#8d9997` | 2 | `--ui-muted` | 43.5 | borrowing |
| `src/ui-ux-overrides.css` | `#d5e3df` | 3 | `--ui-border` | 13.6 | borrowing, funds-accounts, inventory, invoice-ledger, overview |
| `src/ui-ux-overrides.css` | `#000` | 3 | `--ui-ink` | 73.7 | borrowing, funds-accounts, invoice-ledger |
| `src/ui-ux-overrides.css` | `#1f7168` | 2 | `--ui-brand` | 10.8 | overview |
| `src/components/FundsAccounts.css` | `#08755b` | 4 | `--ui-brand` | 20.1 | funds-accounts, invoice-ledger |
| `src/components/FundsAccounts.css` | `#64726d` | 4 | `--ui-ink-soft` | 22.5 | funds-accounts, invoice-ledger |
| `src/components/FundsAccounts.css` | `#273f3c` | 2 | `--ui-ink` | 22.6 | funds-accounts |
| `src/components/InventoryPanel.css` | `#d4dfda` | 8 | `--ui-border-strong` | 14.5 | borrowing, funds-accounts, invoice-ledger |
| `src/components/InventoryPanel.css` | `#254b3c` | 2 | `--ui-brand-dark` | 28.4 | borrowing, funds-accounts, invoice-ledger |
| `src/components/InvoiceLedger.css` | `#08755b` | 5 | `--ui-brand` | 20.1 | funds-accounts, invoice-ledger |
| `src/components/InvoiceLedger.css` | `#64726d` | 2 | `--ui-ink-soft` | 22.5 | funds-accounts, invoice-ledger |

## 截图中未见

| 文件 | 原色 | 次数 | 最近令牌 | 距离 |
| --- | --- | --- | --- | --- |
| `src/App.css` | `#273b3a` | 5 | `--ui-ink` | 19.4 |
| `src/App.css` | `#304543` | 5 | `--ui-ink` | 35.4 |
| `src/App.css` | `#687773` | 4 | `--ui-muted` | 18.6 |
| `src/App.css` | `#27736a` | 3 | `--ui-brand` | 18.9 |
| `src/App.css` | `#8b9996` | 3 | `--ui-muted` | 41.7 |
| `src/App.css` | `#8c9996` | 3 | `--ui-muted` | 42.3 |
| `src/App.css` | `#94a09d` | 3 | `--ui-muted` | 55.0 |
| `src/App.css` | `#226c64` | 2 | `--ui-brand` | 11.0 |
| `src/App.css` | `#243739` | 2 | `--ui-ink` | 15.1 |
| `src/App.css` | `#1b4444` | 2 | `--ui-brand-dark` | 19.8 |
| `src/App.css` | `#a34e4a` | 2 | `--ui-danger` | 21.4 |
| `src/App.css` | `#1d4141` | 2 | `--ui-ink` | 23.0 |
| `src/App.css` | `#7d9791` | 2 | `--ui-muted` | 30.1 |
| `src/App.css` | `#8d9b98` | 2 | `--ui-muted` | 45.1 |
| `src/App.css` | `#9aa6a3` | 2 | `--ui-muted` | 65.4 |
| `src/dashboard-overrides.css` | `#8b9996` | 6 | `--ui-muted` | 41.7 |
| `src/dashboard-overrides.css` | `#2d4140` | 3 | `--ui-ink` | 29.7 |
| `src/record-attachments.css` | `#91a7a1` | 3 | `--ui-muted` | 59.5 |
| `src/record-attachments.css` | `#a07633` | 2 | `--ui-danger` | 53.9 |
| `src/styles.css` | `#273b3a` | 5 | `--ui-ink` | 19.4 |
| `src/styles.css` | `#304543` | 5 | `--ui-ink` | 35.4 |
| `src/styles.css` | `#687773` | 4 | `--ui-muted` | 18.6 |
| `src/styles.css` | `#27736a` | 3 | `--ui-brand` | 18.9 |
| `src/styles.css` | `#8b9996` | 3 | `--ui-muted` | 41.7 |
| `src/styles.css` | `#8c9996` | 3 | `--ui-muted` | 42.3 |
| `src/styles.css` | `#94a09d` | 3 | `--ui-muted` | 55.0 |
| `src/styles.css` | `#226c64` | 2 | `--ui-brand` | 11.0 |
| `src/styles.css` | `#243739` | 2 | `--ui-ink` | 15.1 |
| `src/styles.css` | `#1b4444` | 2 | `--ui-brand-dark` | 19.8 |
| `src/styles.css` | `#a34e4a` | 2 | `--ui-danger` | 21.4 |
| `src/styles.css` | `#1d4141` | 2 | `--ui-ink` | 23.0 |
| `src/styles.css` | `#7d9791` | 2 | `--ui-muted` | 30.1 |
| `src/styles.css` | `#8d9b98` | 2 | `--ui-muted` | 45.1 |
| `src/styles.css` | `#9aa6a3` | 2 | `--ui-muted` | 65.4 |
| `src/ui-ux-overrides.css` | `#273b3a` | 3 | `--ui-ink` | 19.4 |
| `src/ui-ux-overrides.css` | `#263f3b` | 3 | `--ui-ink` | 21.4 |
| `src/ui-ux-overrides.css` | `#2d4541` | 2 | `--ui-ink` | 32.4 |
| `src/ui-ux-overrides.css` | `#304543` | 2 | `--ui-ink` | 35.4 |
| `src/ui-ux-overrides.css` | `#8c9996` | 2 | `--ui-muted` | 42.3 |
| `src/ui-ux-overrides.css` | `#79aaa1` | 2 | `--ui-muted` | 53.0 |
| `src/ui-ux-overrides.css` | `#9cc4ba` | 2 | `--ui-border-strong` | 55.7 |
| `src/ui-ux-overrides.css` | `#dc2626` | 2 | `--ui-warning` | 66.8 |
| `src/ui-ux-overrides.css` | `#8db8ae` | 2 | `--ui-muted` | 76.8 |
| `src/components/DashboardFinanceSummary.css` | `#243739` | 2 | `--ui-ink` | 15.1 |
| `src/components/DispatchDocumentDetails.css` | `#d6dfd9` | 6 | `--ui-border-strong` | 16.0 |
| `src/components/DispatchDocumentDetails.css` | `#69776f` | 3 | `--ui-muted` | 20.8 |
| `src/components/InventoryPanel.css` | `#25372c` | 5 | `--ui-ink` | 13.6 |
| `src/components/InventoryPanel.css` | `#b42318` | 3 | `--ui-warning` | 50.3 |
| `src/components/InventoryPanel.css` | `#d1d5db` | 2 | `--ui-border-strong` | 13.1 |
| `src/components/InventoryPanel.css` | `#17281e66` | 2 | `--ui-ink` | 20.7 |
| `src/components/InvoiceLedger.css` | `#a7b8c2` | 2 | `--ui-border-strong` | 51.1 |
| `src/components/PayrollPanel.css` | `#27272a` | 4 | `--ui-ink` | 18.8 |
| `src/components/PayrollPanel.css` | `#52525b` | 4 | `--ui-ink-soft` | 23.8 |
| `src/components/PayrollPanel.css` | `#087f8c` | 3 | `--ui-success` | 46.6 |
| `src/components/PayrollPanel.css` | `#b91c1c` | 3 | `--ui-warning` | 58.4 |
| `src/components/PayrollPanel.css` | `#d4d4d8` | 2 | `--ui-border-strong` | 15.1 |
| `src/components/PayrollPanel.css` | `#15803d` | 2 | `--ui-brand` | 44.3 |
| `src/components/PurchaseSourcePicker.css` | `#667085` | 2 | `--ui-muted` | 23.0 |
