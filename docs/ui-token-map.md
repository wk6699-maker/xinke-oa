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
