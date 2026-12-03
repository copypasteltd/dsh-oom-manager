$ErrorActionPreference = 'Stop'
$acceptanceRoot = Join-Path (Get-Location).Path '.local\native-acceptance'
$acceptanceExecutable = Join-Path $acceptanceRoot 'electron\DeepSeek Harness.exe'
$acceptanceNode = Join-Path $acceptanceRoot 'electron\resources\runtime\node\node.exe'
$processes = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $acceptanceExecutable -or $_.ExecutablePath -eq $acceptanceNode })
$processes | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; parentPid = $_.ParentProcessId; name = $_.Name; oldSpaceMiB = $(if ($_.CommandLine -match '--max-old-space-size=([0-9]+)') { [int]$Matches[1] } else { $null }); creationDate = $_.CreationDate; kind = $(if ($_.ExecutablePath -eq $acceptanceExecutable) { 'isolated-electron' } else { 'isolated-node' }) } } | ConvertTo-Json -Compress
