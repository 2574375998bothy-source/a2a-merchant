# 04B · 本机回程确认与预订

整合基线为 `592d12952042b92011510158fda4af0955d6fad1`。仅使用两张合成订单、回环 HTTP 和临时内存库。批准不占车。首次成功确认才写入一张模拟预订。没有支付、派车或外发动作。

## 1. 启动两端

从仓库根目录用 Node 24.12+ 和 PowerShell 7.4+ 运行。以下是受信操作员在同一台机器上模拟不同身份的命令。用新会话和空闲的 4312、4313 端口。随机凭证只留在对应的本机进程中。普通代理只分配 `$agent`，不要把管理员终端、审批头或进程环境交给它。

```powershell
$id = 'gala-jan'
$buyer = [guid]::NewGuid().ToString()
$confirm = [guid]::NewGuid().ToString()
$fleet = [guid]::NewGuid().ToString()
$review = [guid]::NewGuid().ToString()
$carrier = Start-Process node -PassThru -WindowStyle Hidden -ArgumentList @(
  'src/main.ts','scenario',$id,'--economics-v1','--authorization-v1'
) -Environment @{
  A2A_BUYER_TOKEN=$buyer; A2A_MERCHANT_TOKEN=$fleet; A2A_CONFIRM_TOKEN=$confirm; BACKHAUL_PORT='4312'
}
$shipper = Start-Process node -PassThru -WindowStyle Hidden -ArgumentList @(
  'clients/shipper/authorization.ts',$id,'http://127.0.0.1:4312','--authorization-v1'
) -Environment @{
  A2A_BUYER_TOKEN=$buyer; A2A_SHIPPER_REVIEW_TOKEN=$review; A2A_CONFIRM_TOKEN=$confirm; SHIPPER_PORT='4313'
}
Remove-Variable confirm
$agent = @{Authorization="Bearer $buyer"}
$human = @{Authorization="Bearer $review"}
$merchant = @{Authorization="Bearer $fleet"}
$local = 'http://127.0.0.1:4313'
```

两端都加 `--authorization-v1` 才启用独立合成政策。车队的 `--economics-v1` 单独运行时仍可按原规则核价。旧演示和常规场景保留原入口。每次启动的在线政策有效一小时，撤销或过期后不得沿用。原档案的 2024 年有效期只按订单 `decisionAt` 核验。

## 2. 询价并采纳预约建议

先让普通货主询价。下段只采纳车队实际返回的预约建议，按完整建议改为下一版，再等车队重新核价。有人审资格的货主用独立凭证检查这版正式报价及有效期。

```powershell
$first = Invoke-RestMethod "$local/start" -Method Post -Headers $agent
$task = "$local/tasks/$($first.id)"
Invoke-RestMethod "$task/reserve" -Method Post -Headers $agent | Out-Null
do {
  Start-Sleep -Milliseconds 100
  $q = Invoke-RestMethod $task -Headers $human
} while ($q.status -eq 'planning')
$q | Select-Object id,version,status,state,terms,offer,expiresAt
```

两个原样例的预约档均返回基础费 310000、协助费 0、等候封顶 10000 美分。货主按总计 320000 美分核对 `maxCents`。1 月企业上限 382500，自主确认上限 310000，进入 `awaiting_shipper`。2 月企业上限 290000，进入 `blocked`，允许改约或取消。要复现 2 月，先结束两端，再从第 1 步把 `$id` 换成 `gala-feb`。此时直接调用下方的 `resume` 检查阻断，跳过两侧审批。

## 3. 仅在 1 月核对无误后批准并恢复

```powershell
$decision = $human + @{'If-Match'=$q.reviewKey}
Invoke-RestMethod "$task/approve" -Method Post -Headers $decision | Select-Object state
$body = @{action='approve'; version=$q.version; requestId=[guid]::NewGuid().ToString()} | ConvertTo-Json
Invoke-RestMethod "http://127.0.0.1:4312/api/tasks/$($q.id)/review" -Method Post -Headers $merchant -ContentType 'application/json' -Body $body | Select-Object status
$done = Invoke-RestMethod "$task/resume" -Method Post -Headers $agent
$done | Select-Object state,status,@{n='booking';e={$_.booking.id.Substring(0,8)+'…'}}
```

