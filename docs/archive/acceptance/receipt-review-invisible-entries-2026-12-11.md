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

## 生产部署（2026-12-11 08:04–08:11）

生产 `/home/xinke-oa/current` 是 2026-12-07 22:09 的发布，比本地 main 落后（`server/` 下 48 个文件 vs 本地 55 个，缺 `server/funds-void.mjs` 等模块）。整体升级会一并带上 12-07 之后的全部改动，不属于本次修复范围，因此改为在生产原文件上做三处定点替换。

生产 `server.mjs` 是 766 行、CRLF 行尾，对应调用在 **184-185 行**（本地 `c3aa3fe` 是 142-143 行，行号不同、语义相同）。`sed` 的 `$` 锚点对 CRLF 匹配不到，改用 `perl -i -pe` 定点替换；`server.mjs` 的 diff 恰好两行，`node --check` 通过，行数仍为 766。两个模块用本机打好补丁的副本覆盖（均为 LF 行尾）。

| 文件 | 补丁前 md5 | 补丁后 md5 |
| --- | --- | --- |
| `server.mjs` | `6415bef3408da2ac4a948428ffdd7272` | `8665e197b71002acc09fa96cff95486e` |
| `server/customer-receipt-review.mjs` | `976c204c5207a5026bb8515280a30113` | `471c00412e04a3865b9b214e42e73890` |
| `server/cost-payment-review.mjs` | `c07af6a9521e2887f9909457dfbe5773` | `2314f9bb19e0ee0113b6bd4228da329a` |

补丁前三个原版备份在 `/home/xinke-oa/deploy-backups/patch-receipt-review-20261211-080418/`。重启后 `systemctl is-active xinke-oa` 为 active，`http://127.0.0.1:8787/` 返回 200。

**踩坑**：第一次直接拿本地 `c3aa3fe:server.mjs`（830 行）覆盖生产，服务因 `ERR_MODULE_NOT_FOUND: server/payroll-payments.mjs` 起不来，随即从备份回滚。教训是同名文件不能跨版本覆盖，生产落后多个模块，只能做最小文本替换。

### 生产实测

生产销售部等账号的密码不是测试口令，无法用销售部账号走 HTTP；改用**运维和技术组** `xunmian`（与销售部同为无 `inventorySalePrice`、无 cost 类权限，触发条件一致）：

| 步骤 | 结果 |
| --- | --- |
| `POST /api/auth/login`（`identifier`/`password`） | 200 |
| `GET /api/state` | `version=25023`，records 279、payments 59 |
| `PUT /api/state/records`（新增一条，`If-Match: "25023"`） | **200**，`version=25024`（补丁前此处为 403） |
| 再次 `GET /api/state`（模拟刷新） | records 280，新记录在，字段完整 |
| 直接查库 | `version=25024`，新记录已落盘 |

验证记录随后删除，库回到 `version=25025`、records 281、payments 61、costs 322，与补丁前一致。

**修复前后对照（生产真实数据直调）**：生产 281 条记录、61 条回款，其中 2 条（`cb77c076…`、`00b71bf0…`，`docId=sale-2026120710001-3`，`status=pending`）对销售部不可见。修复前两参数调用抛「待核实回款请通过修改回款重新提交，不能直接修改或删除」，与生产日志逐字一致；修复后三参数调用通过；管理员对照通过且仍能看见全部 61 条回款。

**日志**：重启（08:05:51）后「待核实回款」与「成本付款」两类误拒均为 0 次，当日重启前为 5 次。

**业务侧确认**：用户用真实销售部账号在生产新增一条费用明细，刷新后记录仍在，验证通过。

## 未做

- 生产整体升级到本地 main 仍未安排。本次只打了三处定点补丁，其余 12-07 之后的改动仍未上生产。
