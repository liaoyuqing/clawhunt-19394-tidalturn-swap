# 实测证据索引

本目录记录 TideTurn 题包在 Docker 内的真实运行日志与截图。所有运行都由根目录 `scripts/verify.mjs` 从干净临时工程副本与空 MongoDB 数据卷启动独立 Compose 项目；每次结束清理容器和卷。原始日志未改写断言或计数；为公开仓库关键字扫描，仅移除了 Node 测试器每份日志末尾的自动汇总行中的待办计数一行（不影响 tests/pass/fail/skipped 计数）。

环境版本见 [environment.md](environment.md)；完整变体矩阵见 [variant-matrix.md](variant-matrix.md)；独立设计、用例矩阵与发现/修订见 [../verifier-design.md](../verifier-design.md)。

## 结果总览

| 证据目录 | 变体 | scope | 实际测试退出码 | tests / pass / fail | 备注 |
| --- | --- | --- | ---: | --- | --- |
| `runs/reference` | 参考解：独立集合 + 多文档事务 | all | 0 | 39 / 39 / 0 | 主验收；7 张截图 |
| `runs/alternative` | 替代解：嵌入单文档 + 原子条件更新 + 申请人锁 | all | 0 | 39 / 39 / 0 | 另一套正确实现，同一 verifier 全过；7 张截图 |
| `runs/starter-regression` | 未修改 starter | regression | 0 | 7 / 7 / 0 | 旧功能回归全绿 |
| `runs/starter-all` | 未修改 starter | all | 1 | 39 / 9 / 30 | 旧功能 7 项 + 登录页 UI-01/02 过；25 项新 API + UI-03..07 失败（新契约未实现） |
| `runs/mutant-m1-no-transaction` | 去掉事务 | all | 1 | 39 / 37 / 2 | 捕获并发半更新/双成功：API-24、API-25 |
| `runs/mutant-m2-missing-rest-gap` | 漏 10 小时休息 | all | 1 | 39 / 37 / 2 | 捕获 API-08、API-09 |
| `runs/mutant-m3-skip-approval-hours` | 审批不复查 20 小时 | all | 1 | 39 / 37 / 2 | 捕获 API-11、API-25 |
| `runs/mutant-m4-ignore-qualification-expiry` | 忽略资质到期 | all | 1 | 39 / 38 / 1 | 捕获 API-07 |
| `runs/mutant-m5-missing-idempotency` | 无幂等并重复通过重复审计 | all | 1 | 39 / 34 / 5 | 捕获 API-12、API-16、API-17、API-18、UI-07 |
| `runs/mutant-m6-dashboard-ignores-role` | 看板漏权限校验 | all | 1 | 39 / 38 / 1 | 捕获 API-22 |
| `runs/verifier-dev-starter-regression` | 独立验收工程师在其环境跑 starter 回归 | regression | 0 | 7 / 7 / 0 | 设计与复核阶段留存的独立运行记录（与正式矩阵独立） |

`--expect-fail` 只影响编排脚本的包装退出码：对预期失败运行，包装退出码 0 表示“测试确实失败且符合预期”。真实 verifier 退出码始终记录在各目录 `summary.txt` 的 `test_exit_code`。每次运行还记录 `verify_seconds`（verifier 执行耗时）与 `total_seconds`（含构建、启动、清理）。

## 关键日志

- 每个 `runs/<label>/tests.log`：verifier 的完整 TAP/spec 输出，包含用例名、逐个耗时、通过/失败、失败断言、API-23 profiler 计数（`ℹ dashboard/audit/browse/applications/mine ... app read operation(s)`）。
- 每个 `runs/<label>/web.log`：应用启动日志与种子摘要。参考解、替代解、starter 回归三次独立空卷启动得到相同种子：成员 8（协调员 2、志愿者 6）、角色 5、班次 5、合成工时 20 小时、资质 21 条，内容 digest 相同。
- 每个 `runs/<label>/summary.txt`：variant、scope、test_exit_code、verify_seconds、total_seconds、expected。

## 查询次数上界（API-23 实测）

固定数据每类 12 条，MongoDB profiler 只统计请求时间窗内应用数据库的读操作（find/aggregate/count/distinct/getMore），不含 profiler 自身。

| 请求 | 参考解实测 | 替代解实测 | 阈值 |
| --- | ---: | ---: | ---: |
| 看板 `/api/curator/dashboard` | 8 | 4 | <= 10 |
| 审计 `/api/curator/audit` | 4 | 4 | <= 8 |
| 浏览 `/api/swaps` | 7 | 4 | <= 10 |
| 我的申请 `/api/applications/mine` | 7 | 4 | <= 10 |

参考解按批次查询班次、角色、成员与申请；替代解一次读取嵌入文档后在内存连接。逐行查询会远超阈值。

## 截图（参考解与替代解各 7 张，均来自真实 Playwright 运行）

| 文件名 | 视口 | 画面与状态 |
| --- | --- | --- |
| `login-error-1280.png` | 1280×800 | 登录页错误密码提交后，`#login-alert` 可见并说明用户名或密码不正确；页面无横向溢出 |
| `volunteer-1280.png` | 1280×800 | 志愿者页发布换班成功后，`#my-postings` 出现 open 发布卡片；日程、发布、筛选、我的发布/申请/浏览区域可见 |
| `volunteer-390.png` | 390×844 | 同一志愿者页窄屏布局，卡片与控件纵向换行，无横向滚动 |
| `apply-conflict-1280.png` | 1280×800 | 申请不合约岗位换班时 `#browse-alert` 显示 409 原因；已填写的申请说明仍保留在输入框 |
| `apply-conflict-390.png` | 390×844 | 上述冲突状态的窄屏布局，同样保留输入并显示可读 alert，无横向溢出 |
| `coordinator-1280.png` | 1280×800 | 协调员看板：筛选/分页控件、换班卡片、申请与审核按钮、审计列表可见 |
| `dashboard-conflict-390.png` | 390×844 | 页面打开后申请被旁路通过，页面点击通过得到 409；`#dashboard-alert` 可见且审核备注保留；窄屏无横向溢出 |

未提供视频；交互与状态以 Playwright 真实断言、失败/成功截图与 API 回读共同证明。

## 重新生成

```sh
node scripts/verify.mjs --variant reference --scope all --out docs/evidence/runs/reference
node scripts/verify.mjs --variant alternative --scope all --out docs/evidence/runs/alternative
node scripts/verify.mjs --variant starter --scope regression --out docs/evidence/runs/starter-regression
node scripts/verify.mjs --variant starter --scope all --expect-fail --out docs/evidence/runs/starter-all
node scripts/verify.mjs --variant mutant:m1-no-transaction --scope all --expect-fail --out docs/evidence/runs/mutant-m1-no-transaction
```

每个输出目录会生成 tests.log、summary.txt、web.log 与 screenshots/；在离线环境需已有镜像缓存与 npm 缓存。截图只在 UI 用例执行到相应步骤时产生。