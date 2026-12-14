param(
  [Parameter(Mandatory)] [string]$Binary,
  [Parameter(Mandatory)] [string]$ProbeBinary
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'This test changes machine-wide policy and requires a disposable GitHub-hosted runner.'
}

function Assert-SandboxState([string]$Action, [string]$Expected) {
  $response = & $Binary $Action | Select-Object -Last 1 | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or $response.status.state -ne $Expected) {
    throw "Unexpected result for ${Action}: $($response | ConvertTo-Json -Compress)"
  }
  Write-Host "Sandbox $Action returned $Expected"
}

function Assert-ProfilesOff {
  $active = @(Get-NetFirewallProfile -PolicyStore ActiveStore)
  if ($active.Count -ne 3 -or @($active | Where-Object { $_.Enabled -ne 'False' }).Count) {
    throw 'Expected all three effective Windows Firewall profiles to remain off.'
  }
}

function Assert-MissingFilterBlocksExecution {
  # Remove just the CI sandbox's offline IPv4 filter. A fresh process must
  # reject the request even if the last capability check reported ready.
  Add-Type -Name Wfp -Namespace SandboxTest -MemberDefinition @'
    [DllImport("fwpuclnt.dll")]
    public static extern uint FwpmEngineOpen0(IntPtr server, uint auth, IntPtr identity, IntPtr session, out IntPtr engine);
    [DllImport("fwpuclnt.dll")]
    public static extern uint FwpmFilterDeleteByKey0(IntPtr engine, ref Guid key);
    [DllImport("fwpuclnt.dll")]
    public static extern uint FwpmEngineClose0(IntPtr engine);
'@
  $engine = [IntPtr]::Zero
  $zero = [IntPtr]::Zero
  $key = [Guid]'48579d96-dd45-427e-83ef-4c46de83ebdc'
  if ([SandboxTest.Wfp]::FwpmEngineOpen0($zero, [uint32]::MaxValue, $zero, $zero, [ref]$engine)) {
    throw 'Cannot open WFP for the missing-filter test.'
  }
  try {
    if ([SandboxTest.Wfp]::FwpmFilterDeleteByKey0($engine, [ref]$key)) {
      throw 'Cannot remove the test sandbox filter.'
    }
  } finally {
    [void][SandboxTest.Wfp]::FwpmEngineClose0($engine)
  }
  Assert-SandboxState status needs-repair
  $root = New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP ([Guid]::NewGuid()))
  try {
    $request = Join-Path $root 'request.json'
    @{
      protocolVersion = 1
      executionId = 'missing_filter'
      supervisorPids = @($PID)
      cwd = $root.FullName
      workspaceRoot = $root.FullName
      permissionProfile = 'workspace-write'
      writableRoots = @($root.FullName)
      command = 'echo unexpected>ran.txt'
    } | ConvertTo-Json | Set-Content -Path $request -Encoding utf8NoBOM
    $result = & $Binary run --request $request | Select-Object -Last 1 | ConvertFrom-Json
    if ($LASTEXITCODE -ne 5 -or $result.error.message -notmatch 'FwpmFilterGetByKey0' -or (Test-Path (Join-Path $root 'ran.txt'))) {
      throw "Missing WFP filter did not prevent execution: $($result | ConvertTo-Json -Compress)"
    }
  } finally {
    Remove-Item -LiteralPath $root.FullName -Recurse -Force
  }
}

$original = Get-NetFirewallProfile -PolicyStore PersistentStore | Select-Object Name, Enabled
try {
  # Reproduce a disabled Domain profile on an existing installation first.
  Set-NetFirewallProfile -Profile Domain -Enabled False
  Assert-SandboxState doctor ready
  Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled False
  Assert-ProfilesOff
  Assert-SandboxState uninstall not-installed
  Assert-SandboxState install ready
  Assert-ProfilesOff
  & "$PSScriptRoot/smoke-test.ps1" -Binary $Binary -ProbeBinary $ProbeBinary
  Assert-MissingFilterBlocksExecution
  Assert-SandboxState repair ready
  Assert-ProfilesOff
  Assert-SandboxState uninstall not-installed
  Assert-ProfilesOff
} finally {
  foreach ($profile in $original) {
    Set-NetFirewallProfile -Profile $profile.Name -Enabled $profile.Enabled
  }
}
