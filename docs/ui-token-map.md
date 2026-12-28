# UI 令牌化映射表

按页面记录：原色 → 令牌、RGB 距离、替换次数。距离 ≤ 6 的视为视觉安全；更大的进「待核对清单」，必须在页面上对照后再替换。

## src/components/FundsAccounts.css

阈值 5；替换 6 处、5 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#146b64` | `--ui-brand` | `#176b64` | 3.0 | 2 |
| `#526464` | `--ui-ink-soft` | `#526864` | 4.0 | 1 |
| `#e3e8e5` | `--ui-border` | `#dfe9e6` | 4.2 | 1 |
| `#f4f7f5` | `--ui-bg` | `#f4f7f6` | 1.0 | 1 |
| `#f0fdf4` | `--ui-success-soft` | `#edf9f4` | 5.0 | 1 |

## src/components/InventoryPanel.css

阈值 6；替换 18 处、13 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#e6f4eb` | `--ui-brand-soft` | `#e7f3ef` | 4.2 | 1 |
| `#fff` | `--ui-surface` | `#ffffff` | 0.0 | 3 |
| `#dfe9e6` | `--ui-border` | `#dfe9e6` | 0.0 | 2 |
| `#71817e` | `--ui-muted` | `#71837e` | 2.0 | 1 |
| `#328278` | `--ui-success` | `#328278` | 0.0 | 1 |
| `#e5f3eb` | `--ui-brand-soft` | `#e7f3ef` | 4.5 | 2 |
| `#e3e8e5` | `--ui-border` | `#dfe9e6` | 4.2 | 1 |
| `#f4f7f5` | `--ui-bg` | `#f4f7f6` | 1.0 | 1 |
| `#fff1f0` | `--ui-danger-soft` | `#fff0f0` | 1.0 | 1 |
| `#e1e7e3` | `--ui-border` | `#dfe9e6` | 4.1 | 1 |
| `#e9f3ed` | `--ui-brand-soft` | `#e7f3ef` | 2.8 | 1 |
| `#dce7e4` | `--ui-border` | `#dfe9e6` | 4.1 | 2 |
| `#526967` | `--ui-ink-soft` | `#526864` | 3.2 | 1 |

## 待核对清单（距离 > 6，未替换）

| 页面 | 原色 | 次数 | 最近的令牌 | 距离 | 说明 |
| --- | --- | --- | --- | --- | --- |
| FundsAccounts | `#08755b` | 4 | `--ui-brand` | 20.1 | 偏暗的绿，按钮/强调用色，需对照页面 |
| FundsAccounts | `#254b3c` | 1 | `--ui-brand-dark` | 28.4 | 深绿，表头/底部 |
| FundsAccounts | `#64726d` | 4 | `--ui-ink-soft` | 22.5 | 次级文字 |
| FundsAccounts | `#273f3c` | 2 | `--ui-ink` | 22.6 | 标题文字 |
| FundsAccounts | `#15803d` | 1 | `--ui-brand` | 44.3 | 语义绿，不能当品牌绿 |
| InventoryPanel | `#1b6661` | 3 | `--ui-brand` | 7.1 | 接近品牌绿，核对后可合 |

## src/components/InvoiceLedger.css

阈值：RGB 距离 ≤ 6；本次替换 14 处、11 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#526661` | `--ui-ink-soft` | `#526864` | 3.6 | 2 |
| `#dce7e3` | `--ui-border` | `#dfe9e6` | 4.7 | 1 |
| `#f7faf9` | `--ui-surface-muted` | `#f8fbfa` | 1.7 | 1 |
| `#edf5f1` | `--ui-success-soft` | `#edf9f4` | 5.0 | 1 |
| `#71817e` | `--ui-muted` | `#71837e` | 2.0 | 2 |
| `#f3f7f5` | `--ui-bg` | `#f4f7f6` | 1.4 | 1 |
| `#e6f4eb` | `--ui-brand-soft` | `#e7f3ef` | 4.2 | 1 |
| `#f1f8f5` | `--ui-bg` | `#f4f7f6` | 3.3 | 1 |
| `#e3f1eb` | `--ui-brand-soft` | `#e7f3ef` | 6.0 | 1 |
| `#f2f4f3` | `--ui-bg` | `#f4f7f6` | 4.7 | 1 |
| `#f2f6f8` | `--ui-bg` | `#f4f7f6` | 3.0 | 2 |

