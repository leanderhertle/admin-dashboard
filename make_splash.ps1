# Erzeugt splash.png (Startbildschirm der exe) im Stil des Dashboards. Wird von build.bat aufgerufen,
# falls splash.png fehlt - zum Neu-Erzeugen splash.png einfach löschen.
# Runde Ecken: Pixel außerhalb sind voll transparent. Halbtransparente Kantenpixel gibt es bewusst nicht
# (der Startbildschirm würde sie mit seiner Transparenzfarbe Magenta mischen -> rosa Rand); die Kante wird
# stattdessen gegen einen dunklen Ton geglättet. Der Ladebalken wird nicht ins Bild gemalt, sondern
# von pyi_build.py live im Startbildschirm gezeichnet (unter dem Titel, y = 147).
Add-Type -AssemblyName System.Drawing
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$W, $H, $R = 460, 250, 22
$bmp = New-Object System.Drawing.Bitmap $W, $H, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'; $g.InterpolationMode = 'HighQualityBicubic'

function RoundRect($x, $y, $w, $h, $r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = 2 * $r
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

# Kantenfarbe (dunkel), darauf die abgerundete Karte geglättet zeichnen
$g.Clear([System.Drawing.Color]::FromArgb(255, 14, 15, 30))
$card = RoundRect 0 0 ($W - 1) ($H - 1) $R
$g.SetClip($card)

# Hintergrund: dunkler Verlauf
$rect = New-Object System.Drawing.Rectangle 0, 0, $W, $H
$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(255, 16, 18, 38)), ([System.Drawing.Color]::FromArgb(255, 34, 26, 74)), 35
$g.FillRectangle($bg, $rect)

# weiche Glows (wie die Ambient-Glows im Dashboard)
function Glow($cx, $cy, $r, $col) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddEllipse($cx - $r, $cy - $r, 2 * $r, 2 * $r)
  $pb = New-Object System.Drawing.Drawing2D.PathGradientBrush $path
  $pb.CenterColor = [System.Drawing.Color]::FromArgb(150, $col.R, $col.G, $col.B)
  $pb.SurroundColors = @([System.Drawing.Color]::FromArgb(0, $col.R, $col.G, $col.B))
  $g.FillPath($pb, $path)
}
Glow 70 30 190 ([System.Drawing.Color]::FromArgb(109, 92, 255))
Glow 420 70 170 ([System.Drawing.Color]::FromArgb(24, 197, 181))
Glow 300 270 160 ([System.Drawing.Color]::FromArgb(255, 79, 139))
$g.ResetClip()

# dezenter heller Rand entlang der Rundung
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(80, 255, 255, 255)), 1
$g.DrawPath($pen, (RoundRect 0.5 0.5 ($W - 2) ($H - 2) $R))

# App-Icon
$icon = Join-Path $dir 'app-icon.png'
if (Test-Path $icon) {
  $img = [System.Drawing.Image]::FromFile($icon)
  $g.DrawImage($img, 36, 83, 84, 84)
  $img.Dispose()
}

# Titel (ohne "wird gestartet" - darunter läuft der Ladebalken)
$white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 245, 246, 255))
$f1 = New-Object System.Drawing.Font 'Segoe UI Semibold', 22
$g.DrawString('Admin Dashboard', $f1, $white, 138, 93)
$g.Dispose()

# außerhalb der Rundung (harte Maske, 1 px größer als die geglättete Karte) voll transparent machen
$clear = [System.Drawing.Color]::FromArgb(0, 0, 0, 0)
$R1 = $R + 0.6
foreach ($cy in @($R, ($H - 1 - $R))) {
  foreach ($cx in @($R, ($W - 1 - $R))) {
    for ($dy = 0; $dy -le $R; $dy++) {
      for ($dx = 0; $dx -le $R; $dx++) {
        if ([math]::Sqrt($dx * $dx + $dy * $dy) -gt $R1) {
          $x = if ($cx -eq $R) { $cx - $dx } else { $cx + $dx }
          $y = if ($cy -eq $R) { $cy - $dy } else { $cy + $dy }
          $bmp.SetPixel($x, $y, $clear)
        }
      }
    }
  }
}

$out = Join-Path $dir 'splash.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "splash.png erstellt: $out"
