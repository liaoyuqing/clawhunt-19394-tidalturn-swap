# 实测环境

测量日期：2026-12-28（UTC 晚间）至 2026-12-29 凌晨（Asia/Shanghai）。

## 编排与容器

| 项目 | 实测值 | 获取方式 |
| --- | --- | --- |
| 编排主机 Node.js | 22.22.2 | 根编排脚本 `scripts/verify.mjs` 仅用标准库；verifier 不依赖主机 Node |
| 主机 Docker Engine | 29.10.1（Docker Desktop） | `docker version` |
| 主机 Docker Compose | v5.8.1 | `docker compose version` |
| web 容器 Node.js | v22.24.0 | `docker run --rm node:22.24.0-alpine node -v` |
| web 容器 npm | 10.9.9 | `docker run --rm node:22.24.0-alpine npm -v` |
| MongoDB 镜像 / server | `mongo:7.0.50` / mongod 7.0.50 | `docker run --rm mongo:7.0.50 mongod --version` |
| web 基础镜像 | `node:22.24.0-alpine` | Dockerfile |
| verifier 基础镜像 | `mcr.microsoft.com/playwright:v1.65.1-noble` | verifier/Dockerfile |
| Playwright npm | 1.65.1 | verifier/package-lock.json |
| 浏览器 | 基础镜像内置 Chromium（Playwright 1.65.1 配套） | UI 测试无头启动 |

MongoDB 为单节点副本集 `rs0`，服务名 `mongo`；应用与 verifier 均在 Compose 默认网络内，不依赖主机固定端口。主机映射端口由 `TT_WEB_PORT` 控制，证据运行使用自动分配端口。

## 应用依赖（starter/package-lock.json 锁定）

| 依赖 | 版本 | 许可证 |
| --- | --- | --- |
| express | 5.3.0 | MIT |
| mongodb（官方 Node.js 驱动） | 7.5.0 | Apache-2.0 |

## verifier 依赖（verifier/package-lock.json 锁定）

| 依赖 | 版本 | 许可证 |
| --- | --- | --- |
| mongodb | 7.5.0 | Apache-2.0 |
| playwright | 1.65.1 | Apache-2.0 |

`package-lock.json` 保留每个传递依赖的解析地址与 integrity。首次构建需要访问镜像仓库与 npm 仓库；后续在已有镜像/缓存的环境可离线重复启动与运行。

## 可重复性说明

- 每次 `scripts/verify.mjs` 运行都复制 starter 到临时目录、按需应用补丁、创建独立 Compose 项目与空数据卷，结束时 `down -v` 清理。
- 种子日期以运行日 UTC 零点 + 30 天为锚点，可用 `SEED_ANCHOR_DATE` 固定。成员/岗位/班次/资质数量、合计工时与内容摘要在同一天两次清空重建中相同；跨日锚点变化只平移日期，不改变数量、岗位关系与工时合计。实际三次独立空卷重建（`runs/reference`、`runs/alternative`、`runs/starter-regression` 的 `web.log`）得到相同种子摘要：成员 8（协调员 2、志愿者 6）、角色 5、班次 5、合计 20 小时、资质 21 条，digest 相同；因此两次清空重建的可重复性有直接日志佐证。
- 测试 fixture 使用相对当前时刻的未来日期（UTC 零点加 2 天为基准），不依赖固定日历日期；所有测试数据通过本次运行的公开 API 创建，不使用真实个人资料。