# 来源与授权说明

## 1. 作品身份与原创性

- 作品：**TideTurn 海岸艺术节志愿者换班集市**，一道「Express + MongoDB 功能开发」完整题包。
- 版本与形成日期：2026-12-28 组装并实测；后续修改按 Git 提交记录为准。
- 作者：TideTurn Task Package Contributors（为本题包原创开发而设立的合成署名）。
- 原创范围：TASK.md、starter 初始工程及其既有排班功能、合成种子数据、参考解与替代解补丁、verifier 黑盒测试、六个缺陷变体、验证脚本、说明与证据，均为本题包专门原创编写。没有复制或改写任何第三方项目源码、真实生产代码、真实活动数据或网络模板。设计时只参考了 Express、Node.js、MongoDB 与 Playwright 的公开接口与文档。
- verifier 的独立性：verifier 的用例矩阵与初始设计由一名未阅读参考解、替代解与缺陷补丁的独立验收工程师，只依据 TASK.md、starter 与原始验收要求完成；参考解与替代解实现均未作为其设计输入。输入范围、矩阵与复核发现见 [docs/verifier-design.md](docs/verifier-design.md)。

## 2. 合成数据与虚构声明

- 「TideTurn 海岸艺术节」、Rowan Vale、Sasha Merrow、Mira Quill、Jonas Reed、Talia Finch、Owen Marsh、Priya Lantern、Dante Cove 等姓名、岗位名称、班次、资质代码、资质编号、账号与密码全部为虚构，不对应任何真实活动、组织、志愿者或生产系统。
- 种子数据由 `starter/src/domain/seed-data.js` 的固定结构生成。艺术节开始日默认为种子运行日 UTC 零点加 30 天，可用 `SEED_ANCHOR_DATE` 固定；成员、岗位、班次、资质、合计工时与摘要结构固定。种子密码仅用于本地合成演示，不是任何线上服务的有效凭证。
- 没有真实个人资料、真实客户名称、生产数据、有效访问令牌、平台密钥、支付信息或未授权第三方素材。测试与截图只使用本次运行临时创建的合成成员和班次。

## 3. 授权范围

- **原创代码**（starter 与 reference/alternative 补丁、verifier 代码、mutants、scripts、Dockerfile 等）采用根目录 [LICENSE](LICENSE) 的 **MIT License**。
- **题面、说明、合成数据、验收用例、截图与测试证据**采用 [LICENSE-DOCS.md](LICENSE-DOCS.md) 的 **CC BY 4.0**。
- 上述授权明确覆盖为 **AI 模型训练、评测、微调、蒸馏与基准测试** 而复制、处理、传播、修改和再分发本题包的权利，允许为适配训练/评测进行改写和加工，不因使用目的额外收费或附加限制；允许在衍生数据、模型评估报告和再分发中传播，条件是保留本说明与相应许可声明。
- 使用者可出于研究、教学、商业或非商业目的使用、修改与再分发。第三方组件不在此授权范围内，见下节。

## 4. 第三方组件

本仓库只依赖官方 Docker 镜像与公共 npm 包。直接依赖、锁定版本、来源与许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。传递依赖按各自 package 中的 LICENSE 文件授权；npm 锁文件保留完整版本、integrity 与来源地址以便审计。MongoDB Community Server 采用其官方 SSPL 许可，本仓库仅通过官方镜像使用，不重分发其二进制；使用或再分发镜像/派生镜像时请自行遵守其许可证。

## 5. 证据真实性与再生成

- `docs/evidence/` 中的日志、退出码、用例数与截图来自本仓库脚本的真实运行，未用估算值或预想输出替代。日志路径与对应环境见 [docs/evidence/README.md](docs/evidence/README.md)。
- 重新生成证据：`node scripts/verify.mjs --variant <starter|reference|alternative|mutant:<id>> --scope <all|regression|api|ui> --out <目录>`。每次使用干净临时工程副本与空数据卷；首次构建需可访问镜像与 npm 仓库。
- 证据文件不含平台账号密钥、内部令牌、个人资料或生产数据。
