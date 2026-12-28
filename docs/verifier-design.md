# TideTurn 换班集市 · verifier 独立设计说明

> 设计者：独立验收工程师（独立上下文）。
> 题面：仓库根 `TASK.md`；初始工程：`starter/`。
> 本说明与 `verifier/` 初稿同时产出；后续参考解/替代解/反例的验证由复核方执行，本设计者未读取这些材料。

## 1. 输入范围与隔离声明

### 1.1 只读的设计输入

- 仓库根 `TASK.md`（任务说明、三轮反馈、边界表、API/页面契约、AC）
- 原始订单验收要求快照（5 条 AC 原文与需求描述；设计阶段只读的工作输入，未作为独立文件随公开仓库分发）
- `starter/`（只读；读取了 `src/`、`public/`、`test/legacy.test.mjs`、`scripts/seed.js`、`package.json`、`Dockerfile`，用于确认旧功能、种子账号、错误码与 `scheduleVersion` 递增规则）
- 仓库根 `docker-compose.yml`（验证编排、服务名、环境变量、verifier 挂载）
- 仓库根 `scripts/verify.mjs`（临时副本、variant 应用方式、scope 传递、证据输出）

### 1.2 明确没有读取的内容

- `reference/`、`alternative/`、`mutants/`、`build/`、`smoke.mjs`、任何参考实现/答案/缺陷补丁/日志；
- 其他任务的目录；
- 未调用任何云端任务平台接口，未创建仓库，未写交付正文或复核记录；
- 未读取 `starter` 之外的业务代码，未 `require/import` 应用代码，未读应用私有函数；
- 未修改 `starter/`、`TASK.md`、根 `docker-compose.yml`、`scripts/verify.mjs`、`reference/` 等文件。

### 1.3 写入范围

- `verifier/**`：`package.json`、`package-lock.json`、`Dockerfile`、`.dockerignore`、`scripts/run-tests.mjs`、`tests/helpers.mjs`、`tests/ui-helpers.mjs`、`tests/regression.test.mjs`、`tests/api.test.mjs`、`tests/ui.test.mjs`、本地 `node_modules/`（被 `.dockerignore` 排除）；
- `docs/verifier-design.md`（本文件）；
- 按验收约定命令运行根 `scripts/verify.mjs` 产生的 `docs/evidence/runs/verifier-dev-*` 日志与截图（验证证据，不修改任何被测代码）。

## 2. 交付物与运行方式

- Node 22 ESM，`node:test`；dependencies 仅 `playwright@1.65.1` 与 `mongodb@7.5.0`，`package-lock.json` 为本地 `npm install --no-audit --no-fund` 生成（lockfileVersion 3）。
- `Dockerfile` 使用 `FROM mcr.microsoft.com/playwright:v1.65.1-noble`，`WORKDIR /verifier`，`COPY package*.json` → `RUN npm ci --no-audit --no-fund` → `COPY . .`，`CMD ["node","scripts/run-tests.mjs"]`。
- `scripts/run-tests.mjs` 按 `SCOPE=all|regression|api|ui` 选择测试文件，用 `node --test --test-concurrency=1 --test-reporter=spec --test-timeout=240000` 运行，继承 stdio，最终以测试退出码退出。
- 根 compose 的 verifier 服务以 `BASE_URL`、`MONGODB_URI`、`DB_NAME`、`SCOPE`、`TEST_LABEL`、`SCREENSHOT_DIR` 运行；所有断言不依赖 `TEST_LABEL`。
- 所有测试数据通过公开 API 创建：种子协调员 `rowan` 登录后，用 `POST /api/curator/members`（新成员/新协调员）、`POST /api/curator/roles`（唯一新岗位）、`POST /api/curator/accreditations`（授权）、`POST /api/curator/shifts`（新班次）建立隔离 fixture；密码 `TideTurn!2026` 只用于种子账号，新建成员用 `SyntheticTestPass!2026`。
- MongoDB 驱动只出现在 `tests/api.test.mjs` 的 API-23，仅用于 `profile=2`、读取 `system.profile` 与按请求时间窗统计读操作；不读写任何业务集合。

## 3. 黑盒边界与数据隔离策略

1. 每个用例自行创建唯一的岗位、成员、班次与换班，不依赖其他用例或种子排班状态（回归用例除外，它验证的就是种子旧功能）。岗位筛选、`/api/swaps/mine`、`/api/applications/mine` 都按本用例的新岗位或新成员过滤，因此即使同一数据库里累积了前序用例的数据，`total` 仍可精确断言。
2. 所有时间 fixture 相对一个固定 UTC 基准日（当前时刻 + 2 天所在 UTC 日的零点）加偏移；用例使用 dayOffset 8–25，远在未来，不受运行时日期影响，也不与种子班次（约 30 天后）冲突。
3. 旧功能回归直接使用种子协调员/志愿者与上述公开 API，不直接访问数据库。
4. 每个 UI 用例用新角色/新成员/新班次/新换班，通过 API 预置数据；浏览器上下文独立、`page.setDefaultTimeout(6000)`，starter 缺元素时快速失败而不是等待长超时。
5. 每个 `node:test` 顶层用例独立执行，runner 固定 `--test-concurrency=1`；API 文件内用例按声明顺序串行，避免审计总数/时间窗互相干扰。

## 4. 用例矩阵

共 **39** 个 `node:test` 用例：回归 7、API 25、UI 7。下表“依据”引用 TASK 的章节/边界表或 REQUIREMENT 的 AC。

### 4.1 `tests/regression.test.mjs`（starter 必须全绿）

| ID | 依据 | 前置数据 | 操作 | 先验预期 |
| --- | --- | --- | --- | --- |
| REG-01 | §1、AC2 | 无 | `GET /api/health` | 200，`ok:true`，`database:"ok"` |
| REG-02 | §1、§4 既有接口 | 种子 `mira` | 错密码登录、正确登录、`GET /api/auth/me`、匿名 me、退出 | 错密码 401 `INVALID_CREDENTIALS`；登录 200、`tt_session` Cookie 带 `HttpOnly`；me 返回 `mira/volunteer`；匿名 me 401 `UNAUTHENTICATED`；退出 `Set-Cookie` 带 `Max-Age=0` |
| REG-03 | §1 个人日程 | 种子 `mira` | `GET /api/shifts/mine` | 非空，全部 `assignedMemberId=mem_mira`，包含 `shf_d1_gallery` |
| REG-04 | §1、§4 权限 | 种子 `mira` | 以志愿者调用 9 个协调员写/读接口；匿名调用 5 个需登录接口；`GET /api/roles` | 志愿者全部 403 `FORBIDDEN`；匿名全部 401 `UNAUTHENTICATED`；岗位列表 ≥5 且 `art-guide` 含 `general`、`art-walk` |
| REG-05 | §1、§3 排班版本 | 新角色/成员/班次 | 创建岗位并 PATCH 名称；创建成员并授权；创建班次；两次 PATCH 标题；查列表与个人日程 | 岗位改名生效、资质保留；成员列表含新成员及 `general` 资质；班次创建 `scheduleVersion=1`，两次 PATCH 后为 2、3；管理列表与个人日程回读到 3 |
| REG-06 | §1 入场核验 | 新角色/成员/班次 | 无资质核验；过期资质核验；有效资质核验；未排班成员核验 | 前两者 409 `CHECKIN_REJECTED`；有效资质 201 且 `checkin.memberId/shiftId` 正确；未排班 409 `CHECKIN_REJECTED` |
| REG-07 | §1、§4 权限 | 种子 `mira` | 志愿者/匿名调用 `POST /api/curator/checkins` | 403 `FORBIDDEN` / 401 `UNAUTHENTICATED` |

