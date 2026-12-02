# testbed.ps1 —— testbed entry: one command, four actions.
#
#   pwsh -File tools/testbed/testbed.ps1 -Action up          start the testbed instance (isolated home + its own profile + synthetic
#                                                            workspaces + this repo's panel installed into that profile), left running to inspect
#   pwsh -File tools/testbed/testbed.ps1 -Action check       run all five spec completion criteria 1-5, printing each reading; non-zero exit on failure
#   pwsh -File tools/testbed/testbed.ps1 -Action down        stop only the PID this script recorded (verify the command line first, never kill by process name)
#   pwsh -File tools/testbed/testbed.ps1 -Action fingerprint manual, full-content fingerprint of the main home's counter-evidence areas — the
#                                                            expensive instrument the check gate deliberately does NOT run (check judges
#                                                            criterion 4 on metadata scans); -CompareWith <snapshot.json> prints the change set
#
# The DSH under test is pinned: with no -DshCmd, up and check run the pinned known-good DSH install
# (testbed-lib.ps1's $script:TestbedDshPin — a local fixed install under
# %LOCALAPPDATA%\dsh-superworker-testbed-pin; README.md holds the pin's where / why / how to
# upgrade). Provision records the build into the fixture metadata (fixture.json dsh block); an
# explicit -DshCmd overrides deliberately (e.g. validating a pin candidate) and check names the
# pin-vs-run drift in its failure output.
#
# Everything it creates lives under -Root (default %LOCALAPPDATA%\dsh-superworker-testbed): not in the repo, never touches the main home.
#
# This file is the dispatch and the report, nothing else: which action runs, the reading assembly per criterion
# (Add-Report / Add-Criterion) and the two files a check leaves behind. Everything an action calls lives in the
# three parts the base loads — testbed-mainhome.ps1 (criterion 4's counter-evidence: metadata scans for the
# gate, full fingerprints for the manual action), testbed-fixture.ps1 (the
# synthetic records), testbed-instance.ps1 (tarball, profile, install, start/stop, HTTP) — over
# testbed-lib.ps1, which holds the path and file helpers those parts share.
#
# Parameters: -Workspace renames the workspace, -SessionCount adds a second session, -EmptyWorkspace adds a session-less workspace,
# -Plugin swaps the plugin installed into the profile (default is this repo; relative paths are resolved against the caller's current
# directory; a `.tgz` from npm pack installs in package form), -SeedRecords drops a real record into a synthetic workspace (copied as `.superworker`,
# effective on the up action only; without it the workspace is untouched — the default run creates one workspace and one session.

#Requires -Version 5.1
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('up', 'check', 'down', 'fingerprint')][string]$Action,
  [string]$Root = '',
  [string]$Profile = 'superworker-testbed',
  [string]$Workspace = 'workspace-alpha',
  [int]$SessionCount = 1,
  [string]$EmptyWorkspace = '',
  [string]$MainHome = '',
  [int]$ReadyTimeoutSeconds = 30,
  # Empty = the pinned known-good DSH install (testbed-lib.ps1's $script:TestbedDshPin). An
  # explicit value overrides deliberately (e.g. a pin candidate) — the check then names the drift.
  [string]$DshCmd = '',
  [string]$NodeExe = 'node',
  [string]$Plugin = '',
  [string]$SeedRecords = '',
  # fingerprint action only: a previous snapshot (written by this action) to diff the new one against.
  [string]$CompareWith = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'testbed-lib.ps1')

if ($Root.Length -eq 0) { $Root = Join-Path $env:LOCALAPPDATA 'dsh-superworker-testbed' }
if ($MainHome.Length -eq 0) { $MainHome = Join-Path $env:USERPROFILE '.dsh' }
# The default plugin is this repo: two levels up from `tools\testbed\` is the project root.
if ($Plugin.Length -eq 0) { $Plugin = Join-Path $PSScriptRoot '..\..' }
# Normalize to an absolute path at the entry: the artifact pre-check and what goes to
# `dsh plugin --profile … add` must be the same value. Otherwise each resolves the relative path
# against its own base — the pre-check against the caller's current directory (so it passes), dsh
# against the profile directory (so it installs a nonexistent directory), and the error then points
# at the profile directory.
$Plugin = [System.IO.Path]::GetFullPath($Plugin)


