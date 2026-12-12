"""Run with a directory containing the two upstream fonts and their OFL files.

serif.otf https://raw.githubusercontent.com/adobe-fonts/source-han-serif/release/SubsetOTF/CN/SourceHanSerifCN-Regular.otf
serif.txt https://raw.githubusercontent.com/adobe-fonts/source-han-serif/release/LICENSE.txt
kai.ttf https://raw.githubusercontent.com/lxgw/LxgwWenKai/main/fonts/TTF/LXGWWenKai-Regular.ttf
kai.txt https://raw.githubusercontent.com/lxgw/LxgwWenKai/main/OFL.txt

Build with fontTools. --check only needs Python and reports new characters
without making the article update depend on upstream font downloads.
"""
from pathlib import Path
import hashlib, json, sys

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'assets/fonts'
MINI = ROOT / '微信小程序/miniprogram'
SAMPLE = '读书之法，在循序而渐进。'
SOURCES = {
    'serif': ('serif.otf', '3754ea669c530e2473354f8f6d9f79680a44d7e26ec7d00eeabee4a7e0753c5d', 'ZhigengSerif', '思源宋体'),
    'kai': ('kai.ttf', '2d73eea94ad808999d90c0000c239a84a33b09d4bc6ab6c5b8bbf1eda8a7fc8b', 'ZhigengKai', '霞鹜文楷'),
}


def characters():
    chars = set(SAMPLE)
    for path in (ROOT / 'data/reader').glob('*/*.json'):
        data = json.loads(path.read_bytes())
        chars.update(data.get('body') or '')
        chars.update(data.get('article', {}).get('t') or '')
    # GB2312 common characters, punctuation, numbers and Latin.
    for lead in range(0xb0, 0xd8):
        for trail in range(0xa1, 0xff):
            chars.update(bytes([lead, trail]).decode('gb2312', 'ignore'))
    for lo, hi in [(32,127),(0x3000,0x3040),(0xff01,0xff60),(0x2010,0x203c)]:
        chars.update(map(chr, range(lo,hi)))
    return ''.join(sorted(c for c in chars if ord(c)>=32))


def build(src, chars):
    from fontTools import subset
    from fontTools.ttLib import TTFont
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    licenses = []
    for key, (file, digest, family, label) in SOURCES.items():
        path = src / file
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError('Verify upstream version and license before updating '+file)
        licenses.append((src / (key+'.txt')).read_text(encoding='utf-8').strip())
        font = TTFont(path, recalcTimestamp=False)
        options = subset.Options()
        options.name_IDs = [0,1,2,3,4,5,6,13,14]
        options.hinting = False
        sub = subset.Subsetter(options)
        sub.populate(text=chars)
        sub.subset(font)
        for record in font['name'].names:
            if record.nameID in (1,3,4,6):
                record.string = (family if record.nameID==1 else family+'-Regular').encode(record.getEncoding())
        if 'CFF ' in font:
            cff = font['CFF '].cff
            cff.fontNames[0] = family+'-Regular'
            cff[0].FamilyName = family
            cff[0].FullName = family+' Regular'
        font.flavor = 'woff'
        dest = OUT / (key+'.woff')
        font.save(dest)
        font = TTFont(dest)
        cmap = font.getBestCmap()
        (OUT / (key+'-OFL.txt')).write_bytes(('\n'.join(line.rstrip() for line in licenses[-1].splitlines())+'\n').encode())
        missing = [c for c in chars if ord(c)>=0x3400 and ord(c)<=0x9fff and ord(c) not in cmap]
        print(key, dest.stat().st_size, 'bytes, missing Han:', len(missing))
        version = hashlib.sha256(dest.read_bytes()).hexdigest()[:12]
        manifest.append(dict(id=key,name=label,family=family,file=dest.name+'?v='+version,
                             bytes=dest.stat().st_size,size='%.1f MB'%(dest.stat().st_size/1048576)))
        # Real glyph outlines for local previews, without loading either full font.
        from fontTools.pens.svgPathPen import SVGPathPen
        from fontTools.pens.transformPen import TransformPen
        glyphs = font.getGlyphSet()
        pen = SVGPathPen(glyphs)
        em = font['head'].unitsPerEm
        x = 0
        for c in SAMPLE:
            glyph = glyphs[cmap[ord(c)]]
            glyph.draw(TransformPen(pen,(1,0,0,-1,x,em)))
            x += glyph.width
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {x} {em*1.2}"><path fill="#343840" d="{pen.getCommands()}"/></svg>'
        (MINI / 'assets' / (key+'-sample.svg')).write_bytes(svg.encode())
    (OUT / 'charset.txt').write_bytes(chars.encode())
    for file, value in [('reader-fonts',manifest),('font-licenses',licenses)]:
        (MINI / 'data' / (file+'.js')).write_bytes(('module.exports = '+json.dumps(value,ensure_ascii=False)+';\n').encode())


if __name__ == '__main__':
    chars = characters()
    if sys.argv[1:] == ['--check']:
        added = sorted(set(chars)-set((OUT/'charset.txt').read_text(encoding='utf-8')))
        print('New characters using system fallback:',len(added))
        if added:
            print('::notice::Reading font subsets need review for %d new characters'%len(added))
    else:
        build(Path(sys.argv[1]), chars)
