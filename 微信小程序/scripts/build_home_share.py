"""生成知更助手首页的 5:4 静态微信转发卡片，避免使用个人阅读记录截图。"""
from pathlib import Path
import fitz

target = Path(__file__).resolve().parents[1] / 'miniprogram/assets/share/home.jpg'
doc = fitz.open()
page = doc.new_page(width=500, height=400)
ink = (0.13, 0.15, 0.18)
accent = (0.65, 0.20, 0.19)
for sign in [-1, 1]:
    def point(x, y):
        return fitz.Point(250 + sign*x, y)
    page.draw_bezier(point(0, 209), point(22, 195), point(44, 196), point(69, 196),
                     color=accent, width=4, lineCap=1)
    page.draw_line(point(69, 196), point(69, 121), color=accent, width=4, lineCap=1)
    shape = page.new_shape()
    shape.draw_bezier(point(3, 195), point(15, 186), point(33, 184), point(58, 184))
    shape.draw_line(point(58, 184), point(58, 106))
    shape.draw_bezier(point(58, 106), point(33, 106), point(15, 110), point(3, 121))
    shape.finish(color=None, fill=accent)
    shape.commit()
page.draw_polyline([(282,107),(296,104),(296,145),(289,139),(282,146)],fill=(1,.89,.72),color=None,closePath=True)
for i, glyph in enumerate('知更助手'):
    page.insert_text((157 + i*48, 286), glyph, fontname='china-s', fontsize=42,
                     color=ink, render_mode=2, border_width=.017)
page.get_pixmap(matrix=fitz.Matrix(2,2)).save(str(target), jpg_quality=91)