# ---------------------------------------------------------------------------
# Action: down
# ---------------------------------------------------------------------------
if ($Action -eq 'down') {
  $safeRoot = Assert-SafeRoot -Root $Root -MainHome $MainHome
  $stopped = Stop-TestbedInstance -Root $safeRoot -Profile $Profile
  Write-Host "testbed root : $safeRoot"
  Write-Host "stopped      : $stopped"
  exit 0
}

# ---------------------------------------------------------------------------
# Action: fingerprint — the manual, full-content instrument (never part of the check gate)
# ---------------------------------------------------------------------------
if ($Action -eq 'fingerprint') {
  # Full-content fingerprint of the main home's three counter-evidence areas. This is the
  # troubleshooting instrument the release gate no longer runs: check judges criterion 4 on
  # metadata scans, while this action reads every byte, so its cost scales with the main home's
  # size (tens of seconds on a large home) — hence manual. The snapshot lands in a "-evidence"
  # sibling of -Root on purpose (a provision deletes -Root wholesale; snapshots must survive it,
  # same convention as inject-probe.ps1). Run it before and after a suspect operation, then
  # compare the two files with -CompareWith.
  $fingerprintStart = Get-Date
  $snapshot = Get-MainHomeFingerprint -MainHome $MainHome
  $fingerprintSeconds = [math]::Round(((Get-Date) - $fingerprintStart).TotalSeconds, 2)
  $snapDir = $Root.TrimEnd('\') + '-evidence'
  if (-not (Test-Path -LiteralPath $snapDir)) { New-Item -ItemType Directory -Force -Path $snapDir | Out-Null }
  $snapPath = Join-Path $snapDir 'mainhome-fingerprint.json'
  $summary = [ordered]@{
    kind = 'dsh-superworker-testbed-mainhome-fingerprint'
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    mainHome = $MainHome
    captureSeconds = $fingerprintSeconds
    areas = $snapshot
  }
  Write-TextFile -Path $snapPath -Text (($summary | ConvertTo-Json -Depth 8) + "`n")
  Write-Host "main home fingerprint (${fingerprintSeconds}s, full content hashing):"
  foreach ($name in $snapshot.Keys) {
    $area = $snapshot[$name]
    Write-Host ("  {0}: files={1} bytes={2} sha256={3}... path={4}" -f $name, $area.fileCount, $area.totalBytes, [string]$area.contentDigest, $area.path)
  }
  Write-Host "snapshot    : $snapPath"
  if ($CompareWith.Length -gt 0) {
    if (-not (Test-Path -LiteralPath $CompareWith)) { throw "compare snapshot is missing: $CompareWith" }
    $previous = Get-Content -LiteralPath $CompareWith -Raw | ConvertFrom-Json
    Write-Host "compared with: $CompareWith (captured $($previous.createdAt))"
    foreach ($name in $snapshot.Keys) {
      $beforeEntries = [ordered]@{}
      foreach ($p in $previous.areas.$name.entries.PSObject.Properties) { $beforeEntries[$p.Name] = [string]$p.Value }
      $changed = @(Compare-AreaFingerprint -Before ([ordered]@{ entries = $beforeEntries }) -After $snapshot[$name])
      Write-Host "  $name : changed=$($changed.Count)"
      foreach ($c in ($changed | Select-Object -First 40)) { Write-Host "    $c" }
      if ($changed.Count -gt 40) { Write-Host "    ... $($changed.Count - 40) more" }
    }
  }
  exit 0
}

# ---------------------------------------------------------------------------
# The DSH under test: empty -DshCmd = the pin (the release gate's controlled subject); an explicit
# -DshCmd overrides deliberately. `down` and `fingerprint` never reach this — stopping the recorded
# instance must not depend on any DSH being installed, and the fingerprint reads the main home
# only. Spawn in Application form: Start-Process does not guess extensions and never touches the
# extensionless POSIX shim in the npm directory.
# ---------------------------------------------------------------------------
if ($DshCmd.Length -eq 0) { $DshCmd = Resolve-PinnedDsh } else { $DshCmd = Resolve-ApplicationExecutable -Name $DshCmd }
$NodeExe = Resolve-ApplicationExecutable -Name $NodeExe
$DshVersion = Get-TestbedDshVersion -DshCmd $DshCmd

# ---------------------------------------------------------------------------
# Action: up
# ---------------------------------------------------------------------------
if ($Action -eq 'up') {
  $safeRoot = Assert-SafeRoot -Root $Root -MainHome $MainHome
  $manifest = Invoke-TestbedProvision -Root $safeRoot -Profile $Profile -Workspace $Workspace `
    -SessionCount $SessionCount -EmptyWorkspace $EmptyWorkspace -DshCmd $DshCmd -NodeExe $NodeExe
  $testbedHome = [string]$manifest.home
  # Optional: drop a real record into a synthetic workspace (the panel reads the workspace-level
  # `.superworker`). Without it the workspace is untouched — the default run and check's five criteria never
  # pass through here.
  $recordsReading = @()
  if ($SeedRecords.Length -gt 0) {
    $recordsReading = @(Add-TestbedRecords -Manifest $manifest -RecordsPath $SeedRecords)
  }
  # Install the panel into the isolated profile: of the "one command" this cell must hand over, the
  # "panel installed and pointing at the synthetic workspace" half lands on this step. A failed
  # install stops right here — never start an instance without the panel.
  $pluginReading = Install-TestbedPlugin -Root $safeRoot -TestbedHome $testbedHome -Profile $Profile `
    -PluginPath $Plugin -DshCmd $DshCmd
  $instancePid = Start-TestbedInstance -Root $safeRoot -TestbedHome $testbedHome -Profile $Profile -DshCmd $DshCmd -NodeExe $NodeExe
  $ready = Wait-TestbedReady -Root $safeRoot -ProcessId $instancePid -TimeoutSeconds $ReadyTimeoutSeconds
  # The install must be visible: ask the running instance for two readings (the settings namespace
  # roster + the boot manifest handed to the browser).
  $rawDir = Join-Path $safeRoot 'logs\raw'
  if (-not (Test-Path -LiteralPath $rawDir)) { New-Item -ItemType Directory -Force -Path $rawDir | Out-Null }
  $mountReading = Get-TestbedPanelMount -Port $ready.port -Url $ready.url -PluginName $pluginReading.plugin `
    -PluginId $pluginReading.pluginId -EvidenceDir $rawDir

  Write-Host "testbed root : $safeRoot"
  Write-Host "isolated home: $testbedHome"
  Write-Host "dsh          : $($manifest.dsh.version) ($($manifest.dsh.cmd)) pin=$($manifest.dsh.pinSpec) pinMatch=$($manifest.dsh.pinMatch)"
  foreach ($ws in $manifest.workspaces) {
    Write-Host "workspace    : $($ws.workspaceId) '$($ws.name)' sessions=$(@($ws.sessionIds).Count) path=$($ws.path)"
  }
  foreach ($session in $manifest.sessions) {
    Write-Host "session      : $($session.sessionId) -> $($session.logPath)"
  }
  Write-Host "pid          : $instancePid"
  Write-Host "url          : $($ready.url)"
  Write-Host ''
  Write-Host "panel        : $($pluginReading.plugin) <- $($pluginReading.recordedSpec)"
  Write-Host "panel row    : $($pluginReading.composedRow)"
  Write-Host "panel source : form=$($pluginReading.packageForm) path=$($pluginReading.pluginSource)$(if ($pluginReading.tarballSha256.Length -gt 0) { " sha256=$($pluginReading.tarballSha256)" } else { '' })"
  Write-Host "panel entries: $(@($pluginReading.entries | ForEach-Object { "$($_.spec) -> $($_.path) (exists=$($_.exists) $($_.bytes)B)" }) -join ' ｜ ')"
  Write-Host "panel mount  : settings namespace '$($mountReading.namespace)' is served by the live instance (namespaces=$($mountReading.namespaceCount)) ｜ boot manifest lists $($mountReading.clientBundleRef) (page $($mountReading.pageBytes) chars)"
  Write-Host "panel builds : $(@($pluginReading.artifacts | ForEach-Object { "$($_.relative) $($_.bytes)B" }) -join ', ')"
  foreach ($reading in $recordsReading) {
    Write-Host "records      : .superworker seeded into $($reading.workspacePath) (files=$($reading.fileCount) bytes=$($reading.totalBytes))"
  }
  Write-Host ''
  foreach ($line in (Get-TestbedListCommandLines -Port $ready.port -Token $ready.token -SessionIds @($manifest.sessions | ForEach-Object { [string]$_.sessionId }))) {
    Write-Host $line
  }
  exit 0
}

# ---------------------------------------------------------------------------
# Action: check —— run completion criteria 1-5 one by one
# ---------------------------------------------------------------------------
$safeRoot = Assert-SafeRoot -Root $Root -MainHome $MainHome
$startedAt = Get-Date
$report = New-Object System.Collections.Generic.List[string]
$readings = [ordered]@{ startedAt = $startedAt.ToString('o'); root = $safeRoot; mainHome = $MainHome; criteria = @() }
$failures = New-Object System.Collections.Generic.List[string]

function Add-Report {
  param([string]$Text)
  $report.Add($Text)
  Write-Host $Text
}

function Add-Criterion {
  param([string]$Id, [string]$Title, [bool]$Passed, [AllowEmptyCollection()][string[]]$Lines)
  $readings.criteria += [ordered]@{ id = $Id; title = $Title; passed = $Passed; readings = @($Lines) }
  Add-Report ("[{0}] {1} : {2}" -f $(if ($Passed) { 'PASS' } else { 'FAIL' }), $Id, $Title)
  foreach ($line in $Lines) { Add-Report ("      " + $line) }
  if (-not $Passed) { $failures.Add($Id) }
}

# The version legibility block: which DSH the fixture on disk was generated with, which build this
# check is running, and the pin the fixture format is authored for. Printed wherever the check
# fails, so a DSH contract break reads as version drift instead of an opaque gateway/internal
# error. The fixture block is read back from logs\fixture.json on disk — the same artifact a
# human would open when troubleshooting.
function Add-DshVersionComparison {
  param([string]$Context)
  $pin = $script:TestbedDshPin
  $fixtureDsh = $null
  $fixturePath = Join-Path $safeRoot 'logs\fixture.json'
  if (Test-Path -LiteralPath $fixturePath) {
    try { $fixtureDsh = ((Get-Content -LiteralPath $fixturePath -Raw) | ConvertFrom-Json).dsh } catch { $fixtureDsh = $null }
  }
  if ($null -ne $fixtureDsh) {
    $drift = ((-not [bool]$fixtureDsh.pinMatch) -or ([string]$fixtureDsh.version -ne $DshVersion))
    Add-Report ("dsh comparison ({0}): fixture authored for pin {1} | fixture generated with {2} ({3}) | this check ran {4} ({5}) | drift={6}" -f `
      $Context, [string]$pin.spec, [string]$fixtureDsh.version, [string]$fixtureDsh.cmd, $DshVersion, $DshCmd, $drift)
    if ($drift) {
      Add-Report ("dsh DRIFT: the running build is not the pinned one this fixture format is authored for ({0}) — criterion verdicts are only meaningful against the pin" -f [string]$pin.spec)
    }
  } else {
    Add-Report ("dsh comparison ({0}): fixture metadata unavailable (provision did not complete) | this check ran {1} ({2}) | pin {3}" -f $Context, $DshVersion, $DshCmd, [string]$pin.spec)
  }
}

