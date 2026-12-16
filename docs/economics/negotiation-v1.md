# 05 · 本机回程协商

基于 04B 提交 `b966c2f9a36ad3198fe4aa7a6843958889f04d06`。双方分别决定下一步。货主端只读本方材料和公开任务，车队端只读本方经营数据和允许的公开消息。跨端沿用原 A2A 询价、改约、取消及受信确认。两个进程都要显式选择 `--negotiation-v1`。省略该开关保留 [04B 人工操作](authorization-v1.md) 和旧演示。

## 原始两单的本机 HTTP 结果

以下均为模拟订单。金额是美元/车。运行时独立生成凭证，未对原始订单代批，关闭内存实例后不保留任务。

### 公开时间线

| 订单 | 货主询价 | 车队正式报价 | 后续公开状态 |
| --- | --- | --- | --- |
| gala-jan | 预约、无协助、未出价 | V1，基础费 3350，协助 0，等候封顶 100，最高 3450，counter_offer | planning → awaiting_approval，未预订 |
| gala-feb | 预约、无协助、未出价 | V1，基础费 3350，协助 0，等候封顶 100，最高 3450，counter_offer | planning → awaiting_approval → cancelled，未预订 |

05 两单首询均省略 `bidCents`，收到的 `counter_offer` 没有附带可改约的 `suggestion`。表中最高支出包含合同等候封顶，实际结算金额尚未产生。

对照 [04B 人工路径](authorization-v1.md)，1 月的 `requestQuote` 默认先询 `flexible`、无协助，同样省略出价。首版最高 3600（3350 + 0 + 250）。公开 `alternative` 建议改为 `reserved`、无协助、`bidCents=310000`（基础费 3100），标有 `requiresRevision`。人工执行 `/reserve` 时必须仍允许 `revise`，且建议为预约、协助条件一致。提交完整建议条款后，车队在同一任务重新核价，第二版最高 3200（3100 + 0 + 100）。`accept` 不授权预订，仍须本版双方人审、在有效期内恢复确认并通过事务复核。

### 货主本方判断

- 询价前，`inquiry` 调用 `evaluateShipment`。两单的灵活档都缺 `dock.ready` 和 `dockCostUsd`，预约档有证据且履约成本为 0。05 通过 `/step` 判断能否改约，禁用人工捷径 `/reserve`。不能为了重现 3200 先承诺灵活档。
- 1 月企业预算 4000，利润约束将最高支出限制为 3825，3450 在范围内。`rankQuotes` 保留当前方案，没有负担更低的可采纳建议。`decide` 此时停止议价，只有当前报价超限时才尝试同服务还价。这个选择以找到可接受方案为目标，未验证继续谈能否节省 250。
- 1 月 `assessConfirmation` 另核自主确认上限 3100。3450 和 3200 均超过该额度，因此需货主有权人审核（`awaiting_shipper`）。若仅货主已批准，仍等车队逐版人审（`awaiting_fleet`）。
- 2 月预算与备选收益共同限制最高支出为 2900。扣除协助 0 和等候封顶 100 得到基础费上限 2800。这个计算不授予出价权或确认权，且 `mayConfirm=false`。
- 2 月 1 日可见的 1 月 30 日返程行情低端为 3000 美元/车，来自 `marketSnapshot` 的 `freight.lowUsd`。只试这个参考值是 [05 的 decide 函数](../../clients/shipper/negotiation.ts)采用的模拟规则。原档案没有指定 3000 为企业最低出价。当前超限且无可采纳建议，同服务试算 3000 + 0 + 100 仍超限，故 `no_supported_bid`，取消且未发送还价。不能据此推断车队硬底价或排除其他可行价。

### 车队本方判断

两单都能提供预约，均无法提供保证月台，未承诺司机协助。`priceCarrierRun` 对未出价的正式请求按行情参考值与本方核准下限取高，对改约候选则按本方核准下限计算，收到出价后重新核价。行情低端只有在 `marketLowEnabled` 开启时才参与硬限制。05 的 `fleetStep` 在这两次首询均保留当前报价，内部原因为 `keep_authorized_quote`。有报价不占用车辆。只有本版车队人审和货主确认都通过，且事务复核成功，才会生成模拟预订。

## 复现

从仓库根目录在 PowerShell 7.4+ 和 Node 24.x（至少 24.12）下运行。使用空闲回环端口。以下受信操作员命令为不同身份生成临时凭证。仅将普通买方头交给代理。车队负责人、本方人审与受信确认凭证分开保管。不要把整个终端环境交给代理。

### 1. 启动独立进程