货主批准后本地状态为 `awaiting_fleet`。车队负责人通过既有内部审核入口批准后，车队任务为 `awaiting_confirmation`。再由普通代理请求本机服务恢复。受信端读取当前任务、重新核算并用专用凭证发送确认。成功后为 `completed`。重复恢复只读原预订。两方都可以先完成自己的审核。

以下是独立分支操作，按需在完成前选择。拒绝与批准二选一。撤销需先重新读取已批准的当前版本。旧的 `If-Match` 无法重放。货主拒绝只留在本方，同一版不能恢复确认。取消才会通知车队退出。

```powershell
# 在第 2 步后选择拒绝
Invoke-RestMethod "$task/reject" -Method Post -Headers ($human + @{'If-Match'=$q.reviewKey})
# 或在已批准、尚未确认时撤销
$current = Invoke-RestMethod $task -Headers $human
Invoke-RestMethod "$task/revoke" -Method Post -Headers ($human + @{'If-Match'=$current.reviewKey})
# 查状态、请求恢复或退出
Invoke-RestMethod $task -Headers $agent
Invoke-RestMethod "$task/resume" -Method Post -Headers $agent
Invoke-RestMethod "$task/cancel" -Method Post -Headers $agent
```

结束时只关闭第 1 步创建的临时进程。重启不保存本机审批或预订。

```powershell
foreach ($process in @($shipper,$carrier)) {
  if ($process -and !$process.HasExited) {
    $process.Kill()
    $process.WaitForExit()
  }
}
```

## 判定、证据和隔离

- 货主仅加载本方和公开资料。[判定函数](../../clients/shipper/confirmation.ts)调用 `evaluateShipment`。硬冲突、已知越限、不可履约为 `blocked`。未报价为 `awaiting_quote`，缺经营资料为 `needs_evidence`，身份、动作或额度缺失、授权过期或撤销为 `needs_authority`。无有效身份的 HTTP 请求直接拒绝。报价过期按原会话规则修订或退出。会话过期或关闭后只读。
- 只有明确的本方确认权、全部风险检查通过且最高总支出不超过 `confirmLimitUsd`，才能产生本地 `automatic` 决定。`mayConfirm=false` 禁止代理自主确认。独立政策只为 1 月配置货主审核人，2 月没有默认代批人。付款额度不参与判定。人工决定记为 `human`，不能代替车队批准或豁免硬限制。
- 货主的 `reviewKey` 绑定私有政策、经营证据、主体、用途、撤销状态、决定序号和公开报价摘要。只有本机人审身份能提交。确认仍走 A2A `message:send`，必须给出 taskId、contextId、本版 version、`quoteDigest`（任务、会话、用途、版本、条款、含币种的完整报价和到期时间的 SHA-256）与 `validUntil`（毫秒时间戳，取授权与报价较早截止）。普通买方凭证不能确认。确认凭证只用于受信端查询与确认。候选标识、双方私有授权、成本和审核意见不进入 A2A 消息。
- 车队 `mayQuote` 仅管报价。所有报价均由车队负责人逐版审核。独立的 `mayApprove` 和 `mayBook` 分别限定审核主体和预订执行主体，缺失时不放行。原规格的候选、报价和审批事件检查仍生效。新增的本地审批绑定同时校验真人来源、用途、政策版本和时效。任务、会话、条款、完整报价或政策变化后要重新核验。档案变化时停止沿用旧数据，重新启动模拟。确认写事务中复核班次，预订表对任务和班次分别唯一。
- 这里只演示本机信任边界。受信端保存确认凭证，不能把它交给浏览器或普通调用者。没有持久化的人审队列、真实企业身份系统或生产密钥管理。

## 回归

运行 `node --test clients/shipper/confirmation.test.ts test/backhaul-authorization-v1.test.ts test/backhaul-authorization-regression.test.ts test/backhaul-room.test.ts`、`npm run backhaul:test` 和 `npm run check`。[双端回归](../../test/backhaul-authorization-v1.test.ts)读取真实生成的模拟报价。[受控边界](../../clients/shipper/confirmation.test.ts)单独给定 1 月基础费 300000 美分，此时自主额度刚好满足，仍要等待车队批准。实际命令不提交测试金额。
