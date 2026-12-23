$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$base = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.fibril-host'
$program = @@PROGRAM@@
$nodeVersion = @@NODE@@
$update = $env:FIBRIL_HOST_UPDATE -eq '1'
$hostPort = if ($env:FIBRIL_HOST_PORT) { [int] $env:FIBRIL_HOST_PORT } else { @@PORT@@ }
@@ACL@@

function Download-Fibril([string] $Url, [string] $Destination) {
  Add-Type -AssemblyName System.Net.Http
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $handler = New-Object Net.Http.HttpClientHandler
  $handler.AllowAutoRedirect = $false
  $client = New-Object Net.Http.HttpClient($handler)
  $client.Timeout = [TimeSpan]::FromSeconds(180)
  try {
    $uri = [Uri] $Url
    for ($i = 0; $i -lt 10; $i++) {
      if ($uri.Scheme -ne 'https') { throw 'Host downloads require HTTPS.' }
      $response = $client.GetAsync($uri).GetAwaiter().GetResult()
      try {
        if ([int]$response.StatusCode -ge 300 -and [int]$response.StatusCode -lt 400) {
          if ($null -eq $response.Headers.Location) { throw 'Missing download redirect.' }
          $uri = New-Object Uri($uri, $response.Headers.Location)
          continue
        }
        $null = $response.EnsureSuccessStatusCode()
        [IO.File]::WriteAllBytes($Destination, $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
        return
      } finally { $response.Dispose() }
    }
    throw 'Too many download redirects.'
  } finally { $client.Dispose(); $handler.Dispose() }
}

New-Item -ItemType Directory -Force -Path $base | Out-Null
Protect-FibrilDirectory $base
$lock = $null
$temporary = $null
try {
  # File sharing locks serialize separate SSH logons, too.
  for ($attempt = 0; $attempt -lt 120; $attempt++) {
    try {
      $lock = [IO.File]::Open((Join-Path $base 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
      break
    } catch [IO.IOException] { Start-Sleep -Milliseconds 250 }
  }
  if ($null -eq $lock) { throw 'Another setup is running. Try again shortly.' }
  $pointer = Join-Path $base 'runtime-path'
  $existed = Test-Path -LiteralPath $pointer
  if ($existed -and -not $update) {
    # Nothing runs there now, so nothing is interrupted by the newer program.
    $runtime = [IO.File]::ReadAllText($pointer).Trim()
    $installed = & (Join-Path $runtime 'node.exe') (Join-Path $runtime 'host.mjs') program
    if ($installed -ne $program) {
      & (Join-Path $runtime 'node.exe') (Join-Path $runtime 'host.mjs') idle | Out-Null
      if ($LASTEXITCODE -eq 0) { $update = $true }
    }
  }
  if (-not $existed -or $update) {
    $arch = $env:PROCESSOR_ARCHITEW6432
    if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
    switch ($arch.ToUpperInvariant()) {
      'AMD64' { $target = 'win-x64'; $expected = @@NODE_X64@@ }
      'ARM64' { $target = 'win-arm64'; $expected = @@NODE_ARM64@@ }
      default { throw 'This machine needs an x64 or arm64 processor.' }
    }
    $runtimeRoot = Join-Path $base 'runtime'
    New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
    $temporary = Join-Path $runtimeRoot ('.install-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $temporary | Out-Null
    $archive = Join-Path $temporary 'node.zip'
    $name = "node-v$nodeVersion-$target"
    try { Download-Fibril "https://nodejs.org/dist/v$nodeVersion/$name.zip" $archive }
    catch { throw "This machine could not download Node from nodejs.org. $($_.Exception.Message)" }
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) { throw 'The Node download does not match its checksum.' }
    $unpacked = Join-Path $temporary 'node'
    Expand-Archive -LiteralPath $archive -DestinationPath $unpacked
    $files = Join-Path $temporary 'program'
    New-Item -ItemType Directory -Path $files | Out-Null
    Move-Item -LiteralPath (Join-Path (Join-Path $unpacked $name) 'node.exe') -Destination (Join-Path $files 'node.exe')
    Move-Item -LiteralPath (Join-Path (Join-Path $unpacked $name) 'LICENSE') -Destination (Join-Path $files 'LICENSE-NODE')
    # Windows 10 and later bring tar.
    $sent = Join-Path $temporary 'program.tar.gz'
    [IO.File]::WriteAllBytes($sent, [Convert]::FromBase64String(@@ARCHIVE@@))
    & tar -xzf $sent -C $files
    if ($LASTEXITCODE -ne 0) { throw 'The host program did not arrive complete.' }
    $actual = & (Join-Path $files 'node.exe') (Join-Path $files 'host.mjs') program
    if ($LASTEXITCODE -ne 0 -or $actual -ne $program) { throw 'The host program does not run on this machine.' }
    $runtime = Join-Path $runtimeRoot ("$program-$target-" + [Guid]::NewGuid().ToString('N'))
    Move-Item -LiteralPath $files -Destination $runtime
    $bin = Join-Path $base 'bin'
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    $runtimeName = Split-Path -Leaf $runtime
    # Keep the batch file ASCII; cmd's set /p would misread a UTF-8 profile path.
    $launcher = "@echo off`r`nsetlocal DisableDelayedExpansion`r`n`"%~dp0..\runtime\$runtimeName\node.exe`" `"%~dp0..\runtime\$runtimeName\host.mjs`" %*`r`nexit /b %errorlevel%`r`n"
    if ($existed) {
      $previous = [IO.File]::ReadAllText($pointer).Trim()
      & (Join-Path $previous 'node.exe') (Join-Path $previous 'host.mjs') service uninstall | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'The old host program could not be stopped.' }
    }
    [IO.File]::WriteAllText((Join-Path $bin 'fibril-host.cmd'), $launcher, [Text.Encoding]::ASCII)
    $nextPointer = Join-Path $temporary 'runtime-path'
    [IO.File]::WriteAllText($nextPointer, $runtime, (New-Object Text.UTF8Encoding($false)))
    if (Test-Path -LiteralPath $pointer) {
      # Windows PowerShell coerces $null to an empty backup path here, which
      # .NET Framework rejects. Keep the previous pointer in this temporary
      # directory; the setup's finally block removes it after replacement.
      [IO.File]::Replace($nextPointer, $pointer, (Join-Path $temporary 'previous-runtime-path'))
    } else {
      [IO.File]::Move($nextPointer, $pointer)
    }
  }
  $runtime = [IO.File]::ReadAllText($pointer).Trim()
  $node = Join-Path $runtime 'node.exe'
  $entry = Join-Path $runtime 'host.mjs'
  & $node $entry service install --port $hostPort | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The host program could not be set up to run. Check the error above and sign in to the Windows desktop as the SSH user.' }
  & $node $entry connection-info
  if ($LASTEXITCODE -ne 0) { throw 'The host program did not report a connection.' }
} finally {
  if ($null -ne $lock) { $lock.Dispose() }
  if ($temporary -and (Test-Path -LiteralPath $temporary)) { Remove-Item -LiteralPath $temporary -Recurse -Force }
}