### 4.2 `tests/api.test.mjs`（新契约；starter 预期失败）

| ID | 依据 | 前置数据 | 操作 | 先验预期（错误码/断言） |
| --- | --- | --- | --- | --- |
| API-01 | §2 第一轮、§3 未来/唯一开放、§4 | 新岗位、owner、他人、owner 名下未来班次 | 匿名发布；他人发布；owner 发布；owner 再发布 | 匿名 401 `UNAUTHENTICATED`；他人发布被 4xx 拒绝（TASK 未定码，接受 400/403/409 任意非空 error）且 `role` 列表 total=0；owner 201，`status=open`、`ownerId`、`scheduleVersion=班次版本`、嵌套 `shift`、`applications=[]`；第二次 409 `SWAP_ALREADY_OPEN`，total=1 |
| API-02 | §2 第一轮“尚未开始”、§3 未来班次 | 两个 1.2 秒后开始的班次（一个 2.4 秒后结束），一个远未来班次 | 等待 3.2 秒后分别发布 | 已开始/已结束均 400 或 409（TASK 未定码）且不落库；远未来班次 201 `open` |
| API-03 | §2 第一轮、§3 取消 | 新岗位、owner、applicant、未来班次、一条 pending 申请 | 匿名取消；申请者取消；owner 取消；再次取消；重新发布 | 匿名 401；非 owner 403 `NOT_POSTING_OWNER` 且仍 open；owner 200，`swap.status=cancelled`，pending 申请变 `closed`（双方接口回读），班次归属与 `scheduleVersion` 不变，open 列表 total=0、cancelled 列表 total=1；无幂等键二次取消 409（任意码）；重新发布得到新 swap id 且 open |
| API-04 | §2 第一轮撤回、§3 本人与角色 | 新岗位、owner、applicant、bystander、future 班次、pending 申请 | 匿名/旁观者/owner/协调员撤回；applicant 撤回；再次撤回 | 匿名 401；其他主体均 403 `NOT_APPLICATION_OWNER`（协调员也不能代撤）；applicant 200 `withdrawn`；swap 仍 open、申请保留为 withdrawn、归属/版本不变、审计 total=0；无幂等键二次撤回 409（任意码） |
| API-05 | §2 第一轮“非自己的开放换班”、§3 本人与角色、§4 | 新岗位、owner、applicant、future 班次 | 匿名申请；owner 申请自己的发布；applicant 申请；owner 取消后新成员申请；访问/申请不存在的 swap | 匿名 401；owner 申请自己的班 409 `OWN_SHIFT` 且不落库；applicant 201 `pending` 且 swapId/shiftId/applicantId/note/时间字段正确；取消后申请被 400/409 拒绝（任意码）且不落库；不存在的 swap 404 `NOT_FOUND` |
| API-06 | §2 第二轮“全部资质代码”、§3 资质存在 | 岗位要求 `general`+`art-walk`；applicant 仅 `general`；owner、班次、发布 | 申请；补授 `art-walk` 后再申请 | 首次 409 `QUALIFICATIONS_MISSING`、`/api/applications/mine` total=0；补齐后 201 `pending` |
| API-07 | §2 第二轮、§3 资质有效 | 岗位要求 `general`；班次结束 E；成员 A `validUntil=E`、成员 B `validUntil=E-1min` | A 申请；B 申请；审批 A | A 201 `pending` 并可被 200 通过为 approved/filled；B 409 `QUALIFICATIONS_EXPIRED` 且不落库 |
| API-08 | §2 第二轮、§3 前后休息 | 目标班次 `[D10 12:00,14:00)`；四个申请人的其他班次分别为前/后间隔恰好 10h、9h59 | 四人分别申请 | 恰好 10h 的两人 201 `pending`；9h59 的两人 409 `REST_INSUFFICIENT` 且不落库 |
| API-09 | §2 第二轮半开区间、§3 重叠/休息 | 目标班次 `[12:00,14:00)`；五个申请人分别有前部重叠、后部重叠、完全包含、紧邻前班 `[10:00,12:00)`、紧邻后班 `[14:00,16:00)` | 逐个申请 | 三个严格重叠 409 `SHIFT_OVERLAP`；两个紧邻 409 `REST_INSUFFICIENT`；均不落库（重叠用例假设实现先判重叠后判休息，见 §8） |
| API-10 | §2 第二轮、§3 累计时长 | 目标 2h；成员 A 另有 3×6h=18h；成员 B 另有 6h+6h+6h01=18h01；其余间隔均 ≥17h59 | A 申请、B 申请、审批 A | A 恰好 `20h` 201 `pending` 且审批 200；B `20h01` 409 `HOURS_EXCEEDED` 且不落库 |
| API-11 | §2 第二轮“申请不占工时/审批重查”、§4 | applicant 已有 14h；owner 两张 4h 目标班次；各自申请后合并会超 | 申请两个 swap（均 201）；审批第一个（200）；审批第二个 | 两个申请均受理；先批后第二个 409 `HOURS_EXCEEDED`；失败方班次归属/版本不变、swap 仍 open、申请仍 pending、该 swap 审计 total=0；成功方审计 total=1、归属 applicant |
| API-12 | §2 第一轮审批、§4 审计字段 | 新岗位、owner、app1、app2、future 班次、两条 pending 申请 | app1 通过（带 decisionNote）；回读；再次通过 app1；通过 app2；owner 取消 filled；app2 申请 filled | 200：swap `filled`、app1 `approved`、`decidedBy=mem_rowan`、`decidedAt`、`decisionNote`；审计 `action=approved`、swapId/shiftId/applicationId/actorId/at/fromMemberId/toMemberId 正确；`closedApplicationIds` 仅 app2；详情 app1 approved/app2 closed；app2 的 mine 为 closed；班次归属 app1 且 `scheduleVersion` **不变**（审批不递增）；重复通过 app1 409 `APPLICATION_NOT_PENDING`、审计仍 1；通过 closed app 409（任意码）；取消 filled 409（任意码）且仍 filled、归属不变；申请 filled 被 400/409 拒绝且不落库 |
| API-13 | §2 第一轮拒绝、§4 权限 | 同 API-12，两条 pending 申请 | owner/applicant 尝试通过/拒绝；匿名；协调员拒绝 app1（带 decisionNote）；通过已拒绝 app | 志愿者 403 `FORBIDDEN`，匿名 401 `UNAUTHENTICATED`；拒绝 200：swap 仍 `open`、app1 `rejected`、决定人/备注/时间正确、班次归属与版本不变、审计 total=0、app2 仍 pending、mine 为 rejected；通过已拒绝 app 409 `APPLICATION_NOT_PENDING`、审计仍 0 |
| API-14 | §4 审计只追加 | 分别构造拒绝、撤回、取消、版本失效失败审批、一次成功通过 | 记录全局审计 total 前后，逐项回读 swap 审计；尝试 POST/DELETE 审计 | 拒绝/撤回/取消/失败审批期间 total 不变；成功通过恰好 +1；前四类 swap 审计 total=0、成功 swap total=1；`POST /api/curator/audit` 与 `DELETE /api/curator/audit/:id` 均 4xx，删除后审计仍 1 |
| API-15 | §2 第一轮发布保存版本、§3 排班版本 | 两组：发布后 PATCH 再申请；申请后 PATCH 再审批 | PATCH 班次标题（版本 +1）；分别申请/审批 | 申请 409 `STALE_SCHEDULE` 且不落库、swap 仍 open、`swap.scheduleVersion` 保持旧值而 `swap.shift.scheduleVersion` 为新值；审批 409 `STALE_SCHEDULE`，归属/版本不变、swap open、申请 pending、审计 0 |
| API-16 | §2 第二轮幂等、§4 | 四个班次/四个 swap、两名申请人 | 对发布、申请、撤回、通过、拒绝、取消分别用同一 `Idempotency-Key` 与同一内容请求两次 | 首次状态 201/201/200/200/200/200；重放均 2xx 且返回同一 swap/application/audit id；发布重放不新增 swap（role 下 total=1）；申请重放申请数=1；撤回重放仍 withdrawn 且申请总数 1；通过重放审计 id 相同、审计 total=1、归属不变；拒绝重放不新增审计/申请；取消重放 swap cancelled、申请 closed 且不重复、归属与版本不变；结束时 role 下恰好 4 条 swap（每班次一条） |
| API-17 | §2 第二轮幂等冲突、§3 幂等 | 两班次、两个 swap、同一 owner/申请人/协调员 | 发布 s2 复用发布 s1 的键；申请 w2 复用申请 w1 的键；通过 w2 复用通过 w1 的键（每次均改变资源/内容） | 三次均 409 `IDEMPOTENCY_CONFLICT`；被拒绝请求不落库（owner mine total=1、applicant mine total=1）；w2 仍 open、申请仍 pending、班次归属/版本不变、w2 审计 0；w1 审计仍 1 |
| API-18 | §2 第二轮幂等冲突 | 四个 swap、同一 applicant/owner/协调员 | 取消 w5 复用取消 w4 的键；撤回 app6 复用撤回 app5 的键；拒绝 w7 复用拒绝 w6 的键 | 三次均 409 `IDEMPOTENCY_CONFLICT`；w5 仍 open、app6 仍 pending、w7 仍 open 且 app7 仍 pending；w6/w7 审计 0 |
| API-19 | §2 第二轮“同一主体、同一操作”、§3 幂等、跨操作复用 | owner1、owner2（也是后续申请人）、两个各自名下班次、协调员 | owner1 发布 w1（键 K）；owner2 发布 w2（同键）；owner1 取消 w1（同键，不同操作）；owner1 申请 w2（同键，不同操作）；协调员拒绝该申请（同键，不同主体+操作） | owner2 的发布成功且换班 id 不同、`ownerId=owner2`；取消 200；申请 201 `pending`；拒绝 200 `rejected` 且 swap 仍 open；无一处报 `IDEMPOTENCY_CONFLICT` |
| API-20 | §4 列表契约、§2 第三轮筛选分页 | 新岗位 R/R2、owner、applicant；R 下 7 个 D10 open、3 个 D11 open、1 个 D12 filled（审批产生）、1 个 D12 cancelled，R2 下 1 个 D11 open | 组合查询 role/date/status、默认值、limit/page、重复页 | 默认 status=open（role R total=10）；role+status=all total=12；filled/cancelled 各 1 且 id 正确；date D10/D11/D12 分别 7/3/2，D12+open=0；R2 total=1；三项组合 total=3；示例项字段（owner/displayName/shift/roleName/时间/版本）齐全且 filled 的 `shift.scheduleVersion` 仍等于创建班次版本（审批只改归属）；默认 limit=10、hasMore=true；limit=5 三页 5/5/2、total=12、hasMore true/true/false、并集 12 无重复、重复请求顺序一致、第 4 页空且 hasMore=false；每页相邻项满足 `createdAt` 降序、同毫秒时 `id` 升序；limit=51/0、page=0 → 400 `VALIDATION_ERROR`；匿名 401 |
| API-21 | §4 swap 详情/mine/applications 契约、角色隔离 | 新岗位、owner1/owner2、app1/app2/outsider；swap1 有 app1+app2 两条申请（app2 被拒）、swap2 有 app1 申请 | 回读 mine、applications/mine、swap 详情（owner/协调员/申请人/无关成员） | mine 默认 all、owner1 total=1 且带全部 2 条申请（含 applicantDisplayName/note/status/swapId/shiftId）；无发布的成员 mine total=0；mine 的 status/role/date 过滤正确；app1 的 applications/mine 默认 all total=2，项含 shift.roleId/roleName/startAt、swap.ownerId/ownerDisplayName、applicantDisplayName；app2 默认 all total=1 且为 rejected，status=pending 为 0、rejected 为 1；role/date 过滤正确；详情：owner 与协调员 2 条、app1 仅自己的 1 条、app2 仅自己的 1 条、无关成员/另一 owner 0 条；匿名详情 401；不存在 swap 404 `NOT_FOUND` |
| API-22 | §4 看板/审计契约、§2 第三轮 | 新岗位 R/R2、owner、app1、app2；R 下 7 个班次（5 个 D10、2 个 D11）、R2 下 1 个 D12；发布后 app1 申请 s1/s2、app2 申请 s3；通过 s1、取消 D11 第 7 个 | 以志愿者/匿名访问 dashboard/audit；以协调员组合查询/分页/审计过滤 | 志愿者 403 `FORBIDDEN`、匿名 401 `UNAUTHENTICATED`；role R + all total=7、项含全部申请（filled 卡申请 approved、cancelled 卡、pending 卡、空申请数组）；R2 total=1；date D10/D11/D12 为 5/2/0；filled/cancelled 各 1；open=5；open+date D11=1；limit=3 三页 3/3/1、并集 7、排序稳定；默认 limit=10、items=7、hasMore=false；limit=51 → 400 `VALIDATION_ERROR`；审计按 swapId 过滤：s1 total=1 且 action/swapId/shiftId/applicationId/actorId/actorDisplayName/at/fromMemberId/fromDisplayName/toMemberId/toDisplayName 正确，s2 total=0 |
| API-23 | §2 第三轮“列表与审计查询固定次数上界”、§7 AC3 | 新岗位、owner、applicant；12 个各 1h 的班次；逐一发布、申请、审批，使 applicant 累计 12h 且产生 12 条审计 | 开启 profiler 后分别测：dashboard(role,status=all,limit=50) 12 项、audit(limit=12) 12 项、swaps(role,status=all,limit=50) 12 项、applications/mine(limit=50) 12 项 | 四个响应均 200 且 items=12（audit 页按 at 降序/id 升序）；应用读操作计数 dashboard ≤10、audit ≤8、swaps ≤10、applications/mine ≤10；计数以 `t.diagnostic` 输出便于复核（依据见 §6） |
| API-24 | §2 第二轮并发“两位协调员同时批准同一换班的两个申请” | 新岗位、owner、两名申请人、两名新协调员；每位参与者的 `general` 远未来有效；3 轮独立班次/swap | 每轮两个申请创建后，用 `Promise.all` 同时发两个不同协调员对两个申请的 approve | 每轮恰好 1 个 200、1 个 409（失败码接受 `APPLICATION_NOT_PENDING`/`SWAP_NOT_OPEN`/`SWAP_FILLED`/`SWAP_CLOSED`/`CONCURRENT_CONFLICT`/`NOT_PENDING`，TASK 未指定竞态失败方错误码）；最终 swap `filled`、胜者申请 approved、败者申请 `closed`、班次归属胜者申请人、该 swap 审计恰好 1 条且 applicationId/toMemberId/fromMemberId 正确 |
| API-25 | §2 第二轮并发“同一申请人两个换班合并超 20 小时” | 新岗位、owner、两名新协调员；3 轮各用一名新申请人，已有 14h（8h+6h）、`general` 远有效；每轮两个 4h 目标班次分别发布，各自申请均 201 | 每轮 `Promise.all` 同时发两个协调员分别审批两个 swap | 每轮恰好 1 个 200、1 个 409（失败码仅接受 `HOURS_EXCEEDED` 或 `CONCURRENT_CONFLICT`）；胜者班次归属 applicant；败者班次归属 owner、`scheduleVersion` 不变、swap 仍 open、申请仍 pending、败者 swap 审计 0、胜者审计 1；随后用 admin 串行重试败者审批，必须确定性 409 `HOURS_EXCEEDED` 且仍无半更新/无审计（验证审批重查） |

