# TideTurn 换班集市 — Express + MongoDB 功能开发题包

TideTurn 海岸艺术节志愿者换班集市是一道完整的、可独立复现的「Express + MongoDB 功能开发」任务：在既有排班工程上增量实现换班发布、申请、审批、资格/休息/工时边界、并发幂等审计与双视口可访问页面。所有组织、人员、岗位、班次和资质均为原创虚构，不含真实个人资料或生产数据。

## 目录结构

| 路径 | 内容 |
| --- | --- |
| [TASK.md](TASK.md) | 任务说明：业务、三轮反馈、边界表、API/页面契约、启动与验收 |
| [starter/](starter/) | 初始 workspace：可运行的 Express 5 + 官方 mongodb 7.x 工程，保留旧功能，新换班接口返回未实现 |
| [reference/solution.patch](reference/solution.patch) | 参考解补丁：独立换班/申请/审计集合 + MongoDB 多文档事务 + 排班版本守卫 + 局部唯一索引 |
| [alternative/solution.patch](alternative/solution.patch) | 另一套正确实现：换班/申请/审计嵌入班次单文档 + 原子条件更新 + 按申请人串行锁 |
| [verifier/](verifier/) | 黑盒 verifier：回归、API/并发/幂等/边界/查询次数、Playwright 双视口键盘与冲突提示 |
| [mutants/](mutants/) | 六个缺陷变体补丁与 [manifest.json](mutants/manifest.json) |
| [scripts/verify.mjs](scripts/verify.mjs) | 自动验证入口：干净临时工程副本、干净数据卷、独立 Compose 项目、保存原始日志 |
| [docker-compose.yml](docker-compose.yml) | MongoDB 7.0 单节点副本集、Node 22 web、verifier 服务 |
| [docs/verifier-design.md](docs/verifier-design.md) | 独立验收工程师的输入范围、用例矩阵与复核记录 |
| [docs/evidence/](docs/evidence/) | 真实测试日志、摘要、运行环境与截图 |
| [PROVENANCE.md](PROVENANCE.md) | 来源、原创性、虚构数据与授权说明 |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | 第三方依赖、镜像版本、来源与许可证 |
| [LICENSE](LICENSE) / [LICENSE-DOCS.md](LICENSE-DOCS.md) | 原创代码 MIT；题面、说明与合成数据 CC BY 4.0 |

## 环境要求

- Docker Engine 与 Compose（开发实测 Docker 29.x、Compose v5.x），首次运行可访问镜像仓库与 npm 仓库。
- Node.js 22+ 仅用于根目录编排脚本 `scripts/verify.mjs`；没有额外根依赖。
- 镜像使用固定标签：`mongo:7.0.50`、`node:22.24.0-alpine`、`mcr.microsoft.com/playwright:v1.65.1-noble`。
- 应用依赖锁定在 `starter/package-lock.json`（Express 5.3.0、mongodb 7.5.0）；verifier 依赖锁定在 `verifier/package-lock.json`（mongodb 7.5.0、Playwright 1.65.1）。

## 手动启动与体验

在仓库根目录：

```sh
docker compose down -v
docker compose up -d --build
docker compose logs web
```

Compose 会创建真实 MongoDB 7 单节点副本集（服务名 `mongo`）、初始化副本集（`mongo-init`），再启动 Node 22 上的 web（容器内端口 3000）。web 映射到主机的端口由 `TT_WEB_PORT` 设置；不设置时自动分配可用端口，可从 `docker compose port web 3000` 查看。在浏览器打开该端口即可看到登录页。

首次空库启动会写入合成种子：协调员 `rowan`、`sasha`；志愿者 `mira`、`jonas`、`talia`、`owen`、`priya`、`dante`；演示密码 `TideTurn!2026`。清空重建用 `docker compose down -v` 后再启动。种子日期以启动日 UTC 零点加 30 天为艺术节开始日，可用 `SEED_ANCHOR_DATE=YYYY-MM-DD` 固定锚点；种子内容摘要与数量不随锚点变化。

starter 页面已有登录与个人日程，换班集市提示尚未实现。若要应用参考解：

```sh
git apply --directory=starter reference/solution.patch
```

应用后重新构建 `docker compose up -d --build`，即可使用完整志愿者与协调员页面（`/volunteer`、`/coordinator`）。

