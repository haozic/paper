# Windows 下使用原始知更助手.png 重建分享卡，保留原图文字和渐变。
param([Parameter(Mandatory)][string]$Logo)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$target = Join-Path $PSScriptRoot '../miniprogram/assets/share/home.jpg'
$source = [Drawing.Image]::FromFile((Resolve-Path -LiteralPath $Logo).Path)
try {
    if ($source.Width -ne 1375 -or $source.Height -ne 1375) {
        throw 'Expected the original 1375 x 1375 artwork.'
    }
    # 以白色图文的视觉中心为基准，避开原图四角的白边。
    $crop = [Drawing.Rectangle]::new(32, 149, 1310, 1048)
    $card = [Drawing.Bitmap]::new(1000, 800)
    $graphics = [Drawing.Graphics]::FromImage($card)
    $graphics.InterpolationMode = 'HighQualityBicubic'
    $graphics.PixelOffsetMode = 'HighQuality'
    $graphics.DrawImage($source, [Drawing.Rectangle]::new(0,0,1000,800), $crop, [Drawing.GraphicsUnit]::Pixel)
    $jpeg = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
    $options = [Drawing.Imaging.EncoderParameters]::new(1)
    $options.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality, [long]92)
    $card.Save($target, $jpeg, $options)
} finally {
    foreach ($resource in @($options, $graphics, $card, $source)) {
        if ($resource) { $resource.Dispose() }
    }
}