### 4.3 `tests/ui.test.mjs`（Playwright Chromium；starter 预期失败）

| ID | 依据 | 前置数据与视口 | 操作 | 先验预期（UI 断言/截图） |
| --- | --- | --- | --- | --- |
| UI-01 | §5 `/login`、§2 第三轮无溢出 | 种子账号；1280×800 后切 390×844 | 打开 `/login`；检查 h1、label、`#login-alert` 的 role/aria-live；填错密码后按 Enter | h1 含 `TideTurn`；`#username`/`#password` 有关联 label（明确要求“用户名/密码”）；alert 可见、`role=alert`、有 `aria-live`、文本含失败原因；仍在 `/login`；两视口 `scrollWidth ≤ clientWidth+1`；截图 `login-error-1280.png` |
| UI-02 | §5 键盘登录、退出、角色跳转 | 种子志愿者的新浏览器上下文；1280×800 | 从 body 开始按 Tab 直至 `#username`，输入、Tab 到 `#password`、Enter；登录后 Tab 到 `#logout-btn` 并 Enter；再直接访问 `/volunteer` | 登录跳转 `/volunteer`、h1 含“我的日程”、`#schedule-list` 可见；`#logout-btn` Tab 可达且有可见焦点（outline 宽度>0 或 box-shadow 非 none）；退出回 `/login`；退出后访问 `/volunteer` 被重定向 `/login` |
| UI-03 | §5 `/volunteer` 发布、刷新一致性、§2 双视口 | 新岗位/owner/一个未来班次；1280×800 后切 390×844 | 以 owner 会话打开 `/volunteer`；原生 select 选班次；Tab 到“发布换班”按钮并 Enter；API 回读；刷新；两视口检查溢出 | `#schedule-list` 含该班次；`#publish-shift` 有 label；Tab 到文本含“发布换班”的 button 且有可见焦点；Enter 后 `#my-postings [data-swap-id][data-status]` 出现且 `data-status=open`；`GET /api/swaps/mine` 含同一 swap 且 open；刷新后仍 open；两视口无横向溢出；截图 `volunteer-1280.png`、`volunteer-390.png` |
| UI-04 | §2 第三轮页面回读、冲突保留输入与 role=alert、双视口、键盘申请；补充验收约定 B（筛选变化即回读） | 新岗位 good(仅 general)/bad(general+art-walk)；owner；good/bad 两个开放 swap；applicant 仅 `general`；1280 后切 390 | 用 `#browse-role` 切到本次新建的 good 岗位（只按 change 事件，不点筛选提交按钮），只按该岗位隔离的卡填写 `#apply-note-<goodSwapId>`（label 含“申请说明”），Tab 到 `data-apply-swap` 并 Enter；再把 `#browse-role` 切到 bad 岗位，同样填写说明并 Enter 触发 409 | 切到 good 岗位后 `#browse-list` 仅 1 张卡且 id=goodSwap；good：`#my-applications` 出现 pending 卡（data-application-id/data-swap-id），API 回读 total=1、status pending、note 一致；切到 bad 岗位后仅 1 张卡且 id=badSwap；bad：`#browse-alert` 可见、`role=alert`、aria-live、文本非空且与先前（若有）成功文案不同；`#apply-note-<badSwapId>` 仍可见且 value 原样保留；`#my-applications` 不出现 bad 的卡；API total 仍 1；两视口无横向溢出；截图 `apply-conflict-1280.png`、`apply-conflict-390.png`；刷新后仅 good 的 pending 申请存在 |
| UI-05 | §5 `/volunteer` 撤回/取消按钮、刷新回读 | 新岗位、owner、otherOwner；owner 的开放发布；owner 对他人发布的 pending 申请；1280×800 | 打开 `/volunteer`；Tab 到 `data-withdraw-application` 按钮并 Enter；再 Tab 到 `data-cancel-swap` 按钮并 Enter；API 回读并刷新 | 撤回后 `#my-applications` 卡 `data-status=withdrawn`、API 为 withdrawn；取消后 `#my-postings` 卡 `data-status=cancelled`、API 为 cancelled；他人 swap 仍 open；owner 班次归属与 `scheduleVersion` 不变；刷新后 withdrawn/cancelled 仍在；无横向溢出 |
| UI-06 | §5 `/coordinator` 筛选/分页/通过/拒绝/审计、§2 键盘与刷新；补充验收约定 A/B（共享库隔离、筛选变化即回读） | 新协调员 C；owner；app1/app2；角色 R 下 7 个班次（D10 五个、D11 两个）、R2 下 1 个（D12），全部发布；app1 申请 s1/s2、app2 申请 s3；1280×800 | 打开 `/coordinator` 后**先**把 `#dash-role` 选成本次新建的 role.id（共享库中已有前序 API/UI 用例的换班，不断言未筛选的全局条数）；校验 filter 控件 label、`#dash-limit` 选项 5/10/20；先强制 limit=20 再断言隔离后的 7 项（不依赖页面默认页大小）；role 过滤保持生效，切 limit=5 后键盘 Enter 翻到第 2 页再返回；依次改 status/date/role（只触发 change，不点筛选按钮）；键盘通过 app1 并填 `#decision-note-<appId>`（label 含“审核备注”）；键盘拒绝 app2 并填备注；刷新后**重新选 role.id 并强制 `#dash-limit=20`** 再计数并回读；API 回读 | 选 role.id 后（选择器排除带 `data-application-id` 的申请元素）恰 7 项；limit=5 第 1 页 5 项、`#dash-page-info` 含当前页码，Enter 后第 2 页 2 项且页码文本变化，返回后 5 项；role R + open=7、all=7、date D10=5、清空 date=7；切到 otherRole 恰 1 项、切回 R 恰 7 项（全程不断言未筛选全局值）；通过后 app1 卡 approved、s1 卡 filled、通过按钮 Tab 可达且有可见焦点；拒绝后 app2 卡 rejected、s3 卡仍 open、按钮 Tab 可达且有可见焦点；刷新并重选 role.id 后恰 7 项且状态与 API 一致；本次通过产生的审计 id 在 `#audit-list [data-audit-id]` 可见；API：s1 filled、班次归属 app1、s1 审计 1、s3 审计 0、swap3 open；无横向溢出；截图 `coordinator-1280.png` |
| UI-07 | §2 第三轮审批冲突、`role=alert`、390 视口、刷新回读 | 新协调员 C；owner；applicant；一个开放 swap 与 pending 申请；390×844 | 在 `/coordinator` 填写 `#decision-note-<appId>`；由另一协调员（rowan）通过 API 抢先通过该申请；再 Tab 到 approve 按钮并 Enter | `#dashboard-alert` 可见、`role=alert`、aria-live、文本非空；`#decision-note-<appId>` 仍可见且 value 保留；390 下无横向溢出；截图 `dashboard-conflict-390.png`；刷新后申请 approved、swap filled；API 审计 total=1 且该审计 id 在 `#audit-list` 可见；班次归属 applicant；刷新后仍无横向溢出 |