Add-Report "testbed root : $safeRoot"
Add-Report "isolated home: $(Join-Path $safeRoot 'home')"
Add-Report "main home    : $MainHome"
Add-Report "dsh pin      : $($script:TestbedDshPin.spec) (the build this fixture format is authored for; the default -DshCmd)"
Add-Report "dsh under check: $DshVersion ($DshCmd)"
Add-Report ''

# Counter-evidence readings for the main home (criterion 4's terms), at the gate's metadata level:
#   * Two observation windows bracket the run, each a pair of lightweight scans (length+mtime,
#     never content reads) held open by an explicit dwell — printed with its measured width. No
#     testbed instance runs during a window, so paths that move inside one are positive evidence
#     that other live writers exist and what they touch. Window 1 opens before provisioning;
#     window 2 opens only after the instance is fully stopped at the end. The whole gate reads
#     metadata only: it never hashes the main home's contents (that cost used to be two ~5-13 s
#     full-content passes per check, scaling with the home — now it is the manual `fingerprint`
#     action's job).
#   * The pre-run and post-run scans are compared: every change needs positive ownership evidence
#     to be exempted, and the two kinds of evidence are unioned —
#     S1 structural (project key differs from every key this fixture derives + the encoding suffix
#     is one this profile cannot write; both must hold) and
#     S2 witnessed (paths really touched inside a window). Changes with neither kind fail outright;
#     deletions, paths carrying a testbed-made name, and any change in the two quiet areas are hard
#     failures and never exempt. How many were exempted and on what grounds is printed line by line
#     in the readings.
$witnessDwellSeconds = 6
$null = Stop-TestbedInstance -Root $safeRoot -Profile $Profile
$window1Seconds = 0.0
$window2Seconds = 0.0
# Pure metadata-scan time, accumulated per scan — never includes the dwell, so the elapsed line
# can report the two costs under accurate labels.
$metaScanOnlySeconds = 0.0
$scanStart = Get-Date
$scanBeforeRun = Get-MainHomeMetaScan -MainHome $MainHome
$metaScanOnlySeconds += ((Get-Date) - $scanStart).TotalSeconds
$w1Open = Get-Date
Start-Sleep -Seconds $witnessDwellSeconds
$scanStart = Get-Date
$scanWindow1Close = Get-MainHomeMetaScan -MainHome $MainHome
$metaScanOnlySeconds += ((Get-Date) - $scanStart).TotalSeconds
$window1Seconds = [math]::Round(((Get-Date) - $w1Open).TotalSeconds, 2)

