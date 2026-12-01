"""从网页版的 SVG 符号生成小程序可用的本地 PNG 图标。

仅在改动图标时运行：python 微信小程序/scripts/build_ui_icons.py
需要本机安装 PyMuPDF；生成物直接随小程序发布。
"""
from pathlib import Path
import re

import fitz

ROOT = Path(__file__).resolve().parents[2]
SOURCE = (ROOT / 'index.html').read_text(encoding='utf-8')
DEST = ROOT / '微信小程序' / 'miniprogram' / 'assets' / 'icons'
DEST.mkdir(parents=True, exist_ok=True)

ICONS = {
    'home': 'home',
    'book': 'book',
    'list': 'list',
    'settings': 'sliders',
    'next': 'arrow-right',
    'search': 'search',
    'info': 'info',
    'bookmark': 'bookmark',
    'back': 'arrow-left',
    'up': 'arrow-up',
    'close': 'close',
    'share': 'share',
    'grid': 'grid',
}

for filename, symbol_id in ICONS.items():
    match = re.search(r'<symbol id="i-' + re.escape(symbol_id) + r'"([^>]*)>(.*?)</symbol>', SOURCE, re.S)
    if not match:
        raise SystemExit(f'网页缺少图标：{symbol_id}')
    attrs, body = match.groups()
    for suffix, color in [('gray', '#515764'), ('red', '#a43a38')]:
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" {attrs}>{body}</svg>'
        svg = svg.replace('currentColor', color)
        icon = fitz.open(stream=svg.encode('utf-8'), filetype='svg')
        icon[0].get_pixmap(alpha=True, matrix=fitz.Matrix(2, 2)).save(str(DEST / f'{filename}-{suffix}.png'))

print(f'生成 {len(ICONS) * 2} 个图标到 {DEST}')
