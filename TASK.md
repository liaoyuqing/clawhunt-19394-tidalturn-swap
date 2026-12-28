# TideTurn 换班集市 · 任务说明

TideTurn 海岸艺术节是一个完全虚构的社区文化节。主办方已有一套 Express + MongoDB 志愿者排班工程，现要新增「换班集市」：志愿者可以把自己名下的未来班次交给合资格的同伴，由协调员审批；所有时间、资质、工时与并发约束在审批时仍然准确。本项目不是真实主办方的排班系统，不包含真实个人资料或生产数据。

## 1. 初始 workspace 已有功能

starter/ 是保留既有功能的工程，技术栈为 Node.js 22、Express 5、官方 mongodb 7.x 驱动和原生 ES 模块，数据存在 MongoDB 7.0 单节点副本集（多文档事务需要副本集）。

已实现并需要保持不回归的能力：

- 会员用户名/密码登录、会话查询、退出；成员角色为 volunteer 或 coordinator。
- 协调员维护岗位（含要求资质代码列表）、班次与排班归属；每次修改班次后 scheduleVersion 加 1。
- 志愿者个人日程 `GET /api/shifts/mine` 只返回分配给自己的班次。
- 协调员入场核验：被排到该班次且 general 资质在核验时仍有效的成员通过，否则拒绝并记录。
- 合成种子数据：2 位协调员、6 位志愿者、5 个岗位、5 张班次、若干资质。所有姓名、岗位、班次、资质编号均为固定种子生成的虚构内容。
- 前端已有登录页、个人日程与基础布局；换班集市页面和接口尚未实现。

starter 中换班相关接口目前返回 501 NOT_IMPLEMENTED，相关页面提示尚未实现。请在此基础上增量开发，不要推翻既有功能。

## 2. 三轮原始反馈（需求来源）

### 第一轮：把换班流程做通

- 志愿者只能替自己名下、尚未开始的班次发布换班；发布时保存当时的班次排班版本（scheduleVersion）。同一班次同时最多一条 status=open 的换班发布。发布者取消自己的发布不会改变原排班。
- 已登录成员可以浏览开放换班，并对非自己的开放换班提交申请（可带申请说明 note）。申请人可以撤回自己的待处理申请。不能申请自己的班，不能操作别人的发布或申请。
- 协调员可以选择一条待处理申请通过或拒绝。通过后：班次归属改为申请人；换班变为 filled；同一换班的其余 pending 申请变为 closed；写入一条只追加审计记录，包含操作者、时间、前后归属成员、申请、班次与换班编号。
- 只有协调员可以调用审批/拒绝接口；普通志愿者调用返回 403。
- 拒绝只把该申请变为 rejected，换班继续开放，不改变班次归属，不写审计记录。

### 第二轮：资格、公平和并发不能只在申请时算一次

- 申请人必须具备岗位要求的全部资质代码，且每条资质在班次结束时刻仍然有效。定义：validUntil >= shift.endAt 为有效，validUntil < shift.endAt 为失效（差 1 分钟也失效）。
- 与申请人其他已排班次按半开区间 `[start, end)` 判重叠：只有 `existing.start < target.end && target.start < existing.end` 才算重叠。紧邻（前班 end == 后班 start）不算重叠，但会因休息不足被拒绝。
- 新班次前后都必须有至少连续 10 小时空档：对每一张其他已排班次，若它在目标班次之前，则 target.start - existing.end >= 10 小时；若在之后，则 existing.start - target.end >= 10 小时。恰好 10 小时通过，少 1 分钟拒绝。
- 把该班加入后，申请人全节累计已排班时长不超过 20 小时。恰好 20 小时通过，多 1 分钟拒绝。计算时排除目标班次本身并只计入其一次时长。
- 申请时不占用名额或工时。批准瞬间必须重新检查上述全部资格与公平条件；此前另一次批准可能已让申请人不再合资格。
- 幂等：发布、申请、撤回、取消、通过、拒绝接口支持请求头 `Idempotency-Key`。同一主体、同一操作、同一键、同一请求内容（含路径资源与 body）重试时返回先前成功结果，不重复插入申请、不重复改归属、不重复写审计；同键不同内容返回 409 IDEMPOTENCY_CONFLICT；跨不同操作复用同一键互不冲突。
- 并发：两位协调员同时批准同一换班的两个申请时只能成功一个；同一申请人的两个不同换班各自看起来都合规，但合并后超过 20 小时（或其他限制）时同时批准只能成功一个，另一个返回 409 且完全不修改班次、申请、换班或审计。失败请求不能留下半更新；无幂等的重复通过请求返回 409 且不重复写审计。

