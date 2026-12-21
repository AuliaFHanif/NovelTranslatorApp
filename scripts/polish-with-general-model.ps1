<#
.SYNOPSIS
Runs the polish pass on the GENERAL model (Qwen) instead of the translator (Hy-MT3).

.DESCRIPTION
Polish is the one pass the translation specialist is bad at: measured earlier, Hy-MT3-A3B took
~20 minutes on a 20k-character scene and returned a polish that had deleted a 285-word dialogue
exchange (now rejected by the guards in scenePolishService).  Qwen did the same job in 526 s with
14 genuine locked-term edits.

Per-pass ENDPOINTS cannot fix this on this machine: the two models are 11.2 GB and 19.7 GB and
WSL is capped at 26 GB (~/.wslconfig memory=26GB), so they cannot both be resident.  The model is
therefore swapped under the same port: this script stops the Hy-MT3 container, brings Qwen up,
runs the polish pass for the given scenes through the app's API, and swaps back — even if a polish
fails (the swap-back is in a finally block).

The app does not need to know: llama-server ignores the model name in the request, so whichever
model is loaded serves it.  Leave the backend running; the polish call can take 10-20 minutes per
scene, which is why the HTTP timeout here is an hour.

.PARAMETER Scenes
Scene ids to polish, e.g.  -Scenes 37,38,41

.PARAMETER ApiBase
Backend API root.  Default http://127.0.0.1:5000/api

.PARAMETER LlamaDir
Directory holding run-server.ps1 (Qwen) and run-server-hymt3.ps1.  Default C:\Users\fhani\ik_llama.cpp

.EXAMPLE
powershell -File scripts/polish-with-general-model.ps1 -Scenes 37,38
#>
param(
  [Parameter(Mandatory = $true)][int[]]$Scenes,
  [string]$ApiBase = "http://127.0.0.1:5000/api",
  [string]$LlamaDir = "C:\Users\fhani\ik_llama.cpp"
)

$ErrorActionPreference = "Stop"

function Wait-LlamaHealthy {
  param([string]$Name, [int]$Tries = 60)
  for ($i = 0; $i -lt $Tries; $i++) {
    Start-Sleep -Seconds 4
    try {
      $h = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 4 -Uri "http://127.0.0.1:8080/health").Content
      if ($h -match '"slots_idle"') {
        Write-Host ("    {0} healthy after ~{1}s" -f $Name, ($i * 4))
        return $true
      }
    } catch { }
    $status = docker ps -a --filter "name=$Name" --format "{{.Status}}"
    if ($status -match "Exited|Created") {
      Write-Host ("    {0} EXITED: {1}" -f $Name, $status)
      return $false
    }
  }
  return $false
}

$qwenScript = Join-Path $LlamaDir "run-server.ps1"
$hymt3Script = Join-Path $LlamaDir "run-server-hymt3.ps1"
foreach ($p in @($qwenScript, $hymt3Script)) {
  if (-not (Test-Path $p)) { throw "missing server script: $p" }
}

Write-Host "[1/4] swapping the model server to the general model (Qwen)..."
docker rm -f llama-hymt3-ik 2>$null | Out-Null
& powershell -NoProfile -File $qwenScript | Out-Host
if (-not (Wait-LlamaHealthy -Name "llama-server")) {
  throw "the Qwen server did not become healthy - run $qwenScript by hand and check docker logs llama-server"
}

try {
  foreach ($id in $Scenes) {
    Write-Host ("[2/4] polishing scene {0} (this can take 10-20 minutes)..." -f $id)
    $started = Get-Date
    try {
      $r = Invoke-RestMethod -Method Post -Uri "$ApiBase/scenes/$id/polish" `
        -ContentType "application/json" -Body "{}" -TimeoutSec 3600
      $secs = [int]((Get-Date) - $started).TotalSeconds
      $final = $r.data.finalText
      $edits = @($r.data.edits).Count
      Write-Host ("    scene {0}: OK in {1}s - finalText {2} chars, {3} edits" -f $id, $secs, $final.Length, $edits)
    } catch {
      $msg = $_.ErrorDetails.Message
      if (-not $msg) { $msg = $_.Exception.Message }
      Write-Host ("    scene {0}: FAILED - {1}" -f $id, $msg)
    }
  }
}
finally {
  Write-Host "[3/4] swapping back to Hy-MT3 (the translator)..."
  docker rm -f llama-server 2>$null | Out-Null
  & powershell -NoProfile -File $hymt3Script | Out-Host
  if (Wait-LlamaHealthy -Name "llama-hymt3-ik") {
    Write-Host "[4/4] Hy-MT3 is back and healthy"
  } else {
    Write-Host "[4/4] WARNING: Hy-MT3 did not come back - run $hymt3Script by hand"
  }
}
