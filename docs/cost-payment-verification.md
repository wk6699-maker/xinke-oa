# 成本付款核实流程

更新日期：2026-11-25。仅本地实现，未同步阿里云。

## 业务流程

- 客户详情新增手工成本，选择已付款后须明确选择资金账户，默认请选择账户。成本与付款记录在同一事务保存，进入客户零星付款及历史资金待核实，不立即产生账户流水。
- 未付款成本在客户零星付款登记金额、日期、账户和凭证后进入待核实；允许部分付款及同一供应商多个成本分摊。
- 历史未入账付款不推断账户，编辑付款明确选择账户并保存后才显示待核实。历史只有已付款汇总、没有付款记录的手工成本，通过选择付款账户入口补齐。关联出库商品成本不自动生成实际现金付款。
- 核实必须上传凭证，账户与提交账户一致；通过后只产生一次流水，新增付款保持期初日期和余额校验。
- 驳回必须填写原因，保留原成本、付款金额和业务付款状态。客户成本列表及付款历史显示状态和原因，更正付款重新提交后可以再次核实。
- 已入账付款不能直接修改、删除或驳回，继续使用受控更正流程，不重新初始化历史资金数据。

## 一致性与恢复

- 保存成本及首笔付款使用原子接口，服务端校验旧成本快照、资金版本和账户权限。
- 提交、核实和驳回均幂等处理，同一请求编号不可改变内容。
- 网络结果不明时保存原请求，锁定表单并允许重试；刷新后恢复表单，不产生新付款编号。
- 通用状态保存不能删除或篡改已进入核实流程的付款证据。

## 验证

- 6个专项测试文件40项通过，包含原子新增已付款成本HTTP测试、并发重放、写入失败回滚、凭证核实、驳回重提、历史账户选择及余额保护。
- 成本付款入账后受控更正接口测试单独通过。
- TypeScript及生产构建通过。桌面1440和手机390模拟浏览器付款弹窗检查通过，未提交真实付款。
- 全量单元测试初次730项中720通过、10失败；调整成本更正旧用例补上核实后该项通过。剩余9项涉及客户成本操作员元数据、供应商/成本旧权限fixture、记录编号及其他付款更正证据，不计为全量通过。
- 尚未在真实客户记录上执行保存、驳回或核实，未改写真实资金数据。


# Rejected Customer Receipts

- Rejected, unposted customer receipts can be deleted with customer receipt delete and reconciliation permissions.
- History deletion removes the business receipt, recalculating outstanding debt from remaining receipts, without posting account entries. Review audit history is retained.
- Pending and posted receipts remain protected. Deletion uses version checks and an idempotent command; deleted receipt IDs cannot be resubmitted.