## src/components/PayrollPanel.css

阈值：RGB 距离 ≤ 6；本次替换 1 处、1 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#f4f4f5` | `--ui-bg` | `#f4f7f6` | 3.2 | 1 |

## src/components/UnpaidCostsPanel.css

阈值：RGB 距离 ≤ 6；本次替换 24 处、9 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#dfe9e6` | `--ui-border` | `#dfe9e6` | 0.0 | 5 |
| `#fff` | `--ui-surface` | `#ffffff` | 0.0 | 1 |
| `#526864` | `--ui-ink-soft` | `#526864` | 0.0 | 4 |
| `#c7dbd5` | `--ui-border-strong` | `#c7dbd5` | 0.0 | 2 |
| `#193230` | `--ui-ink` | `#193230` | 0.0 | 2 |
| `#71837e` | `--ui-muted` | `#71837e` | 0.0 | 2 |
| `#176b64` | `--ui-brand` | `#176b64` | 0.0 | 4 |
| `#75817e` | `--ui-muted` | `#71837e` | 4.5 | 1 |
| `#f8fbfa` | `--ui-surface-muted` | `#f8fbfa` | 0.0 | 3 |

## src/components/DispatchDocumentDetails.css

阈值：RGB 距离 ≤ 6；本次替换 2 处、2 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#edf8f1` | `--ui-success-soft` | `#edf9f4` | 3.2 | 1 |
| `#f1f5f2` | `--ui-bg` | `#f4f7f6` | 5.4 | 1 |

## src/components/DashboardFinanceSummary.css

阈值：RGB 距离 ≤ 6；本次替换 3 处、2 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#dfe9e6` | `--ui-border` | `#dfe9e6` | 0.0 | 1 |
| `#526864` | `--ui-ink-soft` | `#526864` | 0.0 | 2 |

## src/components/CustomerInfoRow.css

阈值：RGB 距离 ≤ 6；本次替换 0 处、0 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |

## src/App.css