$witnessBeforeRun = [ordered]@{}
$liveWitness = New-Object System.Collections.Generic.HashSet[string]
foreach ($name in $scanBeforeRun.Keys) {
  $areaWitness = New-Object System.Collections.Generic.List[string]
  foreach ($rel in (Get-TouchedPathsBetweenScans -Before $scanBeforeRun[$name] -After $scanWindow1Close[$name])) {
    $areaWitness.Add($rel)
    $null = $liveWitness.Add("$name/$rel")
  }
  $witnessBeforeRun[$name] = @($areaWitness.ToArray())
}

try {
  $manifest = Invoke-TestbedProvision -Root $safeRoot -Profile $Profile -Workspace $Workspace `
    -SessionCount $SessionCount -EmptyWorkspace $EmptyWorkspace -DshCmd $DshCmd -NodeExe $NodeExe
  $testbedHome = [string]$manifest.home
  # The provision-time DSH identity, straight from the fixture the provision just wrote: which
  # build generated it, and whether that is the pin. This is what makes a later failure name its
  # versions (Add-DshVersionComparison reads the same facts back off disk).
  $fixtureDsh = $manifest.dsh
  Add-Report "dsh provisioned: $($fixtureDsh.version) at $($fixtureDsh.cmd) (pinMatch=$($fixtureDsh.pinMatch))"
  $readings['dsh'] = [ordered]@{
    pinSpec = [string]$fixtureDsh.pinSpec
    pinVersion = [string]$fixtureDsh.pinVersion
    pinMatch = [bool]$fixtureDsh.pinMatch
    generatedWith = [string]$fixtureDsh.version
    cmd = [string]$fixtureDsh.cmd
    underCheck = $DshVersion
  }

  # Completion criterion 5, reading one: before the instance starts, the isolated home holds no credentials.
  $credentialsBeforeStart = Test-Path -LiteralPath (Join-Path $testbedHome '.credentials.yaml')

  $instancePid = Start-TestbedInstance -Root $safeRoot -TestbedHome $testbedHome -Profile $Profile -DshCmd $DshCmd -NodeExe $NodeExe
  $ready1 = Wait-TestbedReady -Root $safeRoot -ProcessId $instancePid -TimeoutSeconds $ReadyTimeoutSeconds
  $urlLine1 = (Select-String -LiteralPath (Join-Path $safeRoot 'logs\instance.out.log') -Pattern 'dsh web:' | Select-Object -First 1).Line
  $run1 = Invoke-TestbedRun -Root $safeRoot -Manifest $manifest -Ready $ready1
  $credentialsAfterStart = ''
  $credentialsPath = Join-Path $testbedHome '.credentials.yaml'
  if (Test-Path -LiteralPath $credentialsPath) { $credentialsAfterStart = (Get-Content -LiteralPath $credentialsPath -Raw) }
  Write-TextFile -Path (Join-Path $safeRoot 'logs\raw\credentials-after-first-start.txt') -Text $credentialsAfterStart
  $null = Stop-TestbedInstance -Root $safeRoot -Profile $Profile

  # Completion criterion 3: restart a second instance; the first two criteria still hold.
  $instancePid2 = Start-TestbedInstance -Root $safeRoot -TestbedHome $testbedHome -Profile $Profile -DshCmd $DshCmd -NodeExe $NodeExe
  $ready2 = Wait-TestbedReady -Root $safeRoot -ProcessId $instancePid2 -TimeoutSeconds $ReadyTimeoutSeconds
  $run2 = Invoke-TestbedRun -Root $safeRoot -Manifest $manifest -Ready $ready2
  $null = Stop-TestbedInstance -Root $safeRoot -Profile $Profile

  # Open the second observation window only after the instance is fully stopped (again "no testbed
  # instance running"); the witness set is the union of both windows.
  $scanStart = Get-Date
  $scanAfterRun = Get-MainHomeMetaScan -MainHome $MainHome
  $metaScanOnlySeconds += ((Get-Date) - $scanStart).TotalSeconds
  $w2Open = Get-Date
  Start-Sleep -Seconds $witnessDwellSeconds
  $scanStart = Get-Date
  $scanWindow2Close = Get-MainHomeMetaScan -MainHome $MainHome
  $metaScanOnlySeconds += ((Get-Date) - $scanStart).TotalSeconds
  $window2Seconds = [math]::Round(((Get-Date) - $w2Open).TotalSeconds, 2)
  $witnessAfterRun = [ordered]@{}
  foreach ($name in $scanAfterRun.Keys) {
    $areaWitness = New-Object System.Collections.Generic.List[string]
    foreach ($rel in (Get-TouchedPathsBetweenScans -Before $scanAfterRun[$name] -After $scanWindow2Close[$name])) {
      $areaWitness.Add($rel)
      $null = $liveWitness.Add("$name/$rel")
    }
    $witnessAfterRun[$name] = @($areaWitness.ToArray())
  }

  # ---- Criterion 1: one command prints the session list; the synthetic session is in it; opening it raises no error ----
  $criterion1 = Get-SessionListCriterion -Run $run1
  Add-Criterion -Id '1' -Title 'session list contains the synthetic session and opening it returns a page' `
    -Passed $criterion1.Passed -Lines @($criterion1.Lines)

  # ---- Criterion 2: the session is grouped under the synthetic workspace, not ungrouped ----
  $criterion2 = Get-GroupingCriterion -Run $run1
  Add-Criterion -Id '2' -Title 'the session is grouped under the synthetic workspace, not ungrouped' `
    -Passed $criterion2.Passed -Lines @($criterion2.Lines)

  # ---- Criterion 3: after restarting a second instance, the two criteria above still hold ----
  $criterion3 = Get-RestartCriterion -Run $run2 -ProcessId $instancePid2
  Add-Criterion -Id '3' -Title 'after restarting the instance, criteria 1 and 2 still hold' `
    -Passed $criterion3.Passed -Lines @($criterion3.Lines)

  # ---- Criterion 4: the main home's three areas, every change attributed (metadata-level) ----
  # The reading assembly — the four mutually exclusive buckets, the S1 structural / S2 witnessed
  # ownership terms, the partition self-check, and the no-listener / no-stray-process assertions —
  # lives with the metadata scans it reads, in testbed-mainhome.ps1. This entry hands over both
  # observation windows and prints what comes back; the content-level counterpart of the whole
  # reading is the manual `fingerprint` action, not the gate.
  $criterion4 = Get-MainHomeCriterion -Root $safeRoot -Profile $Profile -Manifest $manifest `
    -Before $scanWindow1Close -After $scanWindow2Close -LiveWitness @($liveWitness) `
    -WindowBeforeRun $witnessBeforeRun -WindowAfterRun $witnessAfterRun `
    -InstancePids @($instancePid, $instancePid2) -Run $run2
  Add-Criterion -Id '4' -Title 'main home (metadata-level scan: length+mtime, no content reads): every changed path carries its own positive ownership evidence (S1 structural or S2 witness; deletions, testbed-made names and quiet-area changes never exempt), and this testbed left no listener and no process of its own identity behind' `
    -Passed $criterion4.Passed -Lines @($criterion4.Lines)

  # ---- Criterion 5: the isolated environment starts without credentials ----
  # Before the instance starts, the isolated home holds no credentials; after it starts, only the
  # browser-session record the web app issues itself may appear.
  $criterion5 = Get-CredentialsCriterion -PresentBeforeStart $credentialsBeforeStart `
    -CredentialsAfterStart $credentialsAfterStart -TestbedHome $testbedHome -UrlLine $urlLine1
  Add-Criterion -Id '5' -Title 'the isolated instance starts with no credentials supplied (no fake model service needed)' `
    -Passed $criterion5.Passed -Lines @($criterion5.Lines)

  $readings['firstRun'] = $run1
  $readings['secondRun'] = $run2
  $readings['credentialsPresentBeforeFirstStart'] = $credentialsBeforeStart
  $readings['credentialsAfterFirstStart'] = $credentialsAfterStart
  $readings['mainHomeBefore'] = [ordered]@{}
  $readings['mainHomeAfter'] = [ordered]@{}
  foreach ($name in $scanWindow1Close.Keys) {
    $readings['mainHomeBefore'][$name] = [ordered]@{
      path = [string]$scanWindow1Close[$name].path
      kind = [string]$scanWindow1Close[$name].kind
      fileCount = $scanWindow1Close[$name].fileCount
      metaDigest = [string]$scanWindow1Close[$name].metaDigest
    }
    $readings['mainHomeAfter'][$name] = [ordered]@{
      path = [string]$scanWindow2Close[$name].path
      kind = [string]$scanWindow2Close[$name].kind
      fileCount = $scanWindow2Close[$name].fileCount
      metaDigest = [string]$scanWindow2Close[$name].metaDigest
    }
  }
  $readings['liveWriteWitness'] = @($liveWitness)
  $readings['witnessWindow1BeforeRun'] = $witnessBeforeRun
  $readings['witnessWindow2AfterRun'] = $witnessAfterRun
}
catch {
  Add-Report ("[FAIL] check aborted: " + $_.Exception.Message)
  Add-Report ($_.ScriptStackTrace)
  Add-DshVersionComparison -Context 'check aborted'
  $failures.Add('aborted')
}
finally {
  $null = Stop-TestbedInstance -Root $safeRoot -Profile $Profile
}

