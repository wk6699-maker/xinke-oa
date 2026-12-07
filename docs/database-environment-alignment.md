# 数据库环境对齐记录

日期：2026-11-20。关联任务：P0-02、A-01；关联确认：Q-01。

## 授权与查询范围

用户在只读查询授权询问后回复“继续”。本轮仅通过已有 SSH 别名查询版本、数据库元数据、服务器时区和应用数据库名称；未执行部署、DDL、DML、备份清理或服务重启，未读取业务记录。连接认证信息不写入文档。

## 线上实测

| 项目 | 结果 |
| --- | --- |
| MariaDB | `11.8.6-MariaDB-5ubuntu0.1 from Ubuntu` |
| 应用存储模式及数据库 | `mysql` / `xinke_oa` |
| 服务端字符集 | `utf8mb4` |
| 服务端默认排序规则 | `utf8mb4_uca1400_ai_ci` |
| 应用 `app_state` 表排序规则 | `utf8mb4_unicode_ci` |
| 表引擎 | `InnoDB` |
| SQL mode（全局） | `STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION` |
| 数据库时区（全局） | `SYSTEM` |
| 系统时区 | `CST`，操作系统确认 `+0800` |
| 事务隔离（全局） | `REPEATABLE-READ` |
| 表名大小写 | `lower_case_table_names=0` |
| `app_state.id` | `tinyint unsigned` |
| `app_state.version` | `bigint unsigned` |
| `app_state.payload` | `longtext` |
| `app_state.updated_at` | `datetime(3)` |

查询先执行 `SELECT VERSION()`；第一条变量查询因命令转义丢失字符串引号报1054，随后改用标准输入传递SQL，完整元数据查询退出码0。未将失败查询记为通过。

以上变量为新管理连接读取的全局配置，不代表已验证应用连接的所有会话参数。另发现其他数据库也有同名表；已通过应用配置确认本项目使用 `xinke_oa`，不得据此操作其他库。

## 本地实施约束

- 本机未在 PATH 或已检查服务中找到 MariaDB/MySQL，Docker不可用；`wsl --list --quiet`提示尚未安装WSL。尚未安装数据库或修改本地应用存储配置。
- 本地优先使用 MariaDB 11.8.6；安装源及分发包须核实，不能将MySQL或其他MariaDB版本当作版本对齐完成。
- 线上Linux表名大小写敏感，Windows原生数据库的大小写行为不可直接视作等价。选择运行环境时必须记录差异，并在Linux兼容测试环境验证表名行为。
- 服务端默认排序规则与现有业务表不同，不能只复制服务端默认值；建表须保持业务表的 `utf8mb4_unicode_ci`。
- 时间字段保存语义沿用现有代码；A-03须验证中文、时间往返、毫秒精度、重启持久化及版本冲突。
- 数据库地址必须为独立本地实例，禁用SQLite静默回退；先预检、备份与恢复验证，再执行空库试迁移。不能复用线上连接配置。

## 阶段结论

Q-01版本及关键全局参数已有实测依据；A-01的Windows独立实例安装和连接验证已完成，待验收。P0其余业务确认项仍未冻结。本记录不构成线上部署或数据库变更授权。

## 本地运行方式确认

2026-11-20用户要求“按照本地环境”，采用Windows原生便携版MariaDB 11.8.6，不强制安装WSL或Docker。

- 安装与数据目录：`%LOCALAPPDATA%\XinkeOA\mariadb-11.8.6`，不放入版本库。
- 独立实例：仅监听 `127.0.0.1:3307`，不注册Windows服务，不复用其他数据库进程。
- 生命周期脚本：`scripts/local-mariadb.ps1 -Action Start|Status|Stop`；启动前检查端口，停止前校验进程路径及配置归属。
- Windows使用 `lower_case_table_names=1`，不同于线上Linux的0；业务表使用小写，后续Linux验证不能省略。
- 原SQLite和应用配置在迁移验收前保持不变。

安装、连接测试和权限测试的实际结果在完成后另行追加，不将下载或脚本语法检查视为数据库验收。

## 本地安装与验证结果

2026-11-20已完成以下工作，未访问或修改阿里云：

- 官方归档Windows ZIP校验通过：SHA-256 `98cb8429841fc558fbc48e8c979c3b66c88ac506d7505a589e8ac74a039b0b21`。
- 实测版本 `11.8.6-MariaDB`；TCP仅监听 `127.0.0.1:3307`；未注册系统服务。
- 已创建空库 `xinke_oa_local` 与空表 `app_state`，引擎InnoDB，表排序规则 `utf8mb4_unicode_ci`，时间精度 `datetime(3)`，业务行数0。
- 全局SQL mode与线上查询值一致；mysql2连接会话额外出现 `IGNORE_SPACE`，已显式记录，不以全局配置推断全部会话一致。
- 本地时区明确配置 `+08:00`，隔离级别 `REPEATABLE-READ`，服务端默认排序规则 `utf8mb4_uca1400_ai_ci`；Windows表名大小写设置为1。
- 随机生成独立管理员、维护账号和应用账号凭据。实例目录关闭继承，只给当前Windows用户和SYSTEM完整访问；凭据保存在实例目录，不输出或提交密码。
- 应用账号仅对 `xinke_oa_local.app_state` 具有SELECT/INSERT/UPDATE/DELETE/CREATE。保留单表CREATE是因为现有API启动会执行 `CREATE TABLE IF NOT EXISTS`；无ALTER/DROP、跨库读取或建库权限。维护账号权限限定本地应用库，不使用线上账号。
- 通过mysql2验证应用连接、空表读取及启动建表语句；读取系统用户表、读取独立探针库、创建数据库均按预期被拒绝。
- 独立探针库验证中文、emoji、毫秒时间、事务回滚；通过脚本完成Status、Stop、Start，重启后数据仍一致。验证后已删除本轮创建的探针库，应用表保持空表。
- `application.env`为后续切换准备，位于受保护的实例目录；现有项目 `.env`未改动，仍使用SQLite。该配置文件不会被当前启动脚本自动加载。

代码及测试：

- 新增 `scripts/local-mariadb.ps1`，Windows PowerShell解析通过，实例状态查询、停止、启动均实测成功。
- 新增 `tests/unit/localDatabaseStartup.spec.ts`：使用临时目录和隔离TCP服务验证连接参数、连接串两种路径在连接失败后退出码1、不启动API、不创建SQLite；2项通过。
- 本轮重跑原12个专项文件及新增文件，共13文件57项通过；`npx tsc --noEmit`通过，文档和脚本差异格式检查通过。

以上为A-01安装阶段结果。后续A-02已于2026-11-20完成一致性备份、真实数据本地试迁移、隔离恢复副本及重启核对，详见[本地试迁移记录](archive/acceptance/local-database-migration-2026-11-20.md)。当前本地应用库已有试迁移状态，不再是空表；项目应用仍使用SQLite。尚未进行应用切换、MySQL模式全站回归与应用级恢复演练，不视为A-03或最终上线验收通过。

本地日常操作：在项目目录运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/local-mariadb.ps1 -Action Status`；启动用 `Start`，停止用 `Stop`。实例不自启动，重启电脑后需显式启动。停止数据库不等同于关闭目前使用SQLite的网站。
