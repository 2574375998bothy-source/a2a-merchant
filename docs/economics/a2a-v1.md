# 06 · 本机双进程回程协商

起点为 05 提交 `c3f23f9bd19612ec284e2ad1803837586405efd7`。仅在本机模拟。沿用 [05 单步策略](negotiation-v1.md)和 [04B 人工权限](authorization-v1.md)。每个示例单独启动，关闭后会丢失内存任务。没有付款、派车、外部模型或对外发送。

## PowerShell 操作

使用 PowerShell 7.4+、Node 24.12+ 的 24.x，在仓库根目录执行。下文用一个受信操作员终端演示不同身份。真实使用时普通代理只能拿到货主普通请求头，不能获得审核人、确认凭据或操作员终端。命令不展示密钥。不要打印 `$keys` 或请求头。

### 1. 配置两端

```powershell
$ErrorActionPreference = 'Stop'
. ./scripts/backhaul-a2a.ps1
$scenario = 'gala-jan'
$keys = @{}
foreach ($role in 'buyer','confirm','fleet','review') { $keys[$role] = [guid]::NewGuid().ToString() }
$agent = @{Authorization = "Bearer $($keys.buyer)"}
$human = @{Authorization = "Bearer $($keys.review)"}
$merchant = @{Authorization = "Bearer $($keys.fleet)"}
```

### 2. 二选一启动

一次启动两端，自动选择空闲回环端口。

```powershell
$pair = Start-BackhaulPair -Scenario $scenario -Keys $keys
$fleet = $pair.Fleet
$shipper = $pair.Shipper
```

也可从第 1 步后分别启动。两个 Node 进程各自监听端口，后者只需要前者的回环地址。可以另传 `-Port` 指定空闲端口。

```powershell
$fleet = Start-BackhaulNode -Role fleet -Scenario $scenario -Keys $keys
$shipper = Start-BackhaulNode -Role shipper -Scenario $scenario -Keys $keys -FleetOrigin $fleet.Origin -MaxRounds 6 -TimeoutMs 900000
```

[启动脚本](../../scripts/backhaul-a2a.ps1)清空继承环境，只保留系统目录、各自端口和必要配置。买家令牌供询价端使用、车队网关核验。确认令牌只由受信货主服务发出、网关核验。车队独有商家审核令牌，货主独有本方人审令牌。启动器不读订单、计算报价、代人审核或推进任务。

### 3. 自主运行至停止点

```powershell
$local = $shipper.Origin
$remote = $fleet.Origin
$session = Invoke-RestMethod "$local/session" -Headers $agent
$begin = $agent + @{'If-Match' = $session.startKey}
$first = Invoke-RestMethod "$local/run" -Method Post -Headers $begin
$first | Select-Object version,status,state,offer,step | ConvertTo-Json -Depth 4
if ($first.id) { $task = "$local/tasks/$($first.id)" }
```

`GET /session` 只提供当前货主服务实例的启动标识。一次演示使用一个标识。用同一 `$begin` 重放 `POST /run` 只读已建立的任务，继续运行请使用第 5 步。连接出错时保留原请求，先核对状态，尤其不要换标识重复下单。2 月将第 1 步的编号换成 `gala-feb`，重新启动一对服务，取消后直接到第 6 步。

### 4. 分开处理人审

1 月停在 `awaiting_shipper`。货主有权人先核对当版公开条款、金额与有效期。

```powershell
$q = Invoke-RestMethod $task -Headers $human
$q | Select-Object version,status,state,terms,offer,expiresAt
$decision = $human + @{'If-Match' = $q.reviewKey}
```

货主决定批准时单独执行以下命令。若拒绝，将 `approve` 改成 `reject`。已批准但尚未确认时可重新读取本版并获取新的 `$decision`，再改成 `revoke`。旧键失效时重新审核。

```powershell
Invoke-RestMethod "$task/approve" -Method Post -Headers $decision | Select-Object version,state,source
```

车队有权人独立读取当前版本。

```powershell
$rows = Invoke-RestMethod "$remote/api/tasks" -Headers $merchant
$row = $rows | Where-Object id -eq $first.id
$row | Select-Object version,status,terms,offer,availableActions
```

若车队决定批准，执行下一段。内部审核不属于双方 A2A 消息。若响应丢失，先查车队任务，确需重试时仅重发同一 `$body`，保留其中的 `requestId`。不得向货主转发内部视图。

