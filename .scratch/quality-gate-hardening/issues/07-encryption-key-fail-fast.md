# 07: 加密密钥缺失即拒绝启动

Type: work
Status: resolved
Blocked by: none
Close reason: `COMPANY_INFO_ENCRYPTION_KEY` 缺失即 fail-fast（`server.mjs:696-705` 的 try/catch，解析在 `:697`，`process.exit(1)` 在 `:703`；位于 `initDatabase()` 之后、`server.listen()`（`:706`）之前——库初始化成功后才报错，运维能分清「连库失败」与「密钥没配」），`LEGACY_FALLBACK_SECRET` 从源码移除（`grep -c` = 0）。重加密脚本 `scripts/reencrypt-company-info.mjs` 全链路实测：造库 2 处密文 → 退出码 0 → report `{"status":"verified","sourceVersion":5,"targetVersion":6,"scannedCiphertexts":2,"reencrypted":2,"undecryptableByLegacyKey":0}`，三方验证（源库旧密钥可解 / 目标库新密钥可解 / 旧密钥解不开目标库）全过。收口时补两处超出票面的安全修复：①`.env.example` 原占位值 `change-me-generate-a-real-32-byte-secret` 能通过 `resolveEncryptionKey` 全部检查并启动成功零警告，等于「本票要根除的病换个位置且更危险」（`cp .env.example .env` 是最标准操作），现改为留空并由 `PLACEHOLDER_PATTERNS` 拦一整类占位值；②`tests/inventory-fixture.mjs` 不在票面 inScope 但必须改，否则 E2E fixture 因 fail-fast 起不来，经 captain 批准进提交。已知遗留：①fail-fast 会让缺环境变量的部署直接起不来，这是刻意行为，必须在发布说明写清，否则会被当成「部署脚本坏了」；②`PLACEHOLDER_PATTERNS` 拦的是已知占位值形态，无法覆盖任意弱密钥（如 32 个 `a`），密钥强度的最终防线仍在运维；③重加密脚本只在造库副本上验证过 2 处密文，生产库仅有 1 条 `enc$` 密文（票面评论已记），真实执行前仍应先备份。

## What to build

公司信息密码字段用 AES-256-GCM 加密，但密钥有一个硬编码的兜底字符串。任何一次忘记配环境变量的部署，都会静默地用这个公开字符串加密生产数据，且没有任何提示。加密算法本身没问题，问题在密钥来源。

本票移除兜底：密钥缺失时向 stderr 打印明确错误（指名字段名）并以非零码退出。同步在环境变量样例文件补上该变量与生成命令，让新部署不踩坑。

**开工前必须先查生产库是否存在用兜底密钥加密的密文**，这决定本票是直接改还是先跑重加密：

- 无密文（预期）：直接移除兜底
- 有密文：先写一次性重加密脚本（读旧密钥 → 解密 → 用新密钥加密 → 写回），确认全部转换成功后再移除兜底

**不采用「保留旧密钥作解密 fallback」的折中方案**——那等于把兜底永久留在代码里，只是换了个位置。

**已知影响**：非零退出会让缺环境变量的部署直接起不来。这是刻意的 fail-fast，但必须在发布说明里写清楚，否则会被当成「部署脚本坏了」。

## Acceptance criteria

- [x] 已查证生产库是否存在用兜底密钥加密的密文，结论记录在票面评论中
- [x] 未设密钥环境变量时进程启动失败，退出码非 0，stderr 明确指名字段名
- [x] 设置后正常启动，公司信息密码加解密往返一致
- [x] 环境变量样例文件包含该变量及生成命令
- [x] 若生产存在密文：重加密脚本执行后，旧密钥无法解出的密文数为 0
- [x] 反向验证：把判空逻辑临时改为恒假后，启动失败用例必须变红
- [x] 门禁全绿

## 上线顺序（部署到 232 时按此执行）

本票的 fail-fast 与既有数据之间存在顺序依赖，颠倒任何一步都会造成停机或数据不可读。

1. **先迁数据**（在 232 上用旧代码、旧密钥）
   - 把 `data/xinke-email.sqlite` 拷一份副本出来（脚本只读打开源库，但 `--target` 必须不存在）
   - `COMPANY_INFO_ENCRYPTION_KEY=<新密钥> node scripts/reencrypt-company-info.mjs --source <副本> --target <新库> --report <报告>`
   - 旧密钥由脚本内置（`server/company-info-crypto.mjs:22` 的 `LEGACY_FALLBACK_SECRET`），无需传入
   - 校验：`--report` 里的 `reencrypted` 应为 **1**（2026-12-08 实测 232 生产库仅有 1 条 `enc$` 密文，字段名 `password`）
2. **补密钥并换库**：把 `COMPANY_INFO_ENCRYPTION_KEY=<新密钥>` 写进 232 的 `.env`，用新库替换旧库
3. **最后部署新代码**：fail-fast 版上线后，缺密钥会拒绝启动——此时密钥已在位

**颠倒的后果**：先部署新代码 → 8788 起不来；先补密钥不迁数据 → 旧密文用新密钥解不开，那条公司信息密码永久丢失。

**为什么现在必须做**：232 的 `.env` 与 8788 进程环境（PID 17079）中均无 `COMPANY_INFO_ENCRYPTION_KEY`，即当前生产实例仍在用源码里的公开兜底密钥加密。那条数据现在处于「任何拿到源码的人都能解密」的状态。