## 5. 并发与幂等验证策略

### 5.1 并发

- 使用 Node 全局 `fetch` 对真实 HTTP 服务发请求，`Promise.all([approve1, approve2])` 同时发出，不经过任何直接数据库写入或应用内部钩子。
- API-24 同一 swap 的两个申请：每轮先创建两条申请，再让两名新协调员同时批准；重复 3 轮使用独立班次/swap。正确实现应当在第一笔提交后让另一笔在事务/条件更新中失败（409）；测试接受 TASK 未指定的竞态失败码集合，但严格断言成功数=1、失败状态=409、祭品申请为 closed、班次归属胜者申请人、审计恰 1 条。
- API-25 同一申请人的两个不同 swap：每轮使用全新申请人（已有 14h）避免前轮获批改变后续可批性；两个目标各 4h，单独 18h、合并 22h。`Promise.all` 后严格断言成功数=1、失败码为 `HOURS_EXCEEDED` 或 `CONCURRENT_CONFLICT`、败者班次/申请/swap/审计全部未变；随后再串行重试败者审批，必须稳定 409 `HOURS_EXCEEDED`，以排除“竞态时误报失败但后续仍可越过 20h 上限”的实现。
- 若被测实现把请求完全串行化，竞态用例仍会一胜一败，不会误杀；若实现存在“双方都读到旧状态后都提交”的缺陷，则会出现两个 200，测试立即失败。
- 三轮重复是为了让真实并行更可能落到临界区；断言是确定性的（不依赖具体哪一方赢）。

