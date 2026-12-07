# 本地开发验收证据（2026-11-23）

范围：仅本地代码、随机隔离数据库和测试附件；不授权部署、真实账务核实或写入真实业务数据。本文以 `local-database-invoice-development.md` 第11章为验收基线，历史专项通过不替代最终全站验收。

## 验证批次

| 批次 | 结果 | 范围与限制 |
| --- | --- | --- |
| 119文件603项单元测试 | 通过 | 本轮全站回归前完成；新增测试及后续修改仍须重跑 |
| 类型检查及1774模块隔离构建 | 通过 | `.scratch/acceptance-build-20261123`，未覆盖dist；后续修改仍须复验 |
| 发票恢复及移动端11项 | 通过 | `.scratch/invoice-recovery-mobile-final-20261123`，不是全站验收 |
| 工资四岗位及移动端专项1项 | 通过 | `.scratch/payroll-layout-final-20261123`，1280/320/390/430 |
| 全站113项首轮 | 91通过、22失败 | `.scratch/full-site-acceptance-20261123`；发现旧测试路径、fixture污染及Vite监听产物问题，失败不得计为通过 |
| 默认Vite配置回归 | 修复后1项通过 | Node配置编译输出迁入`.scratch/typescript-node`，删除遮蔽TS配置的旧生成JS；`tsc -b --force`及`viteWatch.spec.ts`通过 |
| 失败文件54项复验 | 47通过、7失败 | `.scratch/failed-site-recheck-20261123`；本批不是最终全站结果 |
| 剩余文件18项复验 | 14通过、4失败 | `.scratch/remaining-site-recheck-20261123`；4项继续修复重跑 |
| 四项定向复验 | 2通过、2失败 | `.scratch/four-site-recheck-20261123`；移动利润布局及供应商管理通过，库存链路和结算旧路径继续修复 |
| 采购与退货结算完整流程 | 1项通过 | `.scratch/two-site-final-20261123`；筛选、统计跳转、附件、实际退款持久化及已入账删除保护通过；同批库存测试未通过，不混计 |
| 精确金额补充 | 2文件16项通过 | 1000元费用分次开票400/600元及超额1分拒绝；期初1000+收款800-付款300=1500，分配500/300及顶账拒绝资金入账 |
| 最新全量单元 | 120文件606项通过 | 80.72秒；随后补充的商品成本不重复扣款测试另经所在文件9项通过，最终全量还需包含此新增项 |
| MariaDB隔离接口回归 | 15文件30项通过 | 41.61秒；随机测试schema，业务库访问拒绝探针通过；兼容fixture不再误读SQLite |
| 采购成本资金边界 | 1文件9项通过 | 采购实际付100元后关联费用单出库，成本100元，资金原样、余额100元，历史预览及JSON恢复后均不新增待核实付款 |
| 库存完整业务链定向复验 | 1项通过 | `.scratch/inventory-chain-verified-20261123`；真实收款800元后部分退货退款400元，库存、负回款、资金分录与已入账删除保护均验证；未伪造通用状态付款 |
| 附件及客户退货草稿定向复验 | 2项通过 | `.scratch/two-time-budget-recheck-20261123`；分别41.0秒和43.2秒。仅将多步骤测试总预算从30秒改为90秒，保留附件保存、刷新、移除及退货金额断言；此前全站批次的两次超时仍计失败 |
| 合并付款及内部转账精确金额 | 2文件12项通过 | 合并支付1000元只生成一笔负100000分分录，期初2000元后余额1000元；转账200元双端守恒，经营收入/支出均为零，失败时原负载不变 |
| 最新全量单元（含精确金额补充） | 120文件609项通过 | `npx vitest run tests/unit --pool=threads --maxWorkers=2`，90.41秒；包含多类多账户、商品成本不重复扣款、合并付款1000元及内部转账200元断言 |
| 最新MariaDB隔离接口复验 | 15文件28项通过 | `test-local-mariadb.mjs`显式指定数据库往返、发票、资金、七类更正等15文件，40.31秒；本批文件选择与此前30项批次不同，不相加为新覆盖数；业务库访问拒绝探针通过 |
| 最终类型及隔离构建 | 通过 | `npx tsc -b --force`；1774模块构建51.86秒，输出`.scratch/acceptance-build-final-20261123`，不覆盖dist |
| 全站113项第二轮 | 111通过、2失败 | `.scratch/full-site-final-20261123`，29.4分钟；两项为启动本批后已修复的30秒总预算超时，定向复验已通过，但本批失败仍保留 |
| 全站113项第三轮 | 111通过、2失败 | `.scratch/full-site-accepted-20261123`，23.6分钟；移动端测试仍停留总览、商品测试冷启动等待load超出总预算，均保留失败记录 |
| 移动导航及商品冷启动复验 | 2项通过 | `.scratch/mobile-navigation-recheck-20261123`，49.1秒；移动测试改为真实菜单导航并验证激活目标，再检查多板块触摸横滑；商品页等待DOM就绪并验证目标页面后检查扫码入口不存在 |
| 全站113项第四轮 | 112通过、1失败 | `.scratch/full-site-final-verified-20261123`，27.1分钟；采购横滑测试直接改路由缓存后仍停留总览，失败保留 |
| 采购横滑导航复验 | 1项通过 | `.scratch/purchase-touch-navigation-recheck-20261123`，33.1秒；真实菜单导航、目标激活断言，采购列表及详情弹窗触摸拖动均通过 |
| 全站113项第五轮 | 112通过、1失败 | `.scratch/full-site-final-complete-20261123`，30.8分钟；序列号测试首次goto等待约62秒耗尽60秒预算，尚未登录。七类付款更正均通过；本批失败保留 |
| 商品选择DOM就绪复验 | 3项通过 | `.scratch/product-picker-dom-ready-20261123`，1.8分钟；改为DOM就绪等待，保留全部扫码、手动勾选数量、错误序列号保护及采购选择断言。扫码长流程冷启动56秒，后续总预算90秒，单项断言仍为5秒 |
| 全站113项第六轮 | 中止，不能计通过 | `.scratch/full-site-dom-ready-final-20261123`；第9、10项30秒长流程超时，第11项随主动中止被中断。Trace确认外部Google字体样式单请求9～17秒；终止本批隔离进程树，未停止本地预览 |
| 外部字体隔离复验 | 17通过、1失败 | `.scratch/external-font-isolation-recheck-20261123`，9.1分钟；仅Playwright浏览器隔离外部字体，探针40毫秒失败。扫码及采购选择三项通过；总览长流程首次加载26.8秒耗尽30秒预算，未进入统计断言；失败保留 |
| 总览长流程冷启动复验 | 1项通过 | `.scratch/dashboard-cold-load-recheck-20261123`，1.9分钟；DOM就绪等待、独立120秒总预算，保留5秒断言及全部统计、移动端和七次返回跳转检查 |
| 全站113项第七轮 | 中止，不能计通过 | `.scratch/full-site-font-isolated-final-20261123`；前8项通过，第9项手机运维资料在登录前冷加载超时，已停止该隔离进程树，保留失败 |
| 成本文件前端复用复验 | 15项通过 | `.scratch/shared-preview-cost-recheck-20261123`，3.9分钟；Vite文件内复用并预热，每项仍独立数据库、附件及浏览器上下文，业务断言时限不变；手机运维11.9秒、总览19.3秒 |
| 全站113项第八轮 | 113项全部通过 | `.scratch/shared-preview-full-site-20261123`，28.9分钟；同一完整批次，无失败或跳过，不与历史批次拼接；包含成本文件前端复用 |