```powershell
$id = 'gala-jan'
$buyer = [guid]::NewGuid().ToString()
$confirm = [guid]::NewGuid().ToString()
$fleet = [guid]::NewGuid().ToString()
$review = [guid]::NewGuid().ToString()
$carrier = Start-Process node -PassThru -WindowStyle Hidden -ArgumentList @(
  'src/main.ts','scenario',$id,'--economics-v1','--authorization-v1','--negotiation-v1'
) -Environment @{
  A2A_BUYER_TOKEN=$buyer; A2A_MERCHANT_TOKEN=$fleet; A2A_CONFIRM_TOKEN=$confirm; BACKHAUL_PORT='4312'
}
$shipper = Start-Process node -PassThru -WindowStyle Hidden -ArgumentList @(
  'clients/shipper/authorization.ts',$id,'http://127.0.0.1:4312','--authorization-v1','--negotiation-v1'
) -Environment @{
  A2A_BUYER_TOKEN=$buyer; A2A_SHIPPER_REVIEW_TOKEN=$review; A2A_CONFIRM_TOKEN=$confirm; SHIPPER_PORT='4313'
  NEGOTIATION_MAX_ROUNDS='6'; NEGOTIATION_TIMEOUT_MS='900000'
}
Remove-Variable confirm
$agent = @{Authorization="Bearer $buyer"}
$human = @{Authorization="Bearer $review"}
$merchant = @{Authorization="Bearer $fleet"}
$local = 'http://127.0.0.1:4313'
```

### 2. 推进到等待或停止

等服务监听后执行。每次 `step` 最多提交一个业务动作。轮询只读取任务。下面的第一条 JSON 输出为公开字段，第二条是本地货主判断，只留在受信端。运行程序不读取双方审批凭证或选择价格。

```powershell
$initial = Invoke-RestMethod "$local/start" -Method Post -Headers $agent
if (!$initial.id) { throw $initial.step.reason }
$task = "$local/tasks/$($initial.id)"
$public = @{Authorization="Bearer $buyer"; 'A2A-Version'='1.0'}
$readUrl = "http://127.0.0.1:4312/a2a/tasks/$($initial.id)"
do {
  do {
    Start-Sleep -Milliseconds 100
    $view = (Invoke-RestMethod $readUrl -Headers $public).artifacts[0].parts[0].data
  } while ($view.status -eq 'planning')
  $view | Select-Object version,status,terms,offer,@{n='advice';e={$_.advice.action}} | ConvertTo-Json -Depth 4 -Compress
  $result = Invoke-RestMethod "$task/step" -Method Post -Headers $agent
  $result.step | ConvertTo-Json -Compress
} while ($result.step.action -eq 'revise' -or $result.step.reason -eq 'planning')
$result | Select-Object version,status | ConvertTo-Json -Compress
```

车队负责人可在自己的终端读取当前任务的内部决策。该结果不能转发给货主。

```powershell
(Invoke-RestMethod "http://127.0.0.1:4312/api/tasks" -Headers $merchant |
  Where-Object id -eq $initial.id).internal.decision
```

### 3. 在两个审核入口分别决定

以下命令按实际意愿逐条运行。收到 `awaiting_shipper` 时，由货主人审核对版本、报价和时间，批准或拒绝二选一。只有本人使用独立人审凭证，普通代理不能提交此操作。撤销时重新读取当前的 `reviewKey`。

```powershell
$q = Invoke-RestMethod $task -Headers $human
$q | Select-Object version,status,state,terms,offer,expiresAt
$decision = $human + @{'If-Match'=$q.reviewKey}
# 同意
Invoke-RestMethod "$task/approve" -Method Post -Headers $decision
# 如要拒绝，改用下一行
# Invoke-RestMethod "$task/reject" -Method Post -Headers $decision
# 如要撤销已经批准但未执行的本版，重新读取后撤销
# $q = Invoke-RestMethod $task -Headers $human
# Invoke-RestMethod "$task/revoke" -Method Post -Headers ($human + @{'If-Match'=$q.reviewKey})
```

车队负责人在内部审核入口选择当前版本。可选择 `approve`、`reject` 或 `request-revision`。不把内部决定交给自动调度器。

```powershell
$rows = Invoke-RestMethod "http://127.0.0.1:4312/api/tasks" -Headers $merchant
$current = $rows | Where-Object id -eq $initial.id
$current | Select-Object version,status,terms,offer,availableActions
$body = @{action='approve'; version=$current.version; requestId=[guid]::NewGuid().ToString()} | ConvertTo-Json
Invoke-RestMethod "http://127.0.0.1:4312/api/tasks/$($current.id)/review" -Method Post -Headers $merchant -ContentType 'application/json' -Body $body | Select-Object status
```

审核后普通代理可请求恢复。若此时另有新增司机协助的真实模拟输入，在恢复前显式提交 `assist`。它不依赖轮次，将协助作为后续必要条件，重新询价并要求新审批。原始车队的协助能力缺证，此时停下等待补证。不能靠旧批准继续。