### 第三轮：页面联动、筛选、分页与可访问性

- 志愿者页 `/volunteer`：展示我的日程、发布换班、我的换班发布（含申请状态）、我的申请（含撤回）、浏览开放换班（含申请说明输入与筛选）。发布后、申请后、撤回后、取消后页面回读状态与接口一致。
- 协调员页 `/coordinator`：展示全部换班与申请，可按岗位、日期（班次开始日的 UTC 日期）、状态筛选；支持通过、拒绝（可填审核备注）；展示最近审计记录。看板列表按每页条数分页。
- 筛选与分页由接口按查询参数返回正确结果，不得每行再查一次数据库；列表与审计查询在固定数据下有稳定的查询次数上界（一次批量查询后在内存连接，或数据库侧批量过滤均可）。
- 桌面 1280×800 与窄屏 390×844 下均无横向溢出；只用键盘（Tab/Shift+Tab、Enter/Space、原生表单控件）能完成登录、发布、申请、通过、拒绝。可交互控件有可见焦点与可读标签。
- 申请或审批冲突（例如 409）时，页面不清空已输入的申请说明或审核备注，并在 `role="alert"` 区域给出可被读屏感知的原因；刷新或回读后显示实际状态。
- 既有登录、个人日程、岗位/班次维护、入场核验行为不回归。

## 3. 业务状态与边界表

换班状态：open（可申请/审批/取消）→ filled（已通过）或 cancelled（发布者取消）。filled/cancelled 不能再申请或取消。取消时把该发布下的 pending 申请变为 closed，班次归属与 scheduleVersion 不变。

申请状态：pending → approved（通过）或 rejected（拒绝）或 withdrawn（申请人撤回）或 closed（同换班其他申请因另一个申请通过或发布取消而关闭）。

| 条件 | 定义 | 边界结果 |
| --- | --- | --- |
| 未来班次 | shift.startAt > 当前服务器时间 | 已开始或已结束的班次不能发布 |
| 一条开放换班 | 同一 shiftId 同时最多一条 status=open | 第二条发布返回 409 SWAP_ALREADY_OPEN |
| 排班版本 | 发布时记录 shift.scheduleVersion | 之后班次被协调员修改，apply/approve 返回 409 STALE_SCHEDULE，原状态不变 |
| 资质存在 | 每条 requiredQualifications 都有对应资质 | 缺少资质返回 409 QUALIFICATIONS_MISSING |
| 资质有效 | 每条的 validUntil >= shift.endAt | 差 1 分钟也返回 409 QUALIFICATIONS_EXPIRED；恰好等于结束时刻通过 |
| 时间重叠 | existing.start < target.end 且 target.start < existing.end | 返回 409 SHIFT_OVERLAP；半开区间紧邻不算重叠 |
| 班次前后休息 | 前班 target.start - existing.end >= 10 小时；后班 existing.start - target.end >= 10 小时 | 恰好 10 小时通过；9 小时 59 分或更少返回 409 REST_INSUFFICIENT |
| 累计时长 | 目标班次时长 + 其他已排班次时长 <= 20 小时 | 恰好 20 小时通过；超出 1 分钟返回 409 HOURS_EXCEEDED |
| 审批重查 | 批准事务内重新计算上述全部条件与版本 | 不合格或版本变化返回 409，班次/申请/换班/审计均不变 |
| 版本递增范围 | 仅协调员 PATCH 班次使 scheduleVersion 加 1；审批通过只改班次归属与 updatedAt，不递增 scheduleVersion | 发布记录的原排班版本在审批通过后仍对应排班版本；新归属人重新发布时记录当前版本 |
| 本人与角色 | 不能申请自己的班；只有发布者能取消；只有申请人能撤回；审批/拒绝仅协调员 | 违反时分别为 409 OWN_SHIFT、403 NOT_POSTING_OWNER、403 NOT_APPLICATION_OWNER、403 FORBIDDEN |
| 幂等 | 同主体+同操作+同键+同资源与 body | 重放 (actor, operation, key, resourceKey, body)；不同则 409 IDEMPOTENCY_CONFLICT |

