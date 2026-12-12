# Reads the Windows System Media Transport Controls (SMTC) session of the
# media player and streams it as JSON lines on stdout (one object per tick).
#
#   {"type":"state","session":true,"key":"...","title":"...","artist":"...",
#    "album":"...","playing":true,"positionMs":1234,"durationMs":200000,
#    "sampledAt":1700000000000}
#   {"type":"art","key":"...","dataUrl":"data:image/jpeg;base64,..."}
#
# Needs Windows PowerShell 5.1 (built into Windows 10/11). Nothing to install.

param(
    [string]$AppFilter = 'spotify',
    [int]$IntervalMs = 400
)

$ErrorActionPreference = 'Stop'

# The helper only polls; it should never compete with the app or the music.
try {
    [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass =
        [System.Diagnostics.ProcessPriorityClass]::BelowNormal
} catch {}
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$stdout = [Console]::Out

function Emit($object) {
    $stdout.WriteLine(($object | ConvertTo-Json -Compress -Depth 4))
    $stdout.Flush()
}

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($operation, [Type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.Wait(-1) | Out-Null
    $task.Result
}

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$propsType   = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$streamType  = [Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.RandomAccessStreamReference,Windows.Storage.Streams,ContentType=WindowsRuntime]
$dataReaderType = [Windows.Storage.Streams.DataReader,Windows.Storage.Streams,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.IInputStream,Windows.Storage.Streams,ContentType=WindowsRuntime]

$manager = Await ($managerType::RequestAsync()) $managerType

function Get-Session {
    $sessions = @($manager.GetSessions())
    if ($AppFilter) {
        $sessions = @($sessions | Where-Object { $_.SourceAppUserModelId -match $AppFilter })
    } else {
        $current = $manager.GetCurrentSession()
        if ($current) { $sessions = @($current) }
    }
    if ($sessions.Count -eq 0) { return $null }

    # Several matching sessions: prefer one that is playing.
    foreach ($session in $sessions) {
        if ([int]$session.GetPlaybackInfo().PlaybackStatus -eq $STATUS_PLAYING) { return $session }
    }
    return $sessions[0]
}

# The stream comes back from WinRT as a raw COM object that PowerShell's own
# method binder can't match to IInputStream, so the conversions below go
# through reflection (which queries the interface itself) first.
$asStreamForRead = [System.WindowsRuntimeSystemExtensions].Assembly.GetType('System.IO.WindowsRuntimeStreamExtensions').GetMethods() |
    Where-Object { $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1 } |
    Select-Object -First 1

function Get-Thumbnail($properties, [bool]$report) {
    if ($null -eq $properties.Thumbnail) {
        if ($report) { Emit @{ type = 'debug'; message = 'no thumbnail on media properties' } }
        return $null
    }

    $errors = New-Object System.Collections.Generic.List[string]
    $stream = $null

    try {
        $stream = Await ($properties.Thumbnail.OpenReadAsync()) $streamType
    } catch {
        if ($report) { Emit @{ type = 'debug'; message = "thumbnail open failed: $($_.Exception.Message)" } }
        return $null
    }

    $bytes = $null

    # 1) .NET stream through reflection.
    try {
        $netStream = $asStreamForRead.Invoke($null, [object[]]@($stream))
        $memory = New-Object System.IO.MemoryStream
        $netStream.CopyTo($memory)
        $bytes = $memory.ToArray()
    } catch {
        $errors.Add("reflection: $($_.Exception.Message)")
    }

    # 2) WinRT DataReader, constructed through reflection.
    if (-not $bytes -or $bytes.Length -eq 0) {
        try {
            $dataReader = [Activator]::CreateInstance($dataReaderType, [object[]]@($stream))
            $size = 4194304
            try { $size = [uint32]$stream.Size } catch {}
            $loaded = Await ($dataReader.LoadAsync([uint32]$size)) ([uint32])
            $bytes = New-Object byte[] $loaded
            $dataReader.ReadBytes($bytes)
        } catch {
            $errors.Add("datareader: $($_.Exception.Message)")
        }
    }

    # 3) PowerShell's own binder with an explicit cast.
    if (-not $bytes -or $bytes.Length -eq 0) {
        try {
            $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead([Windows.Storage.Streams.IInputStream]$stream)
            $memory = New-Object System.IO.MemoryStream
            $netStream.CopyTo($memory)
            $bytes = $memory.ToArray()
        } catch {
            $errors.Add("cast: $($_.Exception.Message)")
        }
    }

    if (-not $bytes -or $bytes.Length -eq 0) {
        if ($report) { Emit @{ type = 'debug'; message = "thumbnail unavailable (" + ($errors -join ' | ') + ")" } }
        return $null
    }

    $mime = 'image/jpeg'
    try { if ($stream.ContentType) { $mime = [string]$stream.ContentType } } catch {}
    return "data:$mime;base64," + [Convert]::ToBase64String($bytes)
}

# GlobalSystemMediaTransportControlsSessionPlaybackStatus:
# Closed 0, Opened 1, Changing 2, Stopped 3, Playing 4, Paused 5
$STATUS_PLAYING = 4

$epoch = [DateTimeOffset]::new(1970, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
# Artwork is re-read on every tick, not once per track. Players often hand
# over the thumbnail a little late (or replace a placeholder with the real
# cover), so a one-shot fetch would permanently miss it for that track. The
# last payload is kept so an unchanged cover is not re-emitted every tick.
$artKey = $null
$artSignature = $null

# Reading and encoding the cover is the most expensive part of a tick, so it
# is not done on every one. For the first few ticks of a track it is read
# every time (the late or swapped cover case above); after that only now and
# then, which still repairs a missed payload.
$ART_EAGER_TICKS = 8
$ART_RECHECK_TICKS = 12
$artTicksSinceKey = 0
$artTicksSinceFetch = 0

while ($true) {
    $sleepMs = $IntervalMs

    try {
        $session = Get-Session

        if (-not $session) {
            Emit @{ type = 'state'; session = $false }
            $sleepMs = [Math]::Max($IntervalMs, 1000)
        } else {
            $properties = Await ($session.TryGetMediaPropertiesAsync()) $propsType
            $timeline = $session.GetTimelineProperties()
            $status = [int]$session.GetPlaybackInfo().PlaybackStatus
            $playing = ($status -eq $STATUS_PLAYING)
            $now = [DateTimeOffset]::UtcNow

            $startMs = $timeline.StartTime.TotalMilliseconds
            $durationMs = [math]::Max(0, $timeline.EndTime.TotalMilliseconds - $startMs)
            $positionMs = $timeline.Position.TotalMilliseconds - $startMs

            # Position is only refreshed on play/pause/seek; add the time since.
            if ($playing -and $timeline.LastUpdatedTime.Year -gt 2000) {
                $positionMs += ($now - $timeline.LastUpdatedTime).TotalMilliseconds
            }
            $positionMs = [math]::Max(0, $positionMs)
            if ($durationMs -gt 0) { $positionMs = [math]::Min($positionMs, $durationMs) }

            $title = [string]$properties.Title
            $artist = [string]$properties.Artist
            $album = [string]$properties.AlbumTitle

            # The album joins the key so two same-length tracks by one
            # artist cannot collide, and empty fields are dropped rather
            # than left as gaps (a player may report no artist).
            $keyParts = @($artist, $title, $album) | Where-Object { $_ }
            $key = ($keyParts -join [char]124) + "|$([math]::Round($durationMs / 1000))"

            if ($key -ne $artKey) {
                $artKey = $key
                $artSignature = $null
                $artTicksSinceKey = 0
                $artTicksSinceFetch = 0
            }

            # Nothing moves while paused, so the next check can wait a bit.
            if (-not $playing) { $sleepMs = [Math]::Max($IntervalMs, 600) }

            Emit @{
                type       = 'state'
                session    = $true
                app        = $session.SourceAppUserModelId
                key        = $key
                title      = $title
                artist     = $artist
                album      = $album
                playing    = $playing
                positionMs = [math]::Round($positionMs)
                durationMs = [math]::Round($durationMs)
                sampledAt  = [int64]($now - $epoch).TotalMilliseconds
            }

            # The thumbnail is read every tick and re-sent whenever it
            # differs from what was last sent. That keeps the cover correct
            # when a player produces it late or swaps a placeholder for the
            # real image, and repairs it if a payload was ever dropped.
            $artTicksSinceKey++
            $artTicksSinceFetch++

            $readArt = (-not $artSignature) -or
                ($artTicksSinceKey -le $ART_EAGER_TICKS) -or
                ($artTicksSinceFetch -ge $ART_RECHECK_TICKS)

            if ($readArt) {
                $artTicksSinceFetch = 0
                $dataUrl = Get-Thumbnail $properties $false

                if ($dataUrl -and $dataUrl -ne $artSignature) {
                    $artSignature = $dataUrl
                    Emit @{ type = 'debug'; message = "thumbnail ok ($([math]::Round($dataUrl.Length / 1024)) KB)" }
                    Emit @{ type = 'art'; key = $key; dataUrl = $dataUrl }
                }
            }
        }
    } catch {
        Emit @{ type = 'error'; message = $_.Exception.Message }
    }

    Start-Sleep -Milliseconds $sleepMs
}