阈值：RGB 距离 ≤ 10；本次替换 124 处、56 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#f5f7f8` | `--ui-bg` | `#f4f7f6` | 2.2 | 3 |
| `#d8e7e4` | `--ui-border` | `#dfe9e6` | 7.5 | 1 |
| `#eaf4f1` | `--ui-brand-soft` | `#e7f3ef` | 3.7 | 4 |
| `#e6f2ee` | `--ui-brand-soft` | `#e7f3ef` | 1.7 | 1 |
| `#e2e9e7` | `--ui-border` | `#dfe9e6` | 3.2 | 1 |
| `#172d30` | `--ui-ink` | `#193230` | 5.4 | 3 |
| `#dce7e4` | `--ui-border` | `#dfe9e6` | 4.1 | 1 |
| `#e8efed` | `--ui-brand-soft` | `#e7f3ef` | 4.6 | 1 |
| `#52615f` | `--ui-ink-soft` | `#526864` | 8.6 | 7 |
| `#1b6661` | `--ui-brand` | `#176b64` | 7.1 | 13 |
| `#edf6f3` | `--ui-success-soft` | `#edf9f4` | 3.2 | 5 |
| `#fff1ef` | `--ui-danger-soft` | `#fff0f0` | 1.4 | 2 |
| `#71817e` | `--ui-muted` | `#71837e` | 2.0 | 3 |
| `#dbe9e5` | `--ui-border` | `#dfe9e6` | 4.1 | 1 |
| `#2a8277` | `--ui-success` | `#328278` | 8.1 | 1 |
| `#778482` | `--ui-muted` | `#71837e` | 7.3 | 1 |
| `#174f4d` | `--ui-brand-dark` | `#0f514d` | 8.2 | 2 |
| `#15514d` | `--ui-brand-dark` | `#0f514d` | 6.0 | 3 |
| `#71807e` | `--ui-muted` | `#71837e` | 3.0 | 1 |
| `#edf3f1` | `--ui-brand-soft` | `#e7f3ef` | 6.3 | 1 |
| `#e0e9e6` | `--ui-border` | `#dfe9e6` | 1.0 | 2 |
| `#768481` | `--ui-muted` | `#71837e` | 5.9 | 1 |
| `#1f3335` | `--ui-ink` | `#193230` | 7.9 | 1 |
| `#edf1f0` | `--ui-brand-soft` | `#e7f3ef` | 6.4 | 11 |
| `#f0f3f2` | `--ui-bg` | `#f4f7f6` | 6.9 | 2 |
| `#f3f8f6` | `--ui-bg` | `#f4f7f6` | 1.4 | 1 |
| `#e3f0ed` | `--ui-brand-soft` | `#e7f3ef` | 5.4 | 2 |
| `#dbe6e3` | `--ui-border` | `#dfe9e6` | 5.8 | 1 |
| `#dcefeb` | `--ui-border` | `#dfe9e6` | 8.4 | 1 |
| `#778582` | `--ui-muted` | `#71837e` | 7.5 | 1 |
| `#cbdad6` | `--ui-border-strong` | `#c7dbd5` | 4.2 | 3 |
| `#f7fbfa` | `--ui-surface-muted` | `#f8fbfa` | 1.0 | 1 |
| `#f6f9f8` | `--ui-bg` | `#f4f7f6` | 3.5 | 1 |
| `#e5eeeb` | `--ui-brand-soft` | `#e7f3ef` | 6.7 | 4 |
| `#edf2f0` | `--ui-brand-soft` | `#e7f3ef` | 6.2 | 6 |
| `#f7faf9` | `--ui-surface-muted` | `#f8fbfa` | 1.7 | 4 |
| `#edf7f3` | `--ui-success-soft` | `#edf9f4` | 2.2 | 1 |
| `#e6f3ef` | `--ui-brand-soft` | `#e7f3ef` | 1.0 | 1 |
| `#edf7ef` | `--ui-success-soft` | `#edf9f4` | 5.4 | 1 |
| `#203536` | `--ui-ink` | `#193230` | 9.7 | 1 |
| `#d8e4e1` | `--ui-border` | `#dfe9e6` | 9.9 | 7 |
| `#f4f8f6` | `--ui-bg` | `#f4f7f6` | 1.0 | 1 |
| `#d9e9e5` | `--ui-border` | `#dfe9e6` | 6.1 | 2 |
| `#c7d4d1` | `--ui-border-strong` | `#c7dbd5` | 8.1 | 1 |
| `#e2ece9` | `--ui-border` | `#dfe9e6` | 5.2 | 1 |
| `#f5faf8` | `--ui-bg` | `#f4f7f6` | 3.7 | 1 |
| `#fbfdfc` | `--ui-surface-muted` | `#f8fbfa` | 4.1 | 1 |
| `#d7e7e2` | `--ui-border` | `#dfe9e6` | 9.2 | 1 |
| `#d8e6e2` | `--ui-border` | `#dfe9e6` | 8.6 | 1 |
| `#e5efec` | `--ui-brand-soft` | `#e7f3ef` | 5.4 | 1 |
| `#e7f2ef` | `--ui-brand-soft` | `#e7f3ef` | 1.0 | 1 |
| `#d9e8e4` | `--ui-border` | `#dfe9e6` | 6.4 | 1 |
| `#e8f6ee` | `--ui-brand-soft` | `#e7f3ef` | 3.3 | 1 |
| `#fff4df` | `--ui-warning-soft` | `#fdf3e7` | 8.3 | 1 |
| `#fbeaea` | `--ui-danger-soft` | `#fff0f0` | 9.4 | 1 |
| `#eaf3fb` | `--ui-success-soft` | `#edf9f4` | 9.7 | 1 |