## 4. API 契约

所有请求/响应为 JSON。成功响应含 `ok: true`；错误响应为 `{ "ok": false, "error": "<CODE>", "message": "<中文说明>", "details": ...可选 }`。会话使用 HttpOnly Cookie `tt_session`。未登录返回 401 UNAUTHENTICATED。错误码至少包括：VALIDATION_ERROR(400)、UNAUTHENTICATED(401)、FORBIDDEN(403)、NOT_FOUND(404)、上述 409 业务错误码、INTERNAL_ERROR(500)。所有列表接口支持 page（默认 1）与 limit（默认 10，范围 1-50），并按 createdAt 降序、id 升序（审计为 at 降序、id 升序）稳定排序；响应含 `items, page, limit, total, hasMore`。

既有接口（starter 已实现，参考解保持）：`GET /api/health`；`POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me`；`GET /api/roles`；`POST /api/curator/roles`、`PATCH /api/curator/roles/:id`；`GET /api/curator/members`、`POST /api/curator/members`；`POST /api/curator/accreditations`；`GET /api/shifts/mine`；`GET /api/curator/shifts`、`POST /api/curator/shifts`、`PATCH /api/curator/shifts/:id`；`POST /api/curator/checkins`。

新增接口：

- `GET /api/swaps`（登录成员）：浏览换班发布。查询参数 role（岗位 id）、date（YYYY-MM-DD，匹配班次 startAt 的 UTC 日期）、status（open|filled|cancelled|all，默认 open）、page、limit。items 每项：`{id, shiftId, ownerId, ownerDisplayName, scheduleVersion, status, createdAt, updatedAt, shift:{id,title,roleId,roleName,startAt,endAt,assignedMemberId,scheduleVersion}}`。
- `POST /api/swaps`（登录成员）：body `{shiftId}`；201 返回 `{ok:true, swap:{...同项, applications:[]}}`。支持 Idempotency-Key。
- `GET /api/swaps/mine`（登录成员）：自己发布的换班。筛选同 `GET /api/swaps`，status 默认 all。items 同 GET /api/swaps 并带 `applications: [{id,swapId,shiftId,applicantId,applicantDisplayName,note,status,createdAt,updatedAt,decisionNote,decidedAt,decidedBy,decidedByDisplayName}]`。
- `GET /api/swaps/:swapId`（登录成员）：返回 `{ok:true, swap:{... , shift, applications}}`。发布者与协调员可见全部申请；其他成员只可见自己的申请。
- `POST /api/swaps/:swapId/cancel`（发布者）：成功 200 `{ok:true, swap:{id,shiftId,ownerId,scheduleVersion,status,createdAt,updatedAt}}`；取消同时把 pending 申请置为 closed。支持 Idempotency-Key。
- `POST /api/swaps/:swapId/applications`（登录成员）：body `{note?}`（最多 200 字符）；201 返回 `{ok:true, application:{id,swapId,shiftId,applicantId,note,status:"pending",createdAt,updatedAt,...}}`。支持 Idempotency-Key。
- `POST /api/swaps/:swapId/applications/:appId/withdraw`（申请人）：200 `{ok:true, application:{...status:"withdrawn"}}`。支持 Idempotency-Key。
- `POST /api/swaps/:swapId/applications/:appId/approve`（协调员）：body `{decisionNote?}`（最多 200 字符）；200 `{ok:true, swap:{...status:"filled"}, application:{...status:"approved"}, audit:{id,action:"approved",swapId,shiftId,applicationId,actorId,at,fromMemberId,toMemberId}, closedApplicationIds:[...]}`。支持 Idempotency-Key。
- `POST /api/swaps/:swapId/applications/:appId/reject`（协调员）：body `{decisionNote?}`；200 `{ok:true, swap:{...仍为 open}, application:{...status:"rejected"}}`；不写审计。支持 Idempotency-Key。
- `GET /api/applications/mine`（登录成员）：自己提交的申请。查询 role/date/status（pending|approved|rejected|withdrawn|closed|all，默认 all）、page、limit。items 为申请字段加 `applicantDisplayName, swap:{id,shiftId,ownerId,ownerDisplayName,scheduleVersion,status,createdAt,updatedAt}, shift:{id,title,roleId,roleName,startAt,endAt,assignedMemberId,scheduleVersion}`。
- `GET /api/curator/dashboard`（协调员）：全部换班与申请。查询 role/date/status（open|filled|cancelled|all，默认 all）、page、limit。items 同 `GET /api/swaps/mine` 的丰富项（含 applications）。志愿者调用返回 403。
- `GET /api/curator/audit`（协调员）：审计记录。查询 swapId、page、limit；items：`{id,action,swapId,shiftId,applicationId,actorId,actorDisplayName,at,fromMemberId,fromDisplayName,toMemberId,toDisplayName}`，按 at 降序、id 升序。没有新增/删除审计的写接口。
- 审计只追加：通过成功时恰好新增一条；失败、重放、拒绝、撤回、取消都不新增；同一申请再次通过（无幂等）返回 409 APPLICATION_NOT_PENDING 且不新增。