```powershell
if ($row.availableActions -notcontains 'approve') { throw '请重新核对车队任务' }
$body = @{action='approve'; version=$row.version; requestId=[guid]::NewGuid().ToString()} | ConvertTo-Json -Compress
$review = "$remote/api/tasks/$($row.id)/review"
Invoke-RestMethod $review -Method Post -Headers $merchant -ContentType 'application/json' -Body $body | Select-Object version,status
```

### 5. 恢复与单步

```powershell
$done = Invoke-RestMethod "$task/run" -Method Post -Headers $agent
$done | Select-Object version,status,state,step,offer | ConvertTo-Json -Depth 4
if ($done.booking) { $done.booking.id.Substring(0,8) + '…' }
```

只恢复指定任务。服务重读最新版本，核对经营证据、审批范围和可用动作。只有受信端在最后确认前使用确认身份。若只想手动推进一次，可改为 `POST $task/step` 或 `POST $task/resume`。手动模式从 `POST $local/start` 建立独立新任务，不能用它重试自动启动。显式新增司机协助用 `POST $task/assist`。改约会使旧审批失效。待审时没有后台循环。

### 6. 关闭本次实例

```powershell
& $shipper.Stop
& $fleet.Stop
```

若只启动了一端，就只运行该端的关闭命令。重新演示应使用新的操作员会话和临时凭据。

## HTTP 与恢复规则

- [货主传输](../../clients/shipper/transport.ts)首先匿名读取 `GET /.well-known/agent-card.json`，核对同一回环地址、HTTP+JSON 1.0、Bearer 和 `apple-backhaul` 技能，记录 `X-Backhaul-Instance`。A2A 请求带该实例标识、本方 Bearer 与 `A2A-Version: 1.0`。实例标识只用于识别服务重启，不能证明身份。
- 新业务动作通过 `POST /a2a/message:send` 发送，使用新 `messageId`。后续动作携带原任务、上下文和当前版本。查询走 `GET /a2a/tasks/{id}`，读取 `artifacts[0].parts[0].data`，检查任务与会话标识、版本和 `availableActions`。规划时可无报价，最多追加 60 次轮询，每次间隔 50 毫秒。晚到的旧版本或已被更新的状态不能覆盖新视图。
- [货主服务](../../clients/shipper/authorization.ts)复用同一份协商会话。默认从首次询价起 15 分钟、最多 6 组实质条款，分别由 `NEGOTIATION_TIMEOUT_MS` 和 `NEGOTIATION_MAX_ROUNDS` 设置。手动和自动共用限制。到限、缺证、拒绝、过期、无改善、待人审或已结束时停止。轮询和重试不计轮数。单次 HTTP 请求默认超时 5000 毫秒，可在货主进程设置 `A2A_REQUEST_TIMEOUT_MS`。
- 写响应丢失且已知任务号时，先查当前任务。已完成就核对预订版本及班次。仍需写入时重新检查当前允许的动作与授权，最多原样重放一次。首次询价还没有任务号时重新核对实例，不能用相似条款猜订单。相同角色、主体、标识若换动作或业务参数，车队拒绝冲突。相同请求重放返回本方当前视图。
- `unreachable` 表示没有连通。出现 `verification_required` 表示待核实，应暂停并人工核对。可用原身份在原车队进程查询 `GET /a2a/tasks` 或已知任务号，核对班次、版本和预订。结果未知时，禁止换标识新建订单。无从核对时保留未知结果。

## 两条脱敏时间线

独立进程测试的一次实测，时间为 2026-12-16 UTC，使用 1 月原始合成档案。两次均在发现卡检查后发送询价。两次正式报价均为 V1，班次 `SEA-YKM-LAX-20240125-gala-jan`，预约、无协助、首询未出价。以美元每车计，基础费 3350、协助 0、等候封顶 100、最高支出 3450。免费等候 120 分钟，之后每 15 分钟 12.50 美元。未发生结算。

表中本地操作和内部审批仅用于本机验收对照。公开消息中没有本方决策理由、审核备注或内部金额。两端的人工动作均为测试身份模拟。