## src/styles.css

阈值：RGB 距离 ≤ 10；本次替换 149 处、59 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#f5f7f8` | `--ui-bg` | `#f4f7f6` | 2.2 | 3 |
| `#d8e7e4` | `--ui-border` | `#dfe9e6` | 7.5 | 1 |
| `#eaf4f1` | `--ui-brand-soft` | `#e7f3ef` | 3.7 | 4 |
| `#e6f2ee` | `--ui-brand-soft` | `#e7f3ef` | 1.7 | 1 |
| `#fff` | `--ui-surface` | `#ffffff` | 0.0 | 26 |
| `#e2e9e7` | `--ui-border` | `#dfe9e6` | 3.2 | 1 |
| `#172d30` | `--ui-ink` | `#193230` | 5.4 | 3 |
| `#dce7e4` | `--ui-border` | `#dfe9e6` | 4.1 | 1 |
| `#e8efed` | `--ui-brand-soft` | `#e7f3ef` | 4.6 | 1 |
| `#52615f` | `--ui-ink-soft` | `#526864` | 8.6 | 7 |
| `#1b6661` | `--ui-brand` | `#176b64` | 7.1 | 11 |
| `#edf6f3` | `--ui-success-soft` | `#edf9f4` | 3.2 | 4 |
| `#fff1ef` | `--ui-danger-soft` | `#fff0f0` | 1.4 | 2 |
| `#71817e` | `--ui-muted` | `#71837e` | 2.0 | 3 |
| `#dbe9e5` | `--ui-border` | `#dfe9e6` | 4.1 | 1 |
| `#2a8277` | `--ui-success` | `#328278` | 8.1 | 1 |
| `#778482` | `--ui-muted` | `#71837e` | 7.3 | 1 |
| `#174f4d` | `--ui-brand-dark` | `#0f514d` | 8.2 | 2 |
| `#15514d` | `--ui-brand-dark` | `#0f514d` | 6.0 | 3 |
| `#71807e` | `--ui-muted` | `#71837e` | 3.0 | 1 |
| `#edf3f1` | `--ui-brand-soft` | `#e7f3ef` | 6.3 | 1 |
| `#328278` | `--ui-success` | `#328278` | 0.0 | 1 |
| `#e0e9e6` | `--ui-border` | `#dfe9e6` | 1.0 | 2 |
| `#768481` | `--ui-muted` | `#71837e` | 5.9 | 1 |
| `#1f3335` | `--ui-ink` | `#193230` | 7.9 | 1 |
| `#edf1f0` | `--ui-brand-soft` | `#e7f3ef` | 6.4 | 11 |
| `#f0f3f2` | `--ui-bg` | `#f4f7f6` | 6.9 | 2 |
| `#f3f8f6` | `--ui-bg` | `#f4f7f6` | 1.4 | 1 |
| `#e3f0ed` | `--ui-brand-soft` | `#e7f3ef` | 5.4 | 2 |
| `#dbe6e3` | `--ui-border` | `#dfe9e6` | 5.8 | 1 |
| `#dcefeb` | `--ui-border` | `#dfe9e6` | 8.4 | 1 |
| `#778582` | `--ui-muted` | `#71837e` | 7.5 | 1 |
| `#cbdad6` | `--ui-border-strong` | `#c7dbd5` | 4.2 | 3 |
| `#f7fbfa` | `--ui-surface-muted` | `#f8fbfa` | 1.0 | 1 |
| `#f6f9f8` | `--ui-bg` | `#f4f7f6` | 3.5 | 1 |
| `#e5eeeb` | `--ui-brand-soft` | `#e7f3ef` | 6.7 | 4 |
| `#edf2f0` | `--ui-brand-soft` | `#e7f3ef` | 6.2 | 6 |
| `#f7faf9` | `--ui-surface-muted` | `#f8fbfa` | 1.7 | 4 |
| `#edf7f3` | `--ui-success-soft` | `#edf9f4` | 2.2 | 1 |
| `#e6f3ef` | `--ui-brand-soft` | `#e7f3ef` | 1.0 | 1 |
| `#edf7ef` | `--ui-success-soft` | `#edf9f4` | 5.4 | 1 |
| `#203536` | `--ui-ink` | `#193230` | 9.7 | 1 |
| `#d8e4e1` | `--ui-border` | `#dfe9e6` | 9.9 | 7 |
| `#f4f8f6` | `--ui-bg` | `#f4f7f6` | 1.0 | 1 |
| `#d9e9e5` | `--ui-border` | `#dfe9e6` | 6.1 | 2 |
| `#c7d4d1` | `--ui-border-strong` | `#c7dbd5` | 8.1 | 1 |
| `#e2ece9` | `--ui-border` | `#dfe9e6` | 5.2 | 1 |
| `#f5faf8` | `--ui-bg` | `#f4f7f6` | 3.7 | 1 |
| `#fbfdfc` | `--ui-surface-muted` | `#f8fbfa` | 4.1 | 1 |
| `#d7e7e2` | `--ui-border` | `#dfe9e6` | 9.2 | 1 |
| `#d8e6e2` | `--ui-border` | `#dfe9e6` | 8.6 | 1 |
| `#f8fbfa` | `--ui-surface-muted` | `#f8fbfa` | 0.0 | 1 |
| `#e5efec` | `--ui-brand-soft` | `#e7f3ef` | 5.4 | 1 |
| `#e7f2ef` | `--ui-brand-soft` | `#e7f3ef` | 1.0 | 1 |
| `#d9e8e4` | `--ui-border` | `#dfe9e6` | 6.4 | 1 |
| `#e8f6ee` | `--ui-brand-soft` | `#e7f3ef` | 3.3 | 1 |
| `#fff4df` | `--ui-warning-soft` | `#fdf3e7` | 8.3 | 1 |
| `#fbeaea` | `--ui-danger-soft` | `#fff0f0` | 9.4 | 1 |
| `#eaf3fb` | `--ui-success-soft` | `#edf9f4` | 9.7 | 1 |