## 5. 页面契约

页面使用原生 HTML/CSS/JS 或等价实现，不需要前端构建步骤。必须保留以下路由、可读文本与元素 id/属性，供键盘与可访问性验收选择：

- `/login`：h1 含 "TideTurn"；表单 `#login-form`；输入 `#username`、`#password`（labels 用户名/密码）；错误区域 `#login-alert` 且 `role="alert"`。错误密码显示 alert；登录成功按角色跳转。
- `/volunteer`：h1 含 "我的日程"；主导航含 `#logout-btn`；`#schedule-list` 显示本人班次；发布表单 `#publish-form`、select `#publish-shift`、提交按钮文本含 "发布换班"、`#publish-alert`（role=alert）。`#my-filter-form` 含 `#my-role/#my-date/#my-status`，`#my-postings` 中每个发布带 `data-swap-id`、`data-status`，开放发布的按钮 `data-cancel-swap="<swapId>"`。`#app-filter-form` 含 `#app-role/#app-date/#app-status`，`#my-applications` 中每项带 `data-application-id`、`data-swap-id`、`data-status`，待处理申请按钮 `data-withdraw-application="<appId>"` 与 `data-swap-id`。`#browse-filter-form` 含 `#browse-role/#browse-date/#browse-status`，`#browse-list` 每个开放换班带 `data-swap-id`、`data-status`，非本人的卡片有申请说明输入 `#apply-note-<swapId>`（label 含 "申请说明"）与按钮 `data-apply-swap="<swapId>"`；错误/成功提示 `#browse-alert`（role=alert）。三个列表均有上一页/下一页按钮 `#my-prev/#my-next/#app-prev/#app-next/#browse-prev/#browse-next` 与页码信息 `#my-page-info/#app-page-info/#browse-page-info`。
- `/coordinator`：h1 含 "协调员"；`#dash-filter-form` 含 `#dash-role/#dash-date/#dash-status/#dash-limit`，`#dash-limit` 可选 5/10/20 并触发分页；`#dashboard-list` 每个换班带 `data-swap-id`、`data-status`，每个申请带 `data-application-id`、`data-status`；待处理申请的审核备注输入 `#decision-note-<appId>`（label 含 "审核备注"），通过按钮 `data-decide="approve"` 与拒绝按钮 `data-decide="reject"`，均带 `data-swap-id`、`data-app-id`；提示区域 `#dashboard-alert`（role=alert），冲突时保留输入并显示 409 原因；分页 `#dash-prev/#dash-next/#dash-page-info`；审计列表 `#audit-list`，每项带 `data-audit-id`。
- 筛选控件（岗位/日期/状态/每页条数）变化时自动回读第 1 页，同时保留“筛选”表单提交按钮；分页按钮回读对应页。
- 选项取值约定：`#dash-status` 的“全部状态”选项 value 为 `all`，其余为 open/filled/cancelled；`#dash-limit` 选项 value 为 5/10/20；`#dash-role`、`#browse-role` 选项 value 为岗位 id；`#browse-status` 选项 value 为 open/filled/cancelled/all。
- 布局在 1280×800 与 390×844 视口无横向滚动；Tab 顺序可到达所有控件；焦点样式可见；按钮可用 Enter/Space 激活；输入框有 label；提示区域使用 `role="alert"` 与 `aria-live`。