| 正常流程 | 丢失确认响应 | 方向和实际动作 | V1 结果 |
| --- | --- | --- | --- |
| 07:30:42.003 | 07:30:47.616 | 货主 → 车队，A2A `POST /a2a/message:send`，start | planning |
| 07:30:42.031 | 07:30:47.659 | 车队完成规划，货主从 `GET /a2a/tasks/{id}` 读取正式报价 | awaiting_approval |
| 07:30:42.068 | 07:30:47.721 | 货主本地单步决策 | awaiting_shipper，停止写入 |
| 07:30:42.150 | 07:30:47.783 | 货主人审 → 本地 `POST /tasks/{id}/approve` | 只批准本版，仍等车队 |
| 07:30:42.200 | 07:30:47.785 | 车队负责人 → 内部 `POST /api/tasks/{id}/review` | awaiting_confirmation |
| 07:30:42.274 | 07:30:47.863 | 货主明确恢复，重读任务并受信发送 A2A confirm，车队写事务完成 | 两个隔离实例各自仅一笔，正常为 `df30bdce…`，丢响应例为 `e4b25311…` |
| — | 07:30:47.884 | 测试转发器先从车队内部列表核实写入，再丢弃返回包 | 货主尚未收到确认结果 |
| — | 07:30:47.949 | 货主 → 车队，A2A GET 查询原任务，测试再恢复核实 | completed，返回相同 `e4b25311…`。只有一次 confirm 和一笔预订 |

## 验收范围和限制

[进程测试](../../test/backhaul-a2a-v1.test.ts)直接启动两个 Node 入口。每次使用临时端口、短期凭据、独立内存库，临时目录分别只有本方私有档案和相同公开输入。转发器仅供测试，转发实际 HTTP，按用例隐藏、丢弃或延迟消息。时间跳转只在测试子进程中生效。审核均由测试夹具显式模拟两位有权人，记录来源仍为人工。角色、凭据、日志和错误体检查覆盖本次接口和进程输出。相同系统用户仍可能访问对方文件，未实现系统级访问隔离。

| 场景 | 实测结果 |
| --- | --- |
| 1 月、2 月原档案 | 1 月人工处理前未预订，双审后只有一张。2 月 V1 最高 3450 美元，货主本地原因 `no_supported_bid`，车队状态 `cancelled`，零预订 |
| synthetic 同服务还价 | 临时副本仅把 1 月货主预算设为 3250 美元。首询响应丢失，原消息重放一次。首报最高 3450，自动还基础费 3000，改约响应延迟，通过查询读到 V2 最高 3200。停在货主审核。共一个任务、两组条款、一次改约，无人逐轮执行 step |
| 同标识及权限 | 重复改约、重复车队审核均无新增事件。更换动作或参数被拒绝。旧货主审核键失效。普通买方不能审核或直连确认。重放启动请求不会代替明确恢复 |
| 版本与撤销 | 已批准的 V1 同价改约后变为 V2。延迟到达的 V1 查询得到 `stale_response`。旧审核键与旧版车队批准请求均失败。新批准撤销后不发确认 |
| 网络与发现 | 错误卡片、断线时不跨端推进。确认请求未送达时先查询，再原样重试一次。首询两次响应均丢失时进入待核实。首询送达前车队换实例时拒绝旧标识 |
| 等待和过期 | 保持规划中至轮询上限只用一轮。设为两组条款、30 秒时，手动与自动恢复均保留限制。先推进时钟至报价过期，仍可改约。推进到会话过期则无可用动作。均未确认 |
| 争抢同一班次 | 两个任务分别双审且货主状态均为 ready。转发器等两份独立确认请求都到达后同时放行。一个完成，另一个收到 blocked，无预订号。另测了同请求重试 |
| 重启 | 分别在待车队审批和预订写入但结果未知时重启货主、车队，共四种。旧任务恢复和旧启动键均停在待核实。货主重启后原车队仍能显示原记录。车队重启后内存库为空，不可据此判断先前未订 |

车队现有 SQLite 回程库有报价、事件、审批绑定、请求回执以及任务和班次唯一约束。`src/main.ts` 的场景入口显式使用内存库。货主审批、发送历史、协商期限和启动键也只保留在内存，车队模拟授权起止时间按进程创建。仅改用磁盘数据库无法同时恢复这些状态，06 未接入持久库。唯一性和回执保障仅覆盖同一车队实例。未验证进程崩溃后的持久化恢复、多机网络、真实身份、生产密钥管理或任意网络故障组合。

## 回归命令

```powershell
node --test test/backhaul-a2a-v1.test.ts
undefined
npm run backhaul:test
npm run check
git diff --check
git status --short --untracked-files=all
```
