# 使用三刊书法刊名生成 5:4 分享卡。
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$card=[Drawing.Bitmap]::new(600,480)
$graphics=[Drawing.Graphics]::FromImage($card)
try {
    $graphics.Clear([Drawing.Color]::White)
    $graphics.InterpolationMode='HighQualityBicubic'
    $graphics.PixelOffsetMode='HighQuality'
    $keys=@('qs','hqwg','djyj')
    for ($i=0; $i -lt 3; $i++) {
        $path=Join-Path $PSScriptRoot ("../miniprogram/assets/share/{0}.jpg" -f $keys[$i])
        $cover=[Drawing.Image]::FromFile((Resolve-Path $path).Path)
        try {
            # 刊名单图原有白边，取字形区域后居中排列。
            $source=switch ($keys[$i]) {
                'qs'   { [Drawing.Rectangle]::new(103,101,395,278) }
                'hqwg' { [Drawing.Rectangle]::new(253,53,88,374) }
                'djyj' { [Drawing.Rectangle]::new(244,54,111,372) }
            }
            $scale=[Math]::Min(174/$source.Width,252/$source.Height)
            $width=[int]($source.Width*$scale)
            $height=[int]($source.Height*$scale)
            $rect=[Drawing.Rectangle]::new([int](122+182*$i-$width/2),[int](240-$height/2),$width,$height)
            $graphics.DrawImage($cover,$rect,$source,[Drawing.GraphicsUnit]::Pixel)
        } finally { $cover.Dispose() }
    }
    $target=Join-Path $PSScriptRoot '../miniprogram/assets/share/home.jpg'
    $card.Save($target,[Drawing.Imaging.ImageFormat]::Jpeg)
} finally { $graphics.Dispose(); $card.Dispose() }