### 5.2 幂等

- 六个操作分别使用独立键验证“同主体+同操作+同键+同内容/资源”重放：发布（`rp-pub`）、申请（`rp-apply`）、撤回（`rp-withdraw`）、通过（`rp-approve`）、拒绝（`rp-reject`）、取消（`rp-cancel`）。重放后同时断言响应资源 id 相同与可观察副作用不重复（swap/申请计数、班次归属/版本、审计条数）。
- 冲突验证拆成两组，避免“先因状态不合法而被拒”掩盖幂等冲突：API-17 对发布/申请/通过分别以**仍处于合法状态**的第二个资源复用同一键；API-18 对取消/撤回/拒绝同理。三次均必须返回 409 `IDEMPOTENCY_CONFLICT`，并回读第二目标未被修改。
- 作用域验证：API-19 检查跨操作复用同一键成功、不同主体同操作同键不互相重放（owner2 发布不被 owner1 的发布键截获）。
- 重放成功状态码允许 200 或 201（TASK 只说“返回先前成功结果”，未固定重放状态码）；首次请求保持契约的 201/200。

## 6. 查询次数上界（MongoDB profiler）

- 仅 API-23 使用 `mongodb` 驱动：`db.command({ profile: 2 })` 开启当前数据库 profiler，读取 `system.profile`，结束 `profile: 0` 并关闭客户端。未对任何业务集合做读写。
- 测量方式：每个被测请求前静默 250ms → 记录请求起止时间 → 结束后再静默 250ms → 查询 `system.profile` 中 `ts` 落在 `[start-100ms, end+100ms]` 的条目。因用例串行且期间无其他应用请求，窗口内只有该次请求的服务端操作；额外缓冲吸收容器时钟抖动。
- 计数规则：只统计 `ns` 以 `DB_NAME.` 开头且不等于 `DB_NAME.system.profile` 的条目；`op=query` 或 `op=getmore` 计一次；`op=command` 且 command 顶层含 `find`/`aggregate`/`count`/`distinct`（排除 profiler 自身命令）计一次。写操作、`hello`/`ping`/session 管理命令不计。一次请求中的 `attachUser` 查成员、`countDocuments`（driver 7 用 aggregate 实现）、列表 find 与批量关联查询都计入，因此真实反映“每行再查一次”的 N+1。
- 先验阈值：
  - 看板 12 条（每条含 1 条申请）≤ **10**：合理批量实现预期为 attachUser 1 + swap find 1 + count 1 + 申请批量 1 + role 批量 1 + member 批量 1（如有）= 4–6；若每行查角色/成员/申请（≥12 额外读）必超。
  - 审计 12 条 ≤ **8**：预期 attachUser 1 + audit find 1 + count 1 + 成员显示名批量 1 = 3–4；每行查成员则 ≥13。
  - 浏览 12 条 ≤ **10**、`applications/mine` 12 条 ≤ **10**：同样预留 3–4 次批量关联查询余量；`applications/mine` 需关联 swap/shift/role/member，批量实现预期 5–7 次。