## 自动验证

在仓库根目录用 Node 22 运行（首次构建 verifier 镜像需要几分钟）：

```sh
node scripts/verify.mjs --variant reference --scope all
node scripts/verify.mjs --variant alternative --scope all
node scripts/verify.mjs --variant starter --scope regression
node scripts/verify.mjs --variant starter --scope all --expect-fail
node scripts/verify.mjs --variant mutant:m1-no-transaction --scope all --expect-fail
```

- 每次运行复制 starter 到临时目录，按需应用补丁，启动独立 Compose 项目与空数据卷，健康检查后运行 verifier；结束后清理容器与卷。
- 结果写到 `--out` 指定目录（默认 `verification-output/<variant>/`）的 `tests.log`、`web.log` 与 `summary.txt`。`summary.txt` 记录 scope、test_exit_code、耗时与预期。
- `reference` 与 `alternative` 期望退出码 0（全部回归 + 新契约 + UI 通过）；`starter --scope regression` 期望退出码 0；`starter --scope all` 与任一 mutant 期望非 0（新契约失败）。`--expect-fail` 只改变编排脚本的返回码判定，不改变 verifier 的真实退出码，后者仍写入 `summary.txt`。
- verifier 是黑盒的：只通过 HTTP、浏览器页面与可观察的持久化结果验证，不 require 应用代码、不依赖参考解集合形状。查询次数上界用 MongoDB profiler 对固定数据下的看板/审计请求计数。

已提交的真实运行日志、退出码、测试数与截图索引见 [docs/evidence/README.md](docs/evidence/README.md)；独立设计/复核记录见 [docs/verifier-design.md](docs/verifier-design.md)。

## 实测结果摘要

完整日志与截图索引见 [docs/evidence/README.md](docs/evidence/README.md)，逐变体矩阵见 [docs/evidence/variant-matrix.md](docs/evidence/variant-matrix.md)。

| 运行 | verifier 退出码 | tests / pass / fail | 结论 |
| --- | ---: | --- | --- |
| 参考解 `--scope all` | 0 | 39 / 39 / 0 | 全过 |
| 替代解 `--scope all` | 0 | 39 / 39 / 0 | 另一架构同一 verifier 全过 |
| starter `--scope regression` | 0 | 7 / 7 / 0 | 旧功能基线通过 |
| starter `--scope all` | 1 | 39 / 9 / 30 | 旧功能 7 项 + 既有登录页 2 项过；新契约 30 项真实失败 |
| 六个缺陷变体 `--scope all` | 均为 1 | 各自失败 1-5 项 | 逐类捕获（见矩阵） |

Docker 内 API-23 实测读操作数：参考解 8/4/7/7（看板/审计/浏览/我的申请），替代解 4/4/4/4，均低于阈值 10/8/10/10。

## 缺陷变体

每个补丁应用在参考解之上，逐类验证 verifier 能抓住真实缺陷：

| id | 缺陷类别 | 预期 |
| --- | --- | --- |
| `m1-no-transaction` | 去掉多文档事务，并发批准留下不一致/超工时半更新 | verifier 失败 |
| `m2-missing-rest-gap` | 只判时间重叠，遗漏班次前后 10 小时休息 | verifier 失败 |
| `m3-skip-approval-hours` | 申请时计算 20 小时上限，批准时不复查 | verifier 失败 |
| `m4-ignore-qualification-expiry` | 只查资质存在，忽略班次结束时刻前失效 | verifier 失败 |
| `m5-missing-idempotency` | 不保存/回放 Idempotency-Key，重复通过重复写审计 | verifier 失败 |
| `m6-dashboard-ignores-role` | 看板接口漏掉协调员角色校验 | verifier 失败 |

## 来源与授权

本仓库的名称、人物、岗位、班次、资质编号、题面、种子数据、参考解、替代解、verifier 与缺陷变体均为本次任务原创或合成构建，没有复制真实项目代码或真实生产数据。原创代码与测试采用 MIT；题面、说明、合成数据与截图采用 CC BY 4.0，均明确允许 AI 模型训练、评测、修改与再分发，不附加额外限制。第三方组件仅官方镜像与公共 npm 包，详见 [PROVENANCE.md](PROVENANCE.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。