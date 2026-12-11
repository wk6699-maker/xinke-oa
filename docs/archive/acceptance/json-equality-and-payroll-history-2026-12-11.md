# 相等性判定键序敏感与待核实清单读路径缺口

## 问题

两处独立缺陷，表现都在「用户提交的记录没落库」，但成因不同。

**一、键序敏感的相等性判定。** `protectReceiptReviews` 用
`JSON.stringify(candidate) !== JSON.stringify(payment)` 判断回款是否被改动。
`JSON.stringify` 把对象键的书写顺序也算进结果：前端保存时用
`{...editingPayment, ...formPayment}` 重建对象，值一个没变、键序变了，
就被判成篡改，整包 `PUT /api/state` 被 400 拒绝。用户新增的费用明细连同
整包一起没落库，刷新后从服务端重新拉取，记录就消失了。

生产 `journalctl -u xinke-oa` 里这条报错在 2026-12-10 出现 **35 次**，
18:09:12–18:27:06 密集、19:45:48 一次、21:06:57–21:13:51 六次，
正好覆盖用户 21:11 的报障时段。当天 `funds.events` 仅 2 条、`funds.audit`
最晚 2026-12-07 —— 资金层零落地，与整包被拒一致。

**二、待核实清单读路径没有补归一化。** `0d8188a` 把
`backfillLegacyPayrollPayments` 接进了命令入口（`server/payroll-payments.mjs:39`、
`server/payroll-funds-command.mjs:11`）与 `GET /api/payroll`
（`server/handlers/payroll.mjs:23`），但没接 `GET /api/funds/history`。
待核实清单按笔展开工资付款，旧模型记录没有笔级明细，就整条从清单里消失；
资金核实是纯读页面，用户可能永远不触发工资写命令，清单因此一直是空的。

生产实测：72 条工资记录全部 `status=pending`、`paymentRecords` 为 0 条；
用生产 payload 直调，补回后工资待核实 **0 → 72** 条，总待核实 **273 → 345** 条。

## 修改

### `server/json-compare.mjs`（新增）

`jsonEqual` / `canonicalJson`：按 JSON 语义深比较且与键序无关——对象键递归排序、
`undefined` 属性丢弃、数组内 `undefined` 变 `null`、`Date` 走 `toJSON`。

**没有直接用 `isDeepStrictEqual`。** 它比 JSON 更严格：对象上一个值为 `undefined`
的属性、数组里的 `undefined`、`Date` 与对应的 ISO 字符串，它都判为不同。而这些值
经过一次 HTTP 往返本来就会按 JSON 规则归一，用更严格的判定会把「原样回传」误判成
改动。实测在生产 payload 上，`isDeepStrictEqual` 版本会拒绝「补 undefined 字段」的
回传，`jsonEqual` 不会。

### 三处调用点

| 文件 | 原实现 | 现实现 |
| --- | --- | --- |
| `server/customer-receipt-review.mjs:123` | `JSON.stringify(candidate) !== JSON.stringify(payment)` | `!jsonEqual(candidate, payment)` |
| `server/access.mjs:98`（`sameValue`） | `JSON.stringify(left) === JSON.stringify(right)` | `jsonEqual(left, right)` |
| `server/customer-payment-validation.mjs:4`（`same`） | 同上 | `jsonEqual(a, b)` |

### `server/handlers/funds-routes.mjs:47-54`

`GET /api/funds/history` 改为 `fundsHistoryView(backfillLegacyPayrollPayments(state.payload), session.userId)`，
与 `/api/payroll` 同构。只改内存副本，不回写状态——归一化落库仍由命令入口负责。

## 验证

**反向验证。** 把 `jsonEqual` 退回 `JSON.stringify` 版本：`customerReceiptReview`
与 `jsonCompare` 共 3 条用例失败。把 `funds-routes` 的归一化退回原样：
`payrollLegacyReadPath` 的读路径用例失败（`salary` 长度为 0，期望 1）。

**生产 payload 直调（不经 HTTP，六个角色逐一对照）**：`u1` 管理员、`u2` 销售部、
`u1794738266471` 会计、`u1787501676750` 财务、`u1787501232618` 库管、
`u1794388029057` 运维和技术。

| 场景 | 结果 |
| --- | --- |
| 原样回传 | 通过 |
| 重建对象（键序反转） | 通过（修复前拒绝） |
| 补 `undefined` 字段 | 通过（`isDeepStrictEqual` 版本会拒绝） |
| `amount` 转数字 | 通过 |
| 真正改动 `amount` | **拒绝**（期望） |

**门禁。** 本机与 232 均退出码 0，两边数字完全一致：202 文件 / 1434 项通过 +
1 跳过（共 1435 项）、check-size 353、check-boundaries 329、check-ui 通过、
check-registry 244。232 上跑的四个改动文件 sha256 与本地逐一核对一致：

