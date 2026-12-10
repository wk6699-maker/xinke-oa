# 核实保护误拒看不见的条目（销售部无法保存费用明细）

## 问题

销售部等没有 `inventorySalePrice` 权限的用户新增费用明细后，本地看得见、刷新即消失；生产 `journalctl` 从 2026-12-08 09:42 起持续出现 `MySQL write failed: 待核实回款请通过修改回款重新提交，不能直接修改或删除`，2026-12-08 至 12-11 共 85 次。

## 原因

状态是整包 `PUT /api/state` 写入，服务端先把整包过一遍保护函数。`publicPayload` 会给无 `inventorySalePrice` 权限的用户**整条摘掉**挂在库存来源单据上的回款（`records` 里带 `sourceId` 的文档及其 `payments`），给无成本查看权限的用户返回空 `costs`；但 `protectReceiptReviews` / `protectCostPaymentReviews` 要求这些条目必须原样带回，看不见自然带不回，于是每一次整包保存都被判成「篡改待核实回款」并整包拒绝。用户侧表现为：新增费用明细、界面显示保存成功，刷新后从服务端重新拉取，记录没了。

这是 2026-11-25 `receipt-review-state-sync-fix` 那次修复的另一面：那次解决的是「看得见却过不了校验」，这次是「看不见却仍被要求带回」。

## 修改

两个保护函数只校验当前用户看得见的条目，与 `publicPayload` 的隐藏规则保持一致；看不见的条目本就由 `protectInventorySync` 用服务端原值补回，不会因此丢失或可篡改。

- `server/customer-receipt-review.mjs`：新增 `visiblePaymentIds(current, userId)`，签名改为 `protectReceiptReviews(current, next, userId)`，循环内跳过隐藏回款。
- `server/cost-payment-review.mjs`：新增 `costVisible(current, userId)`，签名改为 `protectCostPaymentReviews(current, next, userId)`，无权查看成本时直接返回。
- `server.mjs:142-143`：两处调用补传 `userId`，顺序不变。

## 验证

**反向验证（232 实测，同一份生产数据快照）**：回退三个实现文件后，销售部账号保存返回 `400 {"error":"待核实回款请通过修改回款重新提交，不能直接修改或删除"}`，记录 279→279 条（没写进去），服务端日志逐字复现生产那条 `MySQL write failed`；换回修复版后同一路径返回 `200 version=5214`，记录 279→280 条，刷新后仍在。

**真实 HTTP 端到端（232，`/tmp/verify-receipt`，SQLite 承载生产快照，Node v22.23.5）**：逐个角色走「登录 → GET /api/state → PUT 整包（新增一条费用明细）→ 再 GET」：

| 账号 | 角色 | 保存 | 刷新后仍在 |
| --- | --- | --- | --- |
| admin | 管理员 | 200 | 是（281→282） |
| qiaopengzhen | 销售部 | 200 | 是（280→281） |
| xunmian | 运维和技术 | 200 | 是（281→282） |
| liuxudong | 运维和技术 | 200 | 是（282→283） |
| zhaoyaqi | 会计 | 200 | 是（285→286） |
| hanjiayu | 运维和技术 | 200 | 是（284→285） |
| guoxiaoli | 库管 | 200 | 是（287→288） |

服务端全程 0 条 `MySQL write failed`。工程部 `wanghaojie` 被 403 拒绝属预期：该组无 `feeCreate` 权限，与本次修复无关。

**生产快照直调（不经 HTTP）**：8 名启用用户全部通过，回款 61/61、成本 322/322 原样保留，无一人被误拒。

**单测**：新增两条用例，都先断言 `publicPayload` 对该用户返回空集，再断言保护函数不抛错，并反向断言管理员仍被保护。回退实现后这两条失败（`Tests 2 failed | 18 passed`）。

**门禁**：本机 `npm run gate` 退出码 0（204 文件 / 1431 通过 + 1 跳过，check-size 353、check-boundaries 329、check-registry 246）；232 上 `57b7368` 全树退出码 0（201 文件 / 1419 通过 + 1 跳过，check-size 352、check-boundaries 328、check-registry 243）。差的 3 个文件是工作区里未提交的 dashboard 单测。

## 未做

- **未部署到阿里云生产**。生产 `/home/xinke-oa/current` 是 2026-12-07 22:09 的发布，比本地 main 落后（缺 `server/funds-void.mjs` 等模块，`server/` 下 48 个文件 vs 本地 55 个）。部署会一并带上 12-07 之后的全部改动，不属于本次修复的范围，需单独安排。
- 生产上这次修复生效前，销售部用户的新增费用明细仍会丢失。