$elapsed = [math]::Round(((Get-Date) - $startedAt).TotalSeconds, 1)
$metaScanOnly = [math]::Round($metaScanOnlySeconds, 2)
$readings['elapsedSeconds'] = $elapsed
$readings['metaScanOnlySeconds'] = $metaScanOnly
$readings['witnessWindowDwellSeconds'] = $witnessDwellSeconds
$readings['witnessWindowMeasuredSeconds'] = @($window1Seconds, $window2Seconds)
Add-Report ''
Add-Report "elapsed: $elapsed s (criterion 4 evidence: four metadata scans ~$metaScanOnly s total, never reads content + two fixed witness-window dwells of ~$witnessDwellSeconds s each (measured ${window1Seconds}s / ${window2Seconds}s) — the gate runs no full main-home fingerprint; the manual instrument is -Action fingerprint)"
Add-Report "failed criteria: $(if ($failures.Count -eq 0) { 'none' } else { ($failures -join ', ') })"
if ($failures.Count -gt 0) { Add-DshVersionComparison -Context 'failed criteria' }

Write-TextFile -Path (Join-Path $safeRoot 'logs\check-report.txt') -Text (($report -join "`n") + "`n")
Write-TextFile -Path (Join-Path $safeRoot 'logs\readings.json') -Text (($readings | ConvertTo-Json -Depth 20) + "`n")

if ($failures.Count -gt 0) { exit 1 }
exit 0