```
2017a1fd…401  server/json-compare.mjs
f85423eb…b69  server/customer-receipt-review.mjs
281fbfab…65c  server/handlers/funds-routes.mjs
0d5fb604…b09  server/access.mjs
```

**新增用例。** `tests/unit/jsonCompare.spec.ts`（4 项：键序无关、JSON 语义的
undefined/Date、真实差异仍判不等、稳定序列化）；`customerReceiptReview.spec.ts`
加 1 项（重建对象键序不同不抛错、真改动仍抛错）；`payrollLegacyReadPath.spec.ts`
加 3 项（已提交核实的旧记录补进待核实清单、草稿不补、读路径不推进版本）。

## 生产部署（2026-12-11 10:28–10:31）

生产 `/home/xinke-oa/current` 是**真实目录**，不是软链——这决定了部署方式。

### 第一次切换失败

`ln -sfn <staging> /home/xinke-oa/current` 对真实目录不生效：`ln` 把软链建到了
`current` **内部**（`current/staging-20261211-102816`），`current` 本身没变。
服务重启后跑的还是旧代码，生产验证因此显示「键序反转仍被拒」。

排查依据：`ls -ld /home/xinke-oa/current` 返回 `drwxr-xr-x`（目录而非 `l`），
`current/server/json-compare.mjs` 不存在，`customer-receipt-review.mjs` 的
sha256 是旧的 `f1670755…`。

### 正确做法

```bash
systemctl stop xinke-oa
mv current/uploads staging/uploads          # 212M / 807 个文件，必须随迁
cp -a current/data staging/data
mv current current-replaced-<ts>
mv staging current
chown -R xinke-email:xinke-email current
cp -a current-replaced-<ts>/dist current/dist   # git archive 不含构建产物
systemctl start xinke-oa
```

**第二个坑**：`git archive` 不含 `dist/`（前端构建产物），不补则根路径 404。
从旧目录复制 7.6M 的 `dist/`（`assets` + `index.html`）后恢复。

systemd unit 关键项：`WorkingDirectory=/home/xinke-oa/current`、
`EnvironmentFile=/home/xinke-oa/shared/.env`、`ExecStart=/usr/bin/node server.mjs`、
`User=xinke-email`、`ReadWritePaths=/home/xinke-oa/current`。

### 生产实测

**直调模块（不经 HTTP）**，生产库真实 payload：

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| 待核实总数 | 283 | **355** |
| 其中工资待核实 | 0 | **72** |
| 管理员可见待核实 | — | 134（含 72 条工资） |

样例：`{"sourceId":"payroll:15bdfbd7-…:legacy","amountMinor":477433,"occurredOn":"2026-11-27"}`。
原始 payload 未被修改（`backfillLegacyPayrollPayments` 返回副本）。

**真实 HTTP 整包保存**（`xunmian` / 运维和技术，`identifier` + `password` 登录）：

| 步骤 | 结果 |
| --- | --- |
| `GET /api/state` | `version=25200`，records 279、payments 67 |
| `PUT /api/state`（**键序反转全部 67 条回款** + 新增一条记录） | **200**，`version=25201` |
| 再次 `GET`（模拟刷新） | records 280，新记录在，字段完整 |
| 删除验证记录后回写 | 200，`version=25202`，records 279、payments 67 |

修复前同样路径返回 400 `{"error":"待核实回款请通过修改回款重新提交，不能直接修改或删除"}`。

**逐角色对照**（生产 payload 直调 `protectReceiptReviews`）：

| 场景 | 管理员 | 销售部 |
| --- | --- | --- |
| 原样回传 | ✅ | ✅ |
| 键序反转 | ✅（修复前 ❌） | ✅（修复前 ❌） |
| 补 `undefined` 字段 | ✅ | ✅ |
| 真正改 `amount` | ❌（期望） | ❌（期望） |

**日志**：重启后 `待核实回款` 与 `write failed` 均为 0 次。

### 部署后状态

`systemctl is-active` 为 active，`http://127.0.0.1:8787/` 返回 200；
`current` 下 `dist`/`uploads`/`data`/`node_modules`/`server`/`shared` 齐全，
`uploads` 807 个文件 212M，`server/json-compare.mjs` 的 sha256 为 `2017a1fd…`。

回滚点保留 `current-prev-20261211-102831` 与 `current-replaced-103006`，
更早的 `current-prev-20261211-094529` 已删除（87M）。

## 未做

- `server/inventory.mjs:699` 的 `comparable` 是同类逻辑的第三种写法（排序 + 过滤
  空值 + stringify），本轮未统一到 `jsonEqual`——它的过滤规则（丢掉空字符串与空
  数组）比 JSON 语义更宽松，直接替换会改变库存保护的行为，需单独评估。
- 生产前端 `dist/` 是从旧目录复制的，不是本次代码构建出来的。本轮改动全在服务端，
  前端资源未变，因此可直接复用；下次若改动 `src/`，必须在部署包内构建。