## 第11章证据映射

以下为逐项映射。第八轮113项全站回归已全部通过；结合最新609项单元及MariaDB15文件28项，关闭以下原“复验/重跑”状态。保留下表旧缺口文字作为检查历史，当前结论以本段及下方收口记录为准。测试文件均位于 `tests/unit/` 或 `tests/e2e/`。

本表编号按统一开发说明第11章清单顺序编排，是验收点编号，不等同于开发计划第2章的需求编号；阶段任务以清单内容和测试文件关联，不能只按相同编号推断覆盖。

| 编号 | 验收点 | 主要证据 | 当前缺口 |
| --- | --- | --- | --- |
| DB-01 | 本地目标及版本 | `localDatabaseMigration.spec.ts`；`local-database-switch-2026-11-20.md` | 通过：本地MariaDB 11.8.6；609项全量含迁移检查 |
| DB-02 | 数据/附件备份恢复 | `localDatabaseMigration.spec.ts`；迁移及切换记录 | 通过：既有一致性备份/恢复证据，最终全量包含迁移回归；本轮不恢复真实业务库 |
| DB-03 | 非空目标保护 | `localDatabaseMigration.spec.ts` | 通过：最终609项全量 |
| DB-04 | ID/负载/权限/财务一致 | 迁移及切换记录；`localDatabaseMigration.spec.ts` | 通过：全负载、ID、版本及财务汇总对照；不等于真实账务已核实 |
| DB-05 | 重启/CAS/中文/日期 | `localDatabaseRoundtrip.spec.ts` | 通过：最新MariaDB 15文件28项批次包含数据库往返 |
| DB-06 | 测试库隔离 | `test-local-mariadb.mjs`；随机schema及业务库拒绝探针 | 通过：最新MariaDB随机库及业务库拒绝探针 |
| INV-01 | 含票/需票要求持久化 | `invoicePersistence.spec.ts`、`invoice-allocation.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-02 | 独立销售互见且只统计一次 | `invoiceBusinessLinks.spec.ts`、`invoice-allocation.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-03 | 分次及超额拦截 | `manualInvoiceRegistryIntegration.spec.ts`、`invoiceRegistry.spec.ts` | 通过：1000元业务分次400/600元，超额0.01元拒绝；最终609项包含 |
| INV-04 | 一票多业务统计唯一 | `invoiceModel.spec.ts`、`invoiceRegistryIntegration.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-05 | 每笔成本独立 | `invoiceModel.spec.ts`、`businessInvoiceSources.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-06 | 采购来源不串供应商 | `invoiceSourceResolution.spec.ts`、`invoice-allocation.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-07 | 回款与发票重试不重复 | `customerReceiptRecovery.spec.ts`、`invoice-allocation.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-08 | 票据字段及附件刷新保存 | `invoice-ledger.spec.ts`、`invoice-allocation.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-09 | 更正权限/原因/快照/版本 | `legacyInvoiceCorrectionApi.spec.ts`、`invoiceHistoryAccess.spec.ts`、`invoice-allocation.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-10 | 作废留痕及统计释放 | `invoiceRegistryIntegration.spec.ts`、`invoice-ledger.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-11 | 退货撤销保留原票 | `invoiceModel.spec.ts`、`invoiceBusinessLinks.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-12 | 旧数据及无数量服务票 | `invoiceModel.spec.ts`、`manualInvoiceRegistryIntegration.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-13 | 直接请求服务端权限 | `invoicePermissions.spec.ts`、`invoiceRegistryIntegration.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| INV-14 | 来源及附件不越权 | `invoiceHistoryAccess.spec.ts`、`invoiceSourceResolution.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-01 | 五类及同类多账户 | `fundsAccounts.spec.ts`、`funds-accounts.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-02 | 期初与实际收支分离 | `fundsLedger.spec.ts`、`customerReceiptFunds.spec.ts`、`costPaymentFunds.spec.ts` | 通过：1000+800-300=1500精确断言，最终609项包含 |
| FUN-03 | 同来源不重复计账 | `customerReceiptFundsApi.spec.ts`、`fundsHistoryReconcile.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-04 | 合并成本仅计一次 | `costPaymentFundsApi.spec.ts` | 通过：两笔成本合并支付1000元，仅一笔100000分支出；SQLite全量和最新MariaDB批次均包含 |
| FUN-05 | 多账户分配守恒 | `customerReceiptFundsApi.spec.ts`、`fundsLedger.spec.ts` | 通过：银行500/微信300精确分配及超额拒绝，最终全量和MariaDB包含 |
| FUN-06 | 商品成本不二次扣资金 | `inventoryActualFunds.spec.ts`、`fundsHistory.spec.ts` | 通过：采购付100元后成本出库100元，资金不变；历史预览和JSON恢复仍不重复，最终609项包含 |
| FUN-07 | 双方退款及纯冲抵 | `inventoryActualFundsApi.spec.ts`、`customer-returns.spec.ts`、`inventory.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-08 | 来往顶账不改变余额 | `fundsHistory.spec.ts`、`fundsLedger.spec.ts` | 通过：500元顶账拒绝现金入账且原负载不变，最终609项包含 |
| FUN-09 | 转账原子及经营统计 | `fundsAccountsApi.spec.ts`、`fundsReport.spec.ts`、`fundsLedger.spec.ts` | 通过：200元双端守恒、经营收支为零、失败原负载不变；最新全量和MariaDB包含 |
| FUN-10 | 审批不入账/实际付款幂等 | `supplierPaymentFundsApi.spec.ts`、`payrollFundsApi.spec.ts`、`dailyExpenseFundsApi.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-11 | 历史不猜账户且可重复 | `fundsHistoryReconcile.spec.ts`、`fundsAccountsApi.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-12 | 期初分界及持久恢复 | `fundsHistoryReconcile.spec.ts`、`localDatabaseRoundtrip.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-13 | 更正/退款区分及留痕 | `fundsReallocationApi.spec.ts`、各付款CorrectionApi及四岗位浏览器 | 通过（限定范围）：七来源四岗位全站回归；工资仅正实发且净额变化，日期/方式不开放 |
| FUN-14 | 期间余额及局部净额 | `fundsReport.spec.ts`、`funds-accounts.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| FUN-15 | 账户/导出/附件权限 | `fundsAccountsApi.spec.ts`、`fundsPermissions.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| UI-01 | 入口/返回/上下文 | `navigation.spec.ts`、`funds-accounts.spec.ts`、`invoice-allocation.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| UI-02 | 手机弹窗/横滑/附件 | 各资金恢复及`mobile-layout.spec.ts` | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| UI-03 | 类型/构建/发票专项 | 上方验证批次 | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |
| UI-04 | 全站业务及权限回归 | 全站113项 | 通过：最新609项单元、MariaDB28项及第八轮全站113项的对应证据；范围见上方批次 |

