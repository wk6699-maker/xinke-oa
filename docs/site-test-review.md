# 全站测试审查

2026-10-13，按 /implement 调用 /code-review。沿用用户已确认的 a200ec3 基准，其三点比较不为空；此次审查限定新增隔离启动器、测试、package 命令与验收文档，实际检查对应暂存差异，未对历史架构改动重新背书。两名独立代理完成两轴初审及复核。

仓库尚无 docs/agents/issue-tracker.md；此前已说明外部任务系统需要 /setup-matt-pocock-skills。本次本地测试及交付不依赖任务发布。

## Standards

没有找到已文档化规范来源，规范违反为 0。12 类代码气味基线中存在一条低优先级判断性重复：serverStateSync.spec.ts 和 stateMerge.spec.ts 各自构造 StoredData 测试数据。独立测试当前清晰，不为此扩大重构范围。

初审指出 Vite 启动未捕获 error，可能跳过隔离资源清理。已将启动放入 try、监听错误，并使用嵌套 finally 保证 API 清理。复核通过，无未解决阻塞项。

## Spec

初审指出验收文档将密码隐藏与授权查看测试称作静态加密验收，且权限面板展开用例名称暗示三级权限联动。已修正文档、测试名称和覆盖边界，复核无未解决问题。

需求依据：用户要求使用 /implement 测试全站功能；服务端请求及浏览器操作入口沿用已有确认。具体覆盖、执行结果和未验收范围见 site-test-acceptance.md。

两轴结果：Standards 0 规范违反、1 非阻塞建议；Spec 0 未解决问题。
