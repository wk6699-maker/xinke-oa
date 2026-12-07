# A-03 本地数据库切换记录

日期：2026-11-20。范围：仅本地，未连接或修改阿里云。

## 实施结果

- 本地 `.env` 已从 SQLite 切换至 `mysql`，目标为 Windows 原生 MariaDB 11.8.6、`127.0.0.1:3307/xinke_oa_local`。
- 应用使用独立 `xinke_oa_app` 账号，`LOCAL_SQLITE_FALLBACK=false`；两个数据库连接串配置已清空，防止覆盖本机字段配置。
- 停止已核实的本地 API 后，再次检查 SQLite 与试迁移库：版本均为2311，原始负载与毫秒时间完全一致；未覆盖或重新导入任何业务数据。
- 执行新的一致性 SQLite/附件备份及独立恢复校验，并保存切换前 `.env`。备份位于私有实例目录的 `switch-backup-2026-11-19T17-45-48-016Z`，不在版本库中。
- API 已重新启动，日志明确显示 MySQL 本机目标；查询看到应用账号连接。预览 `http://127.0.0.1:5173` 返回200；未登录访问认证接口返回401是预期行为，不是登录失败。
- 启动后核对 SQLite 仍为原版本和原始负载。未重置真实用户密码，未对真实业务数据执行测试写入；需要用户重新登录验收。

## 问题与修复

新增 `localDatabaseRoundtrip.spec.ts` 后，在原实现上复现：保存接口返回的UTC时间与重新读取的数据库时间相差8小时。

原因：mysql2 默认按宿主机本地时区序列化 JavaScript Date；Windows 为 +08:00，而迁移快照采用UTC墙钟时间。`server.mjs` 连接池明确设置 `timezone: "Z"` 后，保存和读回表示同一时刻。未批量修改任何历史时间字段；MySQL读取仍保留既有字符串格式。

恢复测试连接采用 `dateStrings: true`，快照与恢复原样保存 DATETIME 字符串，避免测试工具自身引入隐式时区转换。

## 隔离与测试

新增 `scripts/test-local-mariadb.mjs`，仅允许本机3307；凭据保存在私有实例目录的 `tests.json`，不输出、不提交。

测试账号 `xinke_oa_test` 仅获字面前缀 `xinke_inventory_test_` 对应随机测试库权限；每次执行前验证其无法读取业务库，测试结束删除随机库。fixture 支持 `INVENTORY_TEST_MYSQL_USER`，保留原有测试环境兼容性。

已运行：

```powershell
node scripts/test-local-mariadb.mjs tests/unit/localDatabaseRoundtrip.spec.ts tests/unit/inventoryApi.spec.ts tests/unit/financeApprovalApi.spec.ts tests/unit/payrollApi.spec.ts
npx vitest run tests/unit/localDatabaseRoundtrip.spec.ts tests/unit/localDatabaseMigration.spec.ts tests/unit/localDatabaseStartup.spec.ts --pool=threads
npx tsc --noEmit
```

- MySQL：4文件28项通过。覆盖库存、付款审批、工资接口、同版本并发写入仅一笔成功、故障回滚、UTC时间、新增中文商品后的备份恢复。
- SQLite：3文件20项通过。覆盖同一轮读写/恢复场景、迁移保护、无自动回退启动保护。
- TypeScript检查通过。
- 全工作区 `git diff --check` 发现既有 `tests/unit/inventoryApi.spec.ts:314` 空行尾随空格，未为本任务清理无关修改；本次修改的服务/fixture文件未报告空白错误。
- 没有运行全站E2E及移动端回归，不能据此宣称全站无缺陷。

## 工具与恢复边界

`scripts/switch-local-mariadb.mjs` 仅允许从显式SQLite配置切换，要求API端口已停止、源与目标完整一致；先创建新备份，复核状态及配置后才写 `.env`。目标非空数据不被脚本删除或覆盖。脚本不会启动/停止API，也不会修改线上配置。

切换后若产生新数据，禁止直接恢复旧 `.env` 并启用旧SQLite。必须先冻结写入，备份当前MariaDB及附件，将最新状态导出至新副本并比对负载、版本、时间和财务原字段，再决定恢复路径。本次已在隔离库验证“新写入后备份恢复”，未在真实业务库破坏性演练。

本机重启后需先运行 `scripts/local-mariadb.ps1 -Action Start`，再启动API；未安装系统自启动服务。数据库不可用时API应启动失败，不会悄悄写回旧SQLite。

结论：A-03已实施、专项验证完成、待用户验收。业务规则Q-02至Q-08尚未确认，不因数据库切换而擅自启用新的发票或资金统计口径。