## src/ui-ux-overrides.css

阈值：RGB 距离 ≤ 10；本次替换 63 处、28 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#f2fbf8` | `--ui-bg` | `#f4f7f6` | 4.9 | 1 |
| `#e5f3ef` | `--ui-brand-soft` | `#e7f3ef` | 2.0 | 1 |
| `#34847a` | `--ui-success` | `#328278` | 3.5 | 1 |
| `#1b6661` | `--ui-brand` | `#176b64` | 7.1 | 2 |
| `#fff0f0` | `--ui-danger-soft` | `#fff0f0` | 0.0 | 2 |
| `#e9f0ee` | `--ui-brand-soft` | `#e7f3ef` | 3.7 | 5 |
| `#edf3f1` | `--ui-brand-soft` | `#e7f3ef` | 6.3 | 8 |
| `#f8fbfa` | `--ui-surface-muted` | `#f8fbfa` | 0.0 | 2 |
| `#e6f5ee` | `--ui-brand-soft` | `#e7f3ef` | 2.4 | 1 |
| `#f4f8f7` | `--ui-bg` | `#f4f7f6` | 1.4 | 1 |
| `#d8e4e1` | `--ui-border` | `#dfe9e6` | 9.9 | 5 |
| `#fff` | `--ui-surface` | `#ffffff` | 0.0 | 10 |
| `#14574f` | `--ui-brand-dark` | `#0f514d` | 8.1 | 1 |
| `#edf9f4` | `--ui-success-soft` | `#edf9f4` | 0.0 | 1 |
| `#71807e` | `--ui-muted` | `#71837e` | 3.0 | 1 |
| `#fbfefd` | `--ui-surface` | `#ffffff` | 4.6 | 1 |
| `#e0e9e6` | `--ui-border` | `#dfe9e6` | 1.0 | 1 |
| `#71837e` | `--ui-muted` | `#71837e` | 0.0 | 2 |
| `#71817e` | `--ui-muted` | `#71837e` | 2.0 | 1 |
| `#edf2f0` | `--ui-brand-soft` | `#e7f3ef` | 6.2 | 3 |
| `#526562` | `--ui-ink-soft` | `#526864` | 3.6 | 5 |
| `#f7faf9` | `--ui-surface-muted` | `#f8fbfa` | 1.7 | 2 |
| `#e2ece9` | `--ui-border` | `#dfe9e6` | 5.2 | 1 |
| `#e1ece9` | `--ui-border` | `#dfe9e6` | 4.7 | 1 |
| `#e6efed` | `--ui-brand-soft` | `#e7f3ef` | 4.6 | 1 |
| `#edf1f0` | `--ui-brand-soft` | `#e7f3ef` | 6.4 | 1 |
| `#e5eeeb` | `--ui-brand-soft` | `#e7f3ef` | 6.7 | 1 |
| `#fef2f2` | `--ui-danger-soft` | `#fff0f0` | 3.0 | 1 |

