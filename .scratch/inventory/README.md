# 进销存任务索引

2026-10-12：用户已确认 17 项任务拆分与依赖。业务引擎、接口和独立进销存页面已实现，本地 SQLite 与浏览器验证已完成；第 17 项中的 MySQL 验证仍待完成。详细证据见 ../../docs/inventory-implementation.md。任务未发布到外部任务系统。

依据已确认的进销存开发规格。每个任务独立保存验收标准和阻塞关系；ready-for-agent 表示任务规格已准备好，不表示已完成或可以忽略依赖。

| 编号 | 任务 | 前置任务 |
| --- | --- | --- |
| 01 | [供应商固定 ID 迁移](issues/01-supplier-ids.md) | 无 |
| 02 | [商品管理与独立权限](issues/02-products.md) | 无 |
| 03 | [期初库存与库存查询](issues/03-opening-stock.md) | 2 |
| 04 | [普通商品采购入库](issues/04-purchase-receipt.md) | 1、3 |
| 05 | [序列号设备管理](issues/05-serialized-devices.md) | 4 |
| 06 | [出库关联已有费用单](issues/06-linked-dispatch.md) | 4、5 |
| 07 | [独立商品销售](issues/07-standalone-sales.md) | 6 |
| 08 | [采购撤销与重新确认](issues/08-reverse-purchase.md) | 4、5 |
| 09 | [出库撤销与重新确认](issues/09-reverse-dispatch.md) | 7 |
| 10 | [客户部分退货](issues/10-customer-returns.md) | 7 |
| 11 | [客户退款与结算](issues/11-customer-refunds.md) | 10 |
| 12 | [供应商退货与到账登记](issues/12-supplier-returns.md) | 4、5 |
| 13 | [待处理维修与报废](issues/13-repair-scrap.md) | 10 |
| 14 | [库存盘点](issues/14-stocktake.md) | 4、5 |
| 15 | [进销存损益查询](issues/15-inventory-profit-loss.md) | 12、13、14 |
| 16 | [库存预警与权限导出](issues/16-alerts-exports.md) | 6 |
| 17 | [完整验收与恢复演练](issues/17-acceptance-recovery.md) | 8、9、11、15、16 |

当前状态：01 至 16 已有实现及本地测试覆盖；SQLite 与 MySQL 相同业务验收已通过。17 的生产迁移、完整权限矩阵及上线回退仍待独立核对。详见 `docs/inventory-mysql-acceptance.md`，各任务原清单按实际证据核对。

若需外部发布，先运行 /setup-matt-pocock-skills 配置任务系统，再逐项发布并设置依赖与 ready-for-agent 标签。当前本地文件不代表外部任务已创建。

