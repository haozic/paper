# 使用站点三刊原封面生成 5:4 分享卡。
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$card=[Drawing.Bitmap]::new(600,480)
$graphics=[Drawing.Graphics]::FromImage($card)
try {
    $graphics.Clear([Drawing.ColorTranslator]::FromHtml('#F4F1EB'))
    $graphics.InterpolationMode='HighQualityBicubic'
    $graphics.PixelOffsetMode='HighQuality'
    $keys=@('qs','hqwg','djyj')
    for ($i=0; $i -lt 3; $i++) {
        $path=Join-Path $PSScriptRoot ("../../assets/img/cover_{0}.jpg" -f $keys[$i])
        $cover=[Drawing.Image]::FromFile((Resolve-Path $path).Path)
        try {
            $scale=[Math]::Min(170/$cover.Width,264/$cover.Height)
            $width=[int]($cover.Width*$scale)
            $height=[int]($cover.Height*$scale)
            $rect=[Drawing.Rectangle]::new([int](110+190*$i-$width/2),[int](240-$height/2),$width,$height)
            $graphics.FillRectangle([Drawing.Brushes]::LightGray,$rect.X+2,$rect.Y+3,$width,$height)
            $graphics.DrawImage($cover,$rect)
        } finally { $cover.Dispose() }
    }
    $target=Join-Path $PSScriptRoot '../miniprogram/assets/share/home.jpg'
    $card.Save($target,[Drawing.Imaging.ImageFormat]::Jpeg)
} finally { $graphics.Dispose(); $card.Dispose() }
