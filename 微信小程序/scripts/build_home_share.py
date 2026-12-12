"""将桌面原图的标志蒙版打包成 5:4 微信分享卡片。传入原始知更助手.png 路径。"""
import argparse
from pathlib import Path
from PIL import Image, ImageOps

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('logo', type=Path)
args = parser.parse_args()
target = Path(__file__).resolve().parents[1] / 'miniprogram/assets/share/home.jpg'
with Image.open(args.logo) as source:
    # 原图白字红底，绿色通道可以区分标志和背景。保留书页间的细缝。
    w, h = source.size
    mark = source.convert('RGB').crop((w//4, h//6, 3*w//4, 62*h//100))
    mask = mark.getchannel('G').point(lambda g: max(0, min(255, (g-96)*255/152)))
    mask = mask.crop(mask.point(lambda v: 255 if v > 80 else 0).getbbox())
    mask = mask.resize((round(464*mask.width/mask.height),464), Image.Resampling.LANCZOS)
    gradient = Image.linear_gradient('L').resize(mask.size)
    ink = ImageOps.colorize(gradient, '#fa5040', '#b90b27')
    card = Image.new('RGB', (1000, 800), 'white')
    card.paste(ink, ((1000-mask.width)//2, (800-mask.height)//2), mask)
    card.save(target, quality=94, subsampling=0, optimize=True)