## src/dashboard-overrides.css

阈值：RGB 距离 ≤ 10；本次替换 30 处、13 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#e8efed` | `--ui-brand-soft` | `#e7f3ef` | 4.6 | 1 |
| `#fff` | `--ui-surface` | `#ffffff` | 0.0 | 6 |
| `#f7fbfa` | `--ui-surface-muted` | `#f8fbfa` | 1.0 | 1 |
| `#edf2f0` | `--ui-brand-soft` | `#e7f3ef` | 6.2 | 3 |
| `#d8e4e1` | `--ui-border` | `#dfe9e6` | 9.9 | 4 |
| `#52615f` | `--ui-ink-soft` | `#526864` | 8.6 | 2 |
| `#71817e` | `--ui-muted` | `#71837e` | 2.0 | 1 |
| `#1b6661` | `--ui-brand` | `#176b64` | 7.1 | 2 |
| `#edf6f3` | `--ui-success-soft` | `#edf9f4` | 3.2 | 2 |
| `#398277` | `--ui-success` | `#328278` | 7.1 | 2 |
| `#f8fbfa` | `--ui-surface-muted` | `#f8fbfa` | 0.0 | 1 |
| `#e5eeeb` | `--ui-brand-soft` | `#e7f3ef` | 6.7 | 4 |
| `#f7faf9` | `--ui-surface-muted` | `#f8fbfa` | 1.7 | 1 |

## src/record-attachments.css

阈值：RGB 距离 ≤ 10；本次替换 24 处、14 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#dce9e5` | `--ui-border` | `#dfe9e6` | 3.2 | 1 |
| `#f8fbfa` | `--ui-surface-muted` | `#f8fbfa` | 0.0 | 1 |
| `#e1ece9` | `--ui-border` | `#dfe9e6` | 4.7 | 1 |
| `#fff` | `--ui-surface` | `#ffffff` | 0.0 | 1 |
| `#1d7066` | `--ui-brand` | `#176b64` | 8.1 | 1 |
| `#124f49` | `--ui-brand-dark` | `#0f514d` | 5.4 | 1 |
| `#fcfefd` | `--ui-surface` | `#ffffff` | 3.7 | 1 |
| `#1b6661` | `--ui-brand` | `#176b64` | 7.1 | 1 |
| `#d7e8e3` | `--ui-border` | `#dfe9e6` | 8.6 | 1 |
| `#71837e` | `--ui-muted` | `#71837e` | 0.0 | 5 |
| `#edf2f0` | `--ui-brand-soft` | `#e7f3ef` | 6.2 | 4 |
| `#176b64` | `--ui-brand` | `#176b64` | 0.0 | 3 |
| `#f5f8f7` | `--ui-bg` | `#f4f7f6` | 1.7 | 1 |
| `#dce6e2` | `--ui-border` | `#dfe9e6` | 5.8 | 2 |

