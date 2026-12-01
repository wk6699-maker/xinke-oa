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