## 6. 本地启动与验证

仅需 Docker Engine/Compose（含镜像与 npm 访问）。在仓库根目录：

```sh
docker compose down -v
docker compose up -d --build
```

Compose 启动 MongoDB 7.0 单节点副本集（服务名 mongo）、副本集初始化任务（mongo-init）和 web（Node 22，内部服务端口 3000）。web 在主机上的映射端口由 `TT_WEB_PORT` 控制，未设置时自动选择可用端口。首次空库会运行固定种子；清空重跑：`docker compose down -v`。查看启动日志：`docker compose logs web`。种子账号：协调员 rowan、sasha；志愿者 mira、jonas、talia、owen、priya、dante；合成密码 TideTurn!2026。

应用参考解（在仓库根目录执行；补丁路径相对 starter 根，用 --directory=starter 指定）：

```sh
git apply --directory=starter reference/solution.patch
# 替代解同理：git apply --directory=starter alternative/solution.patch
```

验证入口（仓库根目录，自动用干净临时副本、干净数据卷、构建并运行 verifier）：

```sh
node scripts/verify.mjs --variant reference --scope all
node scripts/verify.mjs --variant alternative --scope all
node scripts/verify.mjs --variant starter --scope regression
node scripts/verify.mjs --variant starter --scope all --expect-fail
node scripts/verify.mjs --variant mutant:<id> --scope all --expect-fail
```

每类运行在独立 Compose 项目与空数据卷上进行，结果写入指定输出目录（默认 verification-output/<variant>/）的 tests.log 与 summary.txt。verifier 是黑盒的：只通过公开 HTTP、浏览器页面与可观察的持久化状态验证，不读取参考解私有函数，也不依赖数据库内部集合形状。换班功能的参考实现与替代实现均须在应用各自补丁后通过同一套测试；starter 必须旧功能回归通过而新契约测试失败；mutants/manifest.json 列出的每个缺陷变体必须在 verifier 中失败。

## 7. 验收标准（与原始订单 AC 对应）

1. 完整题包：本说明、starter 初始工程、reference/solution.patch 参考解、verifier 自动测试、来源与授权文件齐全。
2. 环境独立启动且稳定复现：Docker Compose 从空数据卷启动真实 MongoDB 7 副本集与 Node 22/Express 5 web；清空重跑得到相同种子摘要、回归通过；starter 新功能按契约失败，参考解与替代解通过。
3. verifier 由独立工程师先只读本说明与 starter 设计用例和预期，再复核实现与结果；覆盖功能、回归、并发、幂等、边界、查询次数上界、双视口键盘与冲突可访问提示；记录输入范围、用例矩阵、发现与修订。
4. 缺陷/规避实现失败：mutants 中至少六类缺陷逐个被 verifier 拒绝并给出捕获断言；独立架构的替代正确实现通过同一 verifier。
5. 来源与授权：全部名称、人员、岗位、班次、资质编号、种子与说明为原创虚构；第三方依赖与镜像在 PROVENANCE.md 和 THIRD_PARTY_NOTICES.md 列出来源与许可证；原创代码 MIT，题面与合成数据 CC BY 4.0，覆盖 AI 训练、评测、修改与再分发。