## src/components/PayrollPanel.css

阈值：RGB 距离 ≤ 10；本次替换 5 处、1 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#e5e7eb` | `--ui-border` | `#dfe9e6` | 8.1 | 5 |

## src/components/InventoryPanel.css

阈值：RGB 距离 ≤ 10；本次替换 11 处、5 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#fceaea` | `--ui-danger-soft` | `#fff0f0` | 9.0 | 1 |
| `#eef0f2` | `--ui-brand-soft` | `#e7f3ef` | 8.2 | 1 |
| `#53655b` | `--ui-ink-soft` | `#526864` | 9.5 | 4 |
| `#1b6661` | `--ui-brand` | `#176b64` | 7.1 | 3 |
| `#cfd9d3` | `--ui-border-strong` | `#c7dbd5` | 8.5 | 2 |

## src/components/InvoiceLedger.css

阈值：RGB 距离 ≤ 10；本次替换 4 处、2 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#176b5c` | `--ui-brand` | `#176b64` | 8.0 | 3 |
| `#fceaea` | `--ui-danger-soft` | `#fff0f0` | 9.0 | 1 |

## src/components/FundsAccounts.css

阈值：RGB 距离 ≤ 10；本次替换 7 处、3 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#cbdcd8` | `--ui-border-strong` | `#c7dbd5` | 5.1 | 2 |
| `#53655b` | `--ui-ink-soft` | `#526864` | 9.5 | 1 |
| `#e5e7eb` | `--ui-border` | `#dfe9e6` | 8.1 | 4 |

## src/components/CustomerInfoRow.css

阈值：RGB 距离 ≤ 10；本次替换 2 处、1 种颜色。

| 原色 | 令牌 | 令牌值 | 距离 | 次数 |
| --- | --- | --- | --- | --- |
| `#52645e` | `--ui-ink-soft` | `#526864` | 7.2 | 2 |

## 视觉基线（2026-12-01）

`docs/ui-baseline/` 下有 5 张页面截图（概览、资金账户、发票台账、库存、借款还款），由 `node scripts/ui-screenshots.mjs` 生成：脚本会起一个 SQLite 夹具与 Vite，用夹具的会话 cookie 登录后逐页截 1440x960。

用途：每轮令牌化后重跑同一脚本，对照基线确认「替换没有改变观感」；候选清单里的颜色要合入时，先看对应页面是否仍一致。

## 语义变体新增（2026-12-01，105 处，像素零差异）

对基线截图中真实出现的 30 个候选色，判断它们不是「近似色」而是缺失的语义令牌；在 `src/tokens.css` 新增 16 个令牌，取值等于页面现行颜色，再把 105 处裸 hex 换成 `var(--ui-*)`。替换后重截 5 张页面，与替换前逐像素对比：**changed = 0（5 张全部）**，即视觉零变化。

| 新令牌 | 值 | 用途（来自选择器上下文） |
| --- | --- | --- |
| `--ui-sidebar` | `#102a2b` | 侧栏底色 |
| `--ui-sidebar-raised` | `#173a3b` | 侧栏凸起层 |
| `--ui-sidebar-hover` | `#315454` | 侧栏悬停 |
| `--ui-sidebar-muted` | `#86aaa4` | 侧栏次要文字 |
| `--ui-sidebar-muted-strong` | `#8d9997` | 侧栏更弱文字 |
| `--ui-brand-link` | `#08755b` | 链接 / tab 选中 / 统计数字 |
| `--ui-brand-strong` | `#1f7168` | 概览大数字 |
| `--ui-brand-deep` | `#254b3c` | 页内按钮深绿 |
| `--ui-ink-input` | `#273f3c` | 输入框文字 |
| `--ui-ink-muted` | `#64726d` | 表格次级文字 |
| `--ui-border-soft` | `#d5e3df` | 浅边框 |
| `--ui-border-soft-2` | `#d4dfda` | 库存页浅边框 |
| `--ui-border-tint` | `#b9d5ce` | 浅青边框 |
| `--ui-border-mist` | `#a8c9c2` | 更浅青边框 |
| `--ui-gold` | `#e4b960` | 金色标记 |
| `--ui-danger-strong` | `#c45e59` | 深红强调 |

