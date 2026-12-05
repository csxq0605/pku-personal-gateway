[CmdletBinding()]
param(
    [ValidateRange(1, 65535)][int]$Port = 8791,
    [string]$StateDir,
    [string]$AccountsDir,
    [string]$UsageDir
)

$ErrorActionPreference = 'Stop'
$python = (Get-Command python.exe -ErrorAction Stop).Source
$launchArgs = @('-u', (Join-Path $PSScriptRoot 'start_pku_gateway.py'), '--port', $Port)
$paths = [ordered]@{
    '--state-dir' = $StateDir
    '--accounts-dir' = $AccountsDir
    '--usage-dir' = $UsageDir
}
foreach ($flag in $paths.Keys) {
    if ($paths[$flag]) {
        $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($paths[$flag])
        $launchArgs += @($flag, $resolved)
    }
}
& $python @launchArgs
if ($LASTEXITCODE -ne 0) { throw "网关退出，代码 $LASTEXITCODE" }
