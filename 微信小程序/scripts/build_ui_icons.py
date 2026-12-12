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

# 补齐小程序独有的操作，沿用导航图标的 24 点网格和圆头描边。
EXTRA = {
    'back': '<path d="M15 4.5 7.5 12l7.5 7.5"/>',
    'gear': '<path d="m9.5 4 .7-2h3.6l.7 2 1.7 1 2.1-.4 1.8 3.1-1.4 1.6v2l1.4 1.7-1.8 3.1-2.1-.4-1.7 1-.7 2h-3.6l-.7-2-1.7-1-2.1.4-1.8-3.1 1.4-1.7v-2L3.9 7.8l1.8-3.1 2.1.4z" transform="translate(0 1.4)"/><circle cx="12" cy="12" r="3"/>',
    'protect': '<path d="m12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    'disk': '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 13h18m-5 3h2"/>',
    'bell': '<path d="M5 17h14l-2-4V9a5 5 0 0 0-10 0v4zm5 3a2.5 2.5 0 0 0 4 0"/>',
    'moon': '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.6 8.6 0 1 0 20 14.5z"/>',
}

for filename in dict.fromkeys([*ICONS, *EXTRA]):
    if filename in EXTRA:
        attrs = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'
        body = EXTRA[filename]
    else:
        symbol_id = ICONS[filename]
        match = re.search(r'<symbol id="i-' + re.escape(symbol_id) + r'"([^>]*)>(.*?)</symbol>', SOURCE, re.S)
        if not match:
            raise SystemExit(f'网页缺少图标：{symbol_id}')
        attrs, body = match.groups()
    for suffix, color in [('gray', '#515764'), ('red', '#a43a38')]:
        if suffix == "red" and filename not in ICONS:
            continue
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" {attrs}>{body}</svg>'
        svg = svg.replace('currentColor', color)
        icon = fitz.open(stream=svg.encode('utf-8'), filetype='svg')
        icon[0].get_pixmap(alpha=True, matrix=fitz.Matrix(2, 2)).save(str(DEST / f'{filename}-{suffix}.png'))

print(f'图标已生成到 {DEST}')
