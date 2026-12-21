# 文档地图

本文件是 `docs/` 的唯一入口。找文档先看这里；新文档写好后必须在这里登记一行，否则视为未归档。

## 当前真源

| 文档 | 作用 |
| --- | --- |
| [current-state.md](current-state.md) | 唯一的状态真源：基线数字、审计指标口径、命令表、生效决策摘要、未完成事项。任何文档里的数字与它冲突时，以它为准。 |
| [module-boundaries.md](module-boundaries.md) | 模块分层与 import 边界规则；`scripts/check-boundaries.mjs` 是它的可执行版本，两者必须同一提交修改。 |
| [server/README.md](../server/README.md) | 服务端（`server.mjs` + `server/`）的目录约定与依赖约束：处理器形状、`deps` 注入、权限守卫与状态码翻译。 |
| [shared/README.md](../shared/README.md) | 双端共享纯逻辑（`shared/`）的写法规则：`.mjs` 与 `.d.mts` 成对、纯函数约束、type-only 回指的唯一例外。 |
| [deploy/systemd/README.md](../deploy/systemd/README.md) | systemd 单元与崩溃报告目录的部署说明：面向 `/home/xinke-oa` 生产机，**232 测试机用的是用户级 unit，不是这套**。 |
| [infra/README.md](../infra/README.md) | `infra/` 的运维配置说明（nginx、备份、logrotate、遥测保留期 timer）：面向 `/home/xinke-oa` 生产机，**232 不是这套**；含尚未落实的 `shared/var` 部署缺口。 |
| [../GLOSSARY.md](../GLOSSARY.md) | 业务词汇表（客户、费用、库存、资金、权限）。这是本仓唯一的词汇表，不存在 per-context glossary。 |
| [tests-registry.md](tests-registry.md) | 测试登记表：单测与 E2E 的全文件清单；新增用例必须在这里加一行。**文件数以本文件表体为准**——开头的汇总句会滞后。 |

## 决策记录

[adr/](adr/) 保存已生效的决策（0001–0007）：库存单据链接费用单据、移动加权成本、库存确认与冲销、出库采购来源成本；0005 是 UI 契约基准（现状最佳实践、2px 间距、一个 Modal）；0006 是公司费用付款的形态（付款状态由明细派生、入口归拢到公司费用付款管理、日常费用与工资共用一套明细流程；文中「核实流程」已被 2026-12-19 起的登记即入账取代）；0007 是公司台账组的容器形态（`companyExpenses` 容器 + 子视图、删两个旧侧栏入口、退款两页签各判权限、工资管理与工资记录各留一个页签）。

## 业务规则与规格

| 文档 | 作用 |
| --- | --- |
| [local-database-invoice-development.md](local-database-invoice-development.md) | 业务说明主文档：业务规则、边界与验收口径。 |
| [inventory-spec.md](inventory-spec.md) | 库存规格。 |
| [inventory-design.md](inventory-design.md) | 库存设计说明。 |
| [inventory-purchase-sources.md](inventory-purchase-sources.md) | 采购来源与成本口径。 |
| [invoice-model-foundation.md](invoice-model-foundation.md) | 发票模型基础。 |
| [business-record-numbering.md](business-record-numbering.md) | 业务单据编号规则。 |
| [finance-approvals.md](finance-approvals.md) | 财务审批规则（**已失效**：审批模块已于 `bd37165` 删除，票 09 又把残留的 `financeWorkflow` 开关死分支与守卫一并删净，代码里已无任何审批入口与字段；现行流程见 GLOSSARY「资金核实」词条）。 |
| [customer-deletion-spec.md](customer-deletion-spec.md) | 客户删除/归档的业务命令边界。 |

## 实现与验收记录（仍有效）

| 文档 | 作用 |
| --- | --- |
| [inventory-implementation.md](inventory-implementation.md) | 库存实现记录。 |
| [inventory-mysql-acceptance.md](inventory-mysql-acceptance.md) | 库存 MySQL 验收记录。 |
| [customer-deletion-acceptance.md](customer-deletion-acceptance.md) | 客户删除验收。 |
| [customer-deletion-review.md](customer-deletion-review.md) | 客户删除评审意见。 |
| [customer-deletion-tickets-draft.md](customer-deletion-tickets-draft.md) | 客户删除拆分票草稿。 |
| [cost-payment-verification.md](cost-payment-verification.md) | 成本付款核实口径与遗留问题（**旧流程记录，已被取代**：现行登记即入账、已入账可改可删）。 |
| [supplier-payment-verification.md](supplier-payment-verification.md) | 供应商付款核实口径与遗留问题（**旧流程记录，已被取代**：现行登记即入账、已入账可改可删）。 |
| [site-test-acceptance.md](site-test-acceptance.md) | 全站测试验收。 |
| [site-test-review.md](site-test-review.md) | 全站测试评审。 |
| [database-environment-alignment.md](database-environment-alignment.md) | 数据库环境对齐记录。 |
| [production-database-maintenance.md](production-database-maintenance.md) | 生产库维护说明。 |

## 设计与研究