- 阈值取值参考验收约定给出的示例（12 条看板 ≤10、12 条审计 ≤8）并为合理批量实现留余量；本地仅有 starter 可运行，无法独立完成对通过实现的实测校准（见 §10、§11）。外部反馈参考实现的 dashboard 实测为 8 次（阈值 10，余量 2）；API-23 用 `t.diagnostic` 输出四个真实计数，其余三项的余量由复核方在参考解/替代解上直接复核。

## 7. 双视口、键盘与冲突可访问性策略

- 视口：桌面 `1280×800`，窄屏 `390×844`（`page.setViewportSize`）；溢出判定 `max(documentElement.scrollWidth, body.scrollWidth) ≤ documentElement.clientWidth + 1`。登录页、志愿者页、协调员页在成功路径或冲突路径至少各覆盖一次 390 视口。
- 键盘：登录从 body 起 Tab 到 `#username` → Tab 到 `#password` → Enter；退出/发布/申请/通过/拒绝/翻页/撤回/取消均先 `blur`，再逐次 Tab 直到 `document.activeElement` 满足目标控件属性，按 Enter 激活；每一步检查焦点样式：`outline-style != none && outline-width>0` 或 `box-shadow != none`。Tab 上限 60–120 次，失败会给出当前 activeElement 的清晰错误。
- 标签：`#username`（用户名）、`#password`（密码）、`#publish-shift`、`#apply-note-<swapId>`（含“申请说明”）、`#decision-note-<appId>`（含“审核备注”）、`#dash-role/#dash-date/#dash-status/#dash-limit` 均通过 DOM `element.labels` 校验存在关联 label。
- 提示区域：`#login-alert`、`#browse-alert`、`#dashboard-alert` 均校验 `role=alert`、`aria-live` 非空、可见且文本非空。冲突场景额外断言输入 value 原样保留、失败请求不产生持久化结果；申请冲突还断言 alert 文案相较之前的成功提示发生变化。
- 刷新回读：志愿者发布/申请/撤回/取消与协调员通过/拒绝/冲突后都调用 `page.reload()` 并再次断言 `data-status`，同时用对应 API 回读交叉校验。
- 筛选交互（补充验收约定 B）：协调员看板 `#dash-role/#dash-date/#dash-status/#dash-limit` 与志愿者筛选表单在字段变化后自动重新回读；UI 用例只通过 `selectOption`/`fill` 触发 change 并等待列表更新，不点击“筛选”提交按钮（页面保留提交按钮不冲突）。
- 超时：`page.setDefaultTimeout(6000)`、导航 15s、`waitForURL` 8s；node:test 单测上限 240s。starter 上缺失元素最多 6s 即失败。
- 截图：仅当 `SCREENSHOT_DIR` 设置时保存 `fullPage` PNG；稳定文件名 `login-error-1280.png`、`volunteer-1280.png`、`volunteer-390.png`、`apply-conflict-1280.png`、`apply-conflict-390.png`、`coordinator-1280.png`、`dashboard-conflict-390.png`。截图在对应断言之后执行，失败路径不会伪造成功截图。

## 8. 对 TASK 未明确点的容忍策略

TASK 未逐条规定错误码或顺序的地方，verifier 只约束行为，不锁死实现细节；TASK 明确给出的错误码则精确断言：

| 场景 | TASK 是否定码 | verifier 断言 |
| --- | --- | --- |
| 发布非本人名下/已开始/已结束班次 | 未定 | 400/403/409（发布非本人）或 400/409（已开始/已结束），`ok:false`、非空 `error`，且不落库 |
| 对 cancelled/filled 换班申请 | 未定 | 400/409 任意错误码，且不落库 |
| 取消 filled 换班、取消/撤回非待处理对象（无幂等键） | 未定 | 409 任意错误码，且状态不变 |
| 通过/拒绝已 closed 申请 | 未定 | 409 任意错误码 |
| 竞态失败方（同一 swap 双批） | 未定 | 409，错误码在常见集合内（含 `CONCURRENT_CONFLICT`） |
| 幂等重放的成功状态码 | 未固定 | 2xx（200/201），资源 id 与副作用严格相同 |
| `Idempotency-Key` 作用域 | 明确“同主体、同操作、同键、同资源+body” | 按此精确验证冲突与允许场景 |
| 审批对 `scheduleVersion` 的影响 | **明确：审批只改归属，不递增；PATCH 才递增** | API-12/API-20 断言审批后 `scheduleVersion` 保持创建时版本；PATCH 后 +1（回归 REG-05、API-15） |
| 重叠与休息同时违反时的优先级 | 边界表把重叠列为独立条件，且严格重叠必然也违反休息 | 严格重叠用例断言 409 `SHIFT_OVERLAP`；若某实现先判休息返回 `REST_INSUFFICIENT`，该用例会失败（见 §11 风险） |
| `apply` 对重复申请同一 swap 的处理 | 未规定 | 所有用例都避免同一成员对同一 swap 重复申请，不依赖该行为 |

## 9. 发现与修订

### 9.1 集成实测补充（Docker 正式运行阶段）
- **UI-04 计数等待竞态（集成复核发现并修订）**：成功申请后页面自身的后台 loadBrowse 与测试随后把 #browse-role 切到 badRole 触发的新请求可能交错；且切换前列表本来就只剩 1 条 goodSwap，原测试只 waitForElementCount(browseCards, 1) 会在新请求返回前立即通过，读到旧卡片。修订：先等待本次 badSwap.id 的卡片可见，再断言唯一卡片就是 badSwap。应用侧同步加入了列表请求序号守卫（过期响应丢弃），避免旧响应覆盖新筛选结果。该修订由整合工程师在 Docker 实测阶段发现并完成，独立设计者未参与此条修订，特此披露；测试断言与用例矩阵不变。
- **API-23 数组长度断言（集成复核发现并修订）**：profiler measure() 返回 {res, reads}，断言改为 reads.length 后通过；Docker 实测读操作数：看板 8、审计 4、浏览 7、我的申请 7（阈值 10/8/10/10）。