核对记录见 `docs/ui-token-appearance.md`：候选色在基线截图中是否真实出现（30 条可见、58 条未见）。

## 第二批：局部语义色（26 个，88 处，零差异）

第一轮剩余的 34 条主表候选在 5 张基线截图中只现 1 条，但它们的选择器上下文都指向明确的语义角色（提示文字、危险态、focus/hover 边框、工资页暗色系、遮罩）。对这类「页面局部色」，不套用最近令牌（d 12.4–66.8 会改观感），而是新增值等于原色的语义令牌，88 处替换后重截 5 页仍 **changed = 0**。

| 令牌 | 值 | 语义（选择器上下文） |
| --- | --- | --- |
| `--ui-ink-strong` | `#304543` | 搜索框输入文字、目录分组标题 |
| `--ui-ink-subtle` | `#94a09d` | 面板/详情小标题 |
| `--ui-ink-faint` | `#9aa6a3` | KPI 辅助字、登录页脚 |
| `--ui-ink-deep` | `#1d4141` | 分组标签底色 |
| `--ui-hover-deep` | `#1b4444` | 子客户悬停/选中 |
| `--ui-icon-muted` | `#7d9791` | 折叠图标 |
| `--ui-danger-muted` | `#a34e4a` | 账户菜单退出 |
| `--ui-scroll-thumb` | `#91a7a1` | 记录区滚动条 |
| `--ui-warning-text` | `#a07633` | 附件上传等待提示 |
| `--ui-ink-black` | `#000000` | 核对表正文 |
| `--ui-focus-border` | `#79aaa1` | 搜索框 focus 边框 |
| `--ui-hover-border` | `#9cc4ba` | 卡片/客户项 hover 边框 |
| `--ui-border-hover-soft` | `#8db8ae` | 次要按钮 hover 边框 |
| `--ui-border-neutral` | `#d1d5db` | 供应商日期筛选 |
| `--ui-border-table` | `#a7b8c2` | 发票子表左分隔 |
| `--ui-danger` | `#dc2626` | 驳回行文字 |
| `--ui-danger-dark` | `#b42318` | 导入错误/库存预警 |
| `--ui-danger-deep` | `#b91c1c` | 工资负数/错误 |
| `--ui-success-strong` | `#15803d` | 工资已发状态 |
| `--ui-overlay` | `#17281e66` | 库存遮罩（带透明） |
| `--ui-overlay-soft` | `rgba(16, 59, 58, .16)` | 票 58 弹窗轻遮罩（不模糊） |
| `--ui-modal-shadow` | `0 18px 44px rgba(16,59,58,.18), 0 4px 12px rgba(16,59,58,.08)` | 票 58 弹窗柔和投影 |
| `--ui-inventory-ink` | `#25372c` | 库存分类/对话框文字 |
| `--ui-payroll-ink` | `#27272a` | 工资页按钮/输入文字 |
| `--ui-payroll-ink-soft` | `#52525b` | 工资表头 |
| `--ui-payroll-border` | `#d4d4d8` | 工资输入边框 |
| `--ui-payroll-teal` | `#087f8c` | 工资主按钮 |
| `--ui-text-tertiary` | `#667085` | 采购来源状态 |

**结果**：硬编码颜色 222 → **170**（累计 573 → 170，−70.3%）；主表候选 **0** 条，单次候选 89 条（每文件仅出现 1 次的色，多为真实任意值，保留并记录）。