| 文档 | 作用 |
| --- | --- |
| [codebase-design.md](codebase-design.md) | 深模块评估与后续模块化建议。 |
| [domain-model-analysis.md](domain-model-analysis.md) | 全站领域模型与优先差异（含待验收场景表）。 |
| [app-decomposition-research.md](app-decomposition-research.md) | `src/App.tsx` 职责聚类、拆分方案与行号映射（App 第二、三刀的输入）。 |
| [app-jsx-map.md](app-jsx-map.md) | `src/App.tsx` 现状结构地图：职责边界、页面与弹窗落点、行号重查锚点（2026-12-13 / 1,780 行快照；旧 45 块拆分计划已作废，原文存文末历史附录）。 |
| [server-layering-research.md](server-layering-research.md) | `server.mjs` 请求层与业务层解耦研究（server 后续刀的输入）。 |
| [test-environment-232.md](test-environment-232.md) | 232 测试环境研究笔记：主机、Node、仓库同步、SQLite、端口、Playwright、E2E 实测与落地缺口。 |
| [ui-guidelines.md](ui-guidelines.md) | UI 常青契约：页面类型/顶栏工具槽、令牌、组件、交互与 check-ui 目标；spec 是计划，本文件是常青规则。 |
| [ui-unification-spec.md](ui-unification-spec.md) | 全站 UI 统一规格：目标形态、验收线、8 批迁移、例外与开放问题；#10 定稿后冻结，常青契约见 ui-guidelines。 |
| [ui-constraints.md](ui-constraints.md) | 2026-12 与产品对齐后的界面约束：财务二级板块单行工具栏与页签、弹窗按钮右下角、借款卡、编号规则、232 部署与验收口径。 |
| [ui-token-map.md](ui-token-map.md) | 按页面记录的原色 → 令牌映射表（含距离与次数），替换的溯源依据。 |
| [ui-token-candidates.md](ui-token-candidates.md) | 剩余单次候选（每文件出现 1 次、仍未令牌化）清单（`node scripts/audit-token-candidates.mjs` 生成）。 |
| [ui-token-appearance.md](ui-token-appearance.md) | 候选色在基线截图中的可见性记录（哪些色真实出现在页面、出现在哪几页）。 |
| [optimization-review-2026-12-05.md](optimization-review-2026-12-05.md) | 零风险优化空间评估（传输、体积、样式、死代码），每条附实测证据、改法、收益与验证方式。 |
| [observability-spec.md](observability-spec.md) | 排错能力方案规格：卡死归因实测、P0/P1/P2 能力清单、开源集成决策、遥测接口契约、脱敏白名单、存储与保留期、查看入口、232 四类故障验收线。**回答「为什么值得做」**；测试决策与外部行为验收线在实施版 [.scratch/runtime-diagnostics/spec.md](../.scratch/runtime-diagnostics/spec.md)，两者分工见该文件头部「实施版」一行。 |
| [optimization-plan-2026-12-08.md](optimization-plan-2026-12-08.md) | 开发规范与质量门禁优化方案，拆两篇：安全篇 S1/S2（登录防暴破、密钥 fail-fast）、规范篇 G1–G4（server 静态检查、tests 纳入 lint、两份层内 README 与跨层命名、components 归属规则）。每项含实测证据、命中判据、inScope/acceptance/verify 与反向回归命令；含一个已上线的重置密码缺陷。 |
| [../scripts/ego/README.md](../scripts/ego/README.md) | ego-browser 验证脚本的用法、能力对照与两个已知坑；本机（无 Playwright 浏览器）的浏览器验证入口。 |

## Agent 指南

[agents/](agents/) 是给 agent 的操作契约：issue tracker（[issue-tracker.md](agents/issue-tracker.md)）、triage 标签（[triage-labels.md](agents/triage-labels.md)）、领域文档与词汇表用法（[domain.md](agents/domain.md)）。`agents/workspace.yaml`、`agents/label-colors.yaml` 是 deck 后端的配置。

## 归档

[archive/](archive/) 是历史计划、单日验收/修复记录与审计运行快照，只读、不再更新。索引见 [archive/README.md](archive/README.md)。当前生效的规则与数字一律不在归档里找。**唯一的例外是审计指标的口径**：归档里的 `audit/` 快照只保留当日算出的数字，口径定义属于当前规则，在 [current-state.md](current-state.md) 的「审计指标口径」一节——要理解历史快照里的数字怎么来的，去那里，不要去快照里找。

## 写入规则

1. 状态数字只能来自命令输出（`npm run gate`），并注明采集日期；不得用旧文档里的数字。
2. 改代码结构必须同提交更新 [module-boundaries.md](module-boundaries.md) 或对应 ADR。
3. 新文档必须在上面登记；单日验收/修复记录一律写进 `archive/acceptance/`，不堆在 `docs/` 根。
4. 同一主题只保留一份当前有效文档；历史版本进归档并在本文件注明。
5. 六个代码层各有一份层内 README，是该层的写法规则；改这一层时同提交更新对应 README。前端的 [components/](../src/components/README.md)、[services/](../src/services/README.md)、[hooks/](../src/hooks/README.md)、[types/](../src/types/README.md)，服务端的 [server/](../server/README.md)、[shared/](../shared/README.md)。六份都是**规则摘要**，不是完整规范——完整的分层与 import 方向只在 [module-boundaries.md](module-boundaries.md)，跨层命名约定也只在那边，层内 README 不复述，避免同一规则两处各写一份而分叉。