1. **API-24 测试自身缺陷（外部全套回归发现）**：`outcomes` 元素形状为 `{ res, app, applicant }`，但胜者断言写成 `winner.applicantId`（`undefined`）。已改为 `winner.app.applicantId`，两处（班次归属、审计 `toMemberId`）均已修正；已 `node --check`。此缺陷仅影响参考解上的并发用例，不影响 starter 回归。
2. **审批与 `scheduleVersion` 的断言核对（实现方澄清）**：按澄清“审批只改归属、不递增；PATCH 才递增”逐项复核：API-20 把 filled 换班的 `sample.shift.scheduleVersion` 与创建时 `filledShift.scheduleVersion` 比较，预期相等，原文断言正确，补充了 message；API-12 新增显式断言 `approval ... scheduleVersion must not be incremented`；API-11/API-25 的失败审批版本不变、API-03/04/13/16 的取消/撤回/拒绝不变、REG-05/API-15 的 PATCH +1 均与此一致；没有发现把审批预期为 +1 的断言。
3. **UI 测试文件误写（自查）**：首次写入 `tests/ui.test.mjs` 时变量串用，误把 `ui-helpers.mjs` 内容写入该路径；重新核对文件头后整体重写为完整的测试源码，并显式用 `node --check` 与文件头检查确认；`ui-helpers.mjs` 未受影响。
4. **全局审计数量假设（自查）**：原 UI-06/UI-07 直接断言 `#audit-list` 中审计行数等于 1，但 UI 测试与 API 测试共用数据库，前序 API 用例已产生审计记录，该断言会误杀正确实现。已改为：先从 `GET /api/curator/audit?swapId=...` 取本次通过产生的 `audit.id`，刷新后断言该 `data-audit-id` 在 `#audit-list` 可见；“拒绝不新增审计”改用 API `total=0` 校验。
5. **DOM 选择器稳健性（自查）**：`#my-applications [data-swap-id]` 会同时匹配申请卡与撤回按钮（契约允许按钮也带 `data-swap-id`），相关计数改为 `[data-application-id][data-swap-id]`；看板换班卡计数/状态选择器加 `:not([data-application-id])`，避免申请元素也带 `data-swap-id` 时误计数。
6. **未规定错误码的容忍（自查）**：API-01 非本人发布原先限制为 `OWN_SHIFT/NOT_SHIFT_OWNER/FORBIDDEN`，按 TASK 未定码改为 400/403/409 任意非空 error + 不落库；API-21 删除对 pending 申请必须序列化 `decisionNote` 字段的假设。其余 TASK 明确的错误码保持精确断言。
7. **UI 失败反馈断言（自查）**：申请冲突要求 alert 文本相对先前成功提示发生变化，防止实现仅保留上一次成功提示而蒙混；但不断言具体中文措辞，仅要求非空、可见、`role=alert` 且带 `aria-live`。
8. **UI-06 全局条数假设（补充验收约定 A，已修订）**：verifier 所有用例共用一份数据库；即使只跑 `ui.test.mjs`，UI-03/04/05 也已留下换班，`SCOPE=all` 时 API 用例更多，原先“进入看板先等未筛选的 8 条”会误杀正确实现。已改为进入后立刻把 `#dash-role` 设为本次新建的 `role.id` 再断言 7 条；`limit=5` 分页改为 5+2；role/status/date 过滤与切到另一新岗位的 1 条均在本轮新岗位范围内；刷新后重新选择 `role.id` 再计数。UI-04 同样改为先按本次新建 good/bad 岗位过滤后再取卡，不再依赖未筛选的浏览列表条数。复查其余 UI 用例：UI-01/02 不依赖列表计数；UI-03/05/07 均使用本次新建的 swapId/appId/auditId 或新成员过滤；UI-04 的 `#my-applications` 计数属于本轮新申请人，均无全局列表假设。
9. **筛选交互按补充验收约定 B 验证**：协调员 `#dash-role/#dash-date/#dash-status/#dash-limit` 与志愿者 `#browse-role` 的测试都只通过 `selectOption`/`fill` 触发 change 事件后等待列表自动回读，不点击“筛选”提交按钮；页面保留提交按钮不冲突。UI-06 仍保留键盘翻页（`#dash-next/#dash-prev` + Enter）与键盘审批/拒绝的真实键盘路径。
10. **API-23 profiler 计数比较缺陷（外部全套回归发现，已修订）**：`measure()` 返回 `{ res, reads }`，其中 `reads` 是 profile 条目数组；原先四处断言写成 `dashboard.reads <= 10`、`audit.reads <= 8` 等，用数组与数字比较恒为 false，导致计数合格的实现也会失败。已改为 `dashboard.reads.length <= 10`、`audit.reads.length <= 8`、`browse.reads.length <= 10`、`apps.reads.length <= 10`，并把失败信息中的计数改为 `reads.length`；阈值 10/8/10/10 保持不变。`t.diagnostic` 继续输出真实计数；据外部反馈，参考实现 dashboard 实测为 8 次。已 `node --check`。
11. **状态筛选 value 核对（外部提示，已复查）**：实现方确认看板“全部状态”选项 value 为 `all`，API 接受 `status=all`。UI 用例中 `#dash-status` 只使用 `open`/`all`；`#dash-role` 一律使用本轮新建的 `role.id` 或 `otherRole.id`；`#browse-role` 同样只用新建岗位 id；`#dash-limit` 使用 `5/10/20`。已全局搜索确认测试中不存在 `selectOption(..., "")`，不再依赖空字符串表示“全部”。
12. **公开仓库表述整理（交付要求）**：已把本文件中的内部工单号、账号/角色称呼与宿主机绝对路径改为相对路径和中性表述（“复核方 / 实现方 / 补充验收约定”）；输入范围、用例矩阵、阈值、发现与修订的技术事实未变。

## 10. 实测记录

（本节由实际运行结果填写；命令在仓库根目录执行。）

### 10.1 本地依赖与语法

- 在 `verifier/` 目录运行 `npm install --no-audit --no-fund`：成功，生成 `package-lock.json`（lockfileVersion 3）；安装 `playwright@1.65.1`、`mongodb@7.5.0`，共 14 个包。
- `node --check` 检查 `scripts/run-tests.mjs`、`tests/helpers.mjs`、`tests/ui-helpers.mjs`、`tests/regression.test.mjs`、`tests/api.test.mjs`、`tests/ui.test.mjs`：全部通过。

### 10.2 starter 回归（实际执行）

- 命令（在仓库根目录）：`node scripts/verify.mjs --variant starter --scope regression --out docs\evidence\runs\verifier-dev-starter-regression`。
- **首次执行**：在构建 verifier 镜像、首次拉取 `mcr.microsoft.com/playwright:v1.65.1-noble`（最终镜像 3.67GB）过程中被 Docker 以 `failed to receive status: rpc error: code = Unavailable desc = error reading from server: EOF` 中断；`tests.log` 只有拉取日志，没有执行任何用例。当时 `summary.txt` 为 `variant=starter`、`scope=regression`、`test_exit_code=1`、`verify_seconds=829.88`、`total_seconds=899.55`、`expected=success`。这是基础设施中断，不是测试失败，也不是 verifier 断言失败。
- **重跑**（基础镜像已缓存，命令相同）：真实结果如下（`summary.txt`）：

  ```text
  variant=starter
  scope=regression
  test_exit_code=0
  verify_seconds=59.80
  total_seconds=96.60
  expected=success
  ```

  `tests.log` 显示 `tests 7`、`pass 7`、`fail 0`、`duration_ms 4926.58`，7 个回归用例全部通过。
- 证据目录：`docs/evidence/runs/verifier-dev-starter-regression/`（`summary.txt`、`tests.log`、`web.log`）。
- starter 的 `api`/`ui` scope 未在本机另行执行：首次构建中断后只重跑了回归。按契约，新 API 用例会因 `501 NOT_IMPLEMENTED` 失败，新 UI 用例会因缺少 `#publish-form`、`#dashboard-list` 等元素在默认 6 秒超时后失败。