## 执行次序

### 最终收口

- DB-01至DB-06、INV-01至INV-14、FUN-01至FUN-15、UI-01至UI-04在已确认功能范围内通过；依据为最新单元609项、随机MariaDB15文件28项、同批全站113项及类型/隔离构建记录，不将失败批次改写为通过。
- 成本测试文件复用已预热的Vite；每项数据库、附件和浏览器登录上下文仍隔离。专项15项及全站同文件15项均通过；业务断言仍5秒。
- 最后修改后再次执行`npx tsc -b --force`通过，相关已跟踪文件`git diff --check`通过；未跟踪文件不在该Git检查覆盖内。已查看本轮运维详情手机截图，弹窗及关闭按钮未横向溢出。本地5173预览HTTP 200。
- FUN-13保留已知限制：工资更正仅支持更正后实发为正且净额改变；零实发更正、仅组成变化、日期/方式更正不在已实现和已验证范围。
- 真实账户、期初日期/余额、人员授权及历史待核实记录由财务实际维护，未自动填造。此次验收不授权上线、真实数据迁移恢复或阿里云同步。

1. 修复默认Vite加载旧生成配置和过时测试路径，逐一重跑失败文件。
2. 核对精确账务场景，缺少断言时补测试，不放宽业务保护。
3. 重跑全站及本地MariaDB隔离回归，复验类型、单元及隔离构建。
4. 依据最终证据更新阶段状态和第11章；没有证据的项不勾选，不申请发布。
