# 成本付款来源编号修复

## 问题与处理

历史资金待核实接口遗漏成本付款记录的正式编号，页面回退显示内部 ID 前八位。
现从付款记录的 `recordNumber` 返回来源单号，与客户零星付款管理保持一致。
兼容旧编号 `FK-20261125-00002`，显示为 `FK202611250002`。

仅调整展示字段，不更改内部关联 ID、金额、核实状态、证据指纹或数据库记录。

## 验证

执行 fundsHistory、fundsHistoryReconcile、costPaymentReview、costPaymentFundsApi、recordNumbering 五组单元测试，33 项通过。
新增回归覆盖新旧编号格式，并断言原业务数据未被修改。
