# PowerShell 7.4+. Keep this file in the trusted operator shell.
function Start-BackhaulNode {
    param(
        [Parameter(Mandatory)][ValidateSet('fleet','shipper')][string]$Role,
        [Parameter(Mandatory)][ValidateSet('gala-jan','gala-feb')][string]$Scenario,
        [Parameter(Mandatory)][hashtable]$Keys,
        [string]$FleetOrigin,
        [ValidateRange(0,65535)][int]$Port = 0,
        [ValidateRange(1,1000000)][int]$MaxRounds = 6,
        [ValidateRange(1,2147483647)][int]$TimeoutMs = 900000
    )
    $tokens = @($Keys.buyer, $Keys.confirm, $Keys.fleet, $Keys.review)
    if (($tokens | Where-Object { [string]::IsNullOrWhiteSpace($_) }) -or
        @($tokens | Sort-Object -Unique).Count -ne 4) { throw '需要四枚不同的临时凭证' }
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = (Get-Command node -CommandType Application | Select-Object -First 1).Source
    $info.WorkingDirectory = Split-Path -Parent $PSScriptRoot
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.Environment.Clear()
    if ($env:SystemRoot) { $info.Environment['SystemRoot'] = $env:SystemRoot }
    $info.Environment['A2A_BUYER_TOKEN'] = $Keys.buyer
    $info.Environment['A2A_CONFIRM_TOKEN'] = $Keys.confirm
    if ($Role -eq 'fleet') {
        $arguments = @('src/main.ts','scenario',$Scenario,'--economics-v1')
        $info.Environment['BACKHAUL_PORT'] = [string]$Port
        $info.Environment['A2A_MERCHANT_TOKEN'] = $Keys.fleet
    } else {
        if ($FleetOrigin -notmatch '^http://127\.0\.0\.1:\d+$') { throw '需要本机车队服务地址' }
        $arguments = @('clients/shipper/authorization.ts',$Scenario,$FleetOrigin)
        $info.Environment['SHIPPER_PORT'] = [string]$Port
        $info.Environment['A2A_SHIPPER_REVIEW_TOKEN'] = $Keys.review
        $info.Environment['NEGOTIATION_MAX_ROUNDS'] = [string]$MaxRounds
        $info.Environment['NEGOTIATION_TIMEOUT_MS'] = [string]$TimeoutMs
    }
    foreach ($arg in $arguments + @('--authorization-v1','--negotiation-v1')) {
        $info.ArgumentList.Add($arg)
    }
    $child = [Diagnostics.Process]::Start($info)
    try {
        $errors = $child.StandardError.ReadToEndAsync()
        $ready = $child.StandardOutput.ReadLineAsync()
        if (!$ready.Wait(10000) -or $ready.Result -notmatch '(http://127\.0\.0\.1:\d+)' -or $child.HasExited) {
            throw '启动失败，请检查 Node 版本、档案、端口与凭证'
        }
        $origin = $Matches[1]
        $null = $child.StandardOutput.ReadToEndAsync()
        # Never expose Process.StartInfo.Environment or relay a child's stderr.
        $stop = {
            if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() }
            $null = $errors.Wait(2000)
        }.GetNewClosure()
        return [pscustomobject]@{ Role = $Role; Origin = $origin; ProcessId = $child.Id; Stop = $stop }
    } catch {
        if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() }
        throw
    }
}

function Start-BackhaulPair {
    param([Parameter(Mandatory)][string]$Scenario, [Parameter(Mandatory)][hashtable]$Keys)
    $fleet = Start-BackhaulNode -Role fleet -Scenario $Scenario -Keys $Keys
    try {
        $shipper = Start-BackhaulNode -Role shipper -Scenario $Scenario -Keys $Keys -FleetOrigin $fleet.Origin
        return [pscustomobject]@{ Fleet = $fleet; Shipper = $shipper }
    } catch {
        & $fleet.Stop
        throw
    }
}