```powershell
# 只在确实新增协助要求时执行
# Invoke-RestMethod "$task/assist" -Method Post -Headers $agent
Invoke-RestMethod "$task/resume" -Method Post -Headers $agent
# 如需退出且当前允许取消
# Invoke-RestMethod "$task/cancel" -Method Post -Headers $agent
```

### 4. 停止本次服务

```powershell
foreach ($process in @($shipper,$carrier)) {
  if ($process -and !$process.HasExited) {
    $process.Kill()
    $process.WaitForExit()
  }
}
```

改用 `$id = 'gala-feb'` 从第一步启动新实例。超限取消后无需审批。

## 单步规则与边界

- [货主](../../clients/shipper/negotiation.ts)调用 [evaluateShipment](shipper-budget.md)。证据不完整的月台不能承诺。询价前只允许暂缺报价才能给出的收费项。先按已有作业成本选询价条件，同成本优先预约。没有完整报价不自行承诺价格。
- 已知报价先检查履约、风险、备选收益和最高合同支出。基础费 F、协助 A、等候封顶 W、月台履约成本 K 都按整数美分处理。企业资格按 F+A+W 判断，比较可行方案才使用 F+A+W+K。风险上界和备选收益已在单侧模型核过，不再添加一笔费用。合规当版无更好建议时停止议价。已有本版人审决定时不为自愿优惠重开协商。
- 唯一自主还价依据为同订单当期有效的返程整车行情低端，使用同条款实际附加费复核后，只有当前超限、该基础费更低且可承担时才提交。它不是对方有效报价。采纳车队建议则提交完整建议条款及对应基础费。绝不发送预算或内部总负担。
- [车队](../../src/execution/merchant-agent/negotiation.ts)只选择核价引擎批准出价的候选。引擎对每档核验履约、增量和整趟成本、机会收益、硬限制、授权折扣与出价许可。未发生的等待补偿不能补收益。能满足当前出价时返回 `accept`，否则选择较低总封顶、尚未建议过的可行条件，同价稳定排序，无改善时维持正式报价。建议必须改约重算。`accept` 没有批准效力。内部理由仅在车队视图显示。
- 去重按月台、协助与基础费出价组合，保留已实际尝试的条件和公开历史。重复候选或反馈不会触发同一出价。轮询、同请求重放、换版本号不增加实质轮数。默认从首询起最多 6 组条款、900000 毫秒。到限只停止自主写入。报价、会话、授权期限另由 04B 核验。
- `planning` 等待规划，`needs_evidence` 等待补证，`needs_authority` 等待重授权，`awaiting_shipper` 或 `awaiting_fleet` 等待审核。拒绝、到期、到限、无改善、取消、完成分别记录在本方单步结果及当前任务状态。恢复前重取任务，只有最后确认使用受信凭证。车队继续在写事务核验版本、候选、履约、授权与班次唯一性。

## 独立合成验证

下表是 **synthetic 受控测试**，用临时副本或内存输入。双方界限只在测试断言中交叉核对。没有改动原始档案。

| 条件 | 轨迹与结果 |
| --- | --- |
| 1 月只改 `maxAllInFreightUsd` 为 3250 | 首报最高 3450 超限 → 试算 3100 可负担，还基础费 3000 → 车队最高 3200 → 等待货主审核 |
| 1 月只改同一预算为 3125 | 同样还基础费 3000 → 车队最高 3200 仍超限 → 不重复出价，按 `no_improvement` 取消 |
| 具备灵活月台证据，改预约需额外 10 | 先询灵活档最高 3600 → 采纳预约建议 → 新版最高 3200 → 车队建议接受，仍待审 |
| 车队可提供协助，批准后新增要求 | 旧批准失效 → 含协助重新核价 → 双方重新批准 → 只预订新版 |
| 货主预算 3250，车队硬基础费下限 3300 | 还价后仍超限 → 无新改善，取消。只有测试侧能确认两条硬限制不相交 |
| 同额改约 | 车队返回 accept，旧批准不能确认。重试已完成的请求仍只有一张预订 |

只测偏好的反事实中，预约最高运费 2625，保证档 2550。保证成本 100 时比较 2625 与 2650，选预约。只将该成本降为 30 后比较 2625 与 2580，选保证。两档风险相同且均可承担。这些试价没有作为合同发出。另在固定时钟下验证，单改货主预算不改车队相同请求首报，单改车队备选净贡献不改货主预算。

```powershell
node --test clients/shipper/negotiation.test.ts src/execution/merchant-agent/negotiation.test.ts
node --test test/backhaul-negotiation-v1.test.ts
node --test test/backhaul-authorization-v1.test.ts
npm run backhaul:test
npm run check
git diff --check
```

当前只验证单进程内存服务间的本机协商，保留逐版车队人审与合成政策。服务重启后协商状态不恢复。断网、延迟、消息乱序、丢失响应后的恢复和跨进程故障演练留给 06。没有付费模型、付款、派车或部署。