### 10.3 外部全套回归反馈（整合复核执行，非本机读取参考实现）

- 复核方在宿主机用真实 Playwright 与 MongoDB profiler 对参考实现跑全套 39 用例，修复前结果为 35 过、4 挂，并确认其中 API-23 的 `reads` 数组与数字比较是 verifier 自身缺陷（已按 §9-10 修订，阈值未改）。
- 本设计者未读取参考实现、其补丁或任何失败日志；上述仅为复核方反馈的汇总。修订后的全矩阵结果（参考解/替代解/反例）以复核方重跑为准。

### 10.4 独立设计者交回时点的未验证项

- 本机未运行 `SCOPE=api`、`SCOPE=ui`、`SCOPE=all` 的 starter/参考解全量；未运行替代解与反例。
- API-23 的 profiler 阈值仅由外部反馈提供了 dashboard=8 的参考值，audit/browse/applications 的实测值需复核方查看 `t.diagnostic`。
- UI 双视口与键盘用例在 starter 上的真实失败信息（缺元素）未在本机采集；仅完成了静态检查。


### 10.5 交付前最终 Docker 实测（整合复核补充）

以下均由根 `scripts/verify.mjs` 在独立空数据卷的 Docker Compose 项目中运行，原始日志在 `docs/evidence/runs/`：

- 参考解 `--scope all`：测试退出码 0，39/39 通过（API-23 读数 8/4/7/7）。
- 替代解 `--scope all`：测试退出码 0，39/39 通过（同一份黑盒 verifier；API-23 读数 4/4/4/4）。
- starter `--scope regression`：测试退出码 0，7/7 通过；starter `--scope all`：测试退出码 1，9 过 30 挂（旧功能 7 项 + 既有登录页 UI-01/02 过，新 API 25 项与 UI-03..07 失败）。
- 六个 mutant 的 `--scope all` 测试退出码均为 1：m1 挂 API-24/25，m2 挂 API-08/09，m3 挂 API-11/25，m4 挂 API-07，m5 挂 API-12/16/17/18/UI-07，m6 挂 API-22；捕获断言见各 `tests.log`。
- 独立设计者交付后的集成修订：API-23 断言 `reads.length`、UI-04 先等目标卡片再断言唯一卡片、看板全部状态选项 value=`all`、页面筛选自动回读、列表过期响应序号守卫；这些修订均已记录在 §9 并保留在公开测试中。
## 11. 已知未覆盖边界与风险

1. **错误码优先级假设**：严格重叠的班次必然同时违反休息，用例要求返回 `SHIFT_OVERLAP`。若实现选择先判休息而返回 `REST_INSUFFICIENT`（行为上仍拒绝），API-09 会失败；这是按 TASK 明确错误码做出的有意约束，但需与实现方确认顺序。
2. **未规定的 409 码**：通过已拒绝申请要求 `APPLICATION_NOT_PENDING`；无幂等键二次取消/撤回要求 409。TASK 只显式给出“重复通过”为 `APPLICATION_NOT_PENDING`，以上扩展是自然推论，若正确实现用别的 409 码可能误杀。
3. **profiler 阈值**：设计阶段本地只验证 starter（API-23 在 starter 上因 501 失败，无法校准计数），阈值依据是批量读操作数量估算。交付前整合复核实测：参考解 dashboard 8 / audit 4 / browse 7 / applications 7，替代解 4 / 4 / 4 / 4，均低于阈值 10 / 8 / 10 / 10；逐行查询会远高于阈值。
4. **并发窗口**：`Promise.all` 只保证请求同时发出，不保证服务端临界区重叠；三轮重复降低漏检概率。若实现完全串行化同样通过（契约只要求“只成功一个”，不要求真正并行度）。
5. **API-02 的时间夹具**：用 1.2 秒后开始/2.4 秒后结束的班次等待 3.2 秒来测“已开始/已结束”，避免依赖 starter 允许创建过去班次。若某个正确实现额外要求班次创建必须距离开始至少 N 秒（TASK 未要求），fixture 创建会被拒，导致用例失败。
6. **UI 选项 value 约定**：`#dash-limit` 以 `5/10/20` 作为 option value、`#dash-role` 以岗位 id 作为 option value 进行选择；TASK 未明文规定 option value，只规定可选值和筛选维度。这是对页面契约的合理推断，若实现用别的 value 映射需改为按 label 选择。
7. **UI 文案与提示生命周期**：未断言成功提示的具体文案/是否自动消失；申请冲突断言 alert 文案相对之前成功文案变化，若成功与失败共用完全相同的通用文案会误失败。
8. **审计列表条数/分页**：UI 只要求本次审计 id 可见（假设最新审计位于第一页，通常 limit≥10）；不验证审计列表的分页参数、排序 UI 表现与超过一页的翻页。API 层仅用 `limit` 抽样校验排序不变量，无法人为制造同毫秒 `at` 的 tie。
9. **输入校验边界未系统覆盖**：note/decisionNote 200 字符上限、超长/类型错误、缺失 body、非法 JSON、非法 status/date 值、密码/账号边界等；仅校验了分页非法值与未登录/无权限。
10. **其他未覆盖**：跨浏览器（仅 Chromium）、真实读屏软件、系统高对比/缩放、`prefers-reduced-motion`、网络慢/重试、会话过期、CSRF、并发撤回与审批的交叉竞态、同成员对同一 swap 的重复申请语义、跨角色多岗位并发等。
11. **数据累积**：测试数据不清库（验收编排每次从空卷启动，但同一 scope 内累积）；所有 total 断言均以新岗位/新成员/独立 swapId 过滤；全局审计 delta 仅用于 API-14 且该用例内无其他审批请求。若未来 `--test-concurrency` 不再为 1 或 scope 拆分方式变化，API-14 的全局 delta 与 profiler 时间窗需重新评估。
12. **UI 会话植入**：除 UI-01/UI-02 外，UI 用例通过 `context.addCookies` 注入 API 登录获得的 `tt_session`，跳过 UI 登录步骤以聚焦被测页面；登录 UI 本身只在 UI-01/UI-02 覆盖。cookie 是 HttpOnly 会话票据，不涉及真实凭据。

## 12. 后续复核建议（给复核方）

- 在参考解/替代解上运行 `--scope all` 时，先看 API-23 的 `t.diagnostic` 四个计数与阈值余量；如仅因阈值偏紧导致误杀，按“仍能抓住逐行查询”的原则微调并记入本文件。
- 若参考解对重叠返回 `REST_INSUFFICIENT`、对无幂等二次取消/撤回返回 200 等，请对照 TASK 条款决定是改实现还是放宽 verifier，并在“发现与修订”追加记录，保持独立可追溯。
- 变异体运行后，建议在复核记录中标注每个 mutant 被哪些用例 ID 捕获，避免仅以“all fail”概括。
- 本设计者未读取 reference/alternative/mutants，后续复核时仍应以 TASK 契约与真实测试日志为准，不以参考实现反推预期。