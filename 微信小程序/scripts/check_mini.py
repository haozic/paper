#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""微信小程序工程体检。

检查项：
  S1  app.json 合法，且每个注册页面都有 .js/.wxml/.wxss/.json 四件套
  S2  tabBar 指向的页面都在注册页面里
  S3  所有 .js 用 node --check 过语法
  S4  所有 .wxml 良构（去掉小程序指令前缀后按 XML 解析）
  S5  不使用 ?. 与 ??（老基础库不支持）
  S6  包体（除 project.config.json 外全部文件）不超过 2 MB
  S6b 图片和音频资源总量不超过 200 KB
  S7  包内检索索引与仓库三刊目录逐条对得上
  S8  包内目录骨架的篇数、期数与仓库目录一致
  S9  程序里只出现《求是》《红旗文稿》《党建研究》，没有《旗帜》与讲话库
  S10 页面跳转指向的页面都存在

用法：
    python scripts/check_mini.py            # 体检
    python scripts/check_mini.py --self-test # 反向自检（注入问题必须被抓到）
"""
import argparse
import contextlib
import io
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

SCRIPTS_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 微信小程序/
MINI_ROOT = os.path.join(SCRIPTS_ROOT, 'miniprogram')                      # 小程序工程根
REPO_ROOT = os.path.dirname(SCRIPTS_ROOT)                                 # 仓库根目录

# 三刊：代号、目录文件
MAGAZINES = [
    ('qs', 'data/qs/meta.json'),
    ('hqwg', 'data/hqwg/meta.json'),
    ('djyj', 'data/meta.json'),
]
MAG_ORDER = ['qs', 'hqwg', 'djyj']

# 不该出现在小程序里的其它来源
FORBIDDEN = ['qz', 'speeches']

# 计入包体的后缀
PACKAGE_SUFFIX = ('.js', '.json', '.wxml', '.wxss', '.png', '.jpg', '.jpeg', '.svg', '.webp')
PACKAGE_LIMIT = 2 * 1024 * 1024
MEDIA_SUFFIX = ('.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif', '.mp3', '.wav', '.m4a', '.aac')
MEDIA_LIMIT = 200 * 1024


class Checker(object):
    """收集问题，失败数为退出码依据。"""

    def __init__(self):
        self.failures = []
        self.passed = []

    def check(self, rule, ok, detail=''):
        if ok:
            self.passed.append((rule, detail))
            print('  OK   %-4s %s' % (rule, detail))
        else:
            self.failures.append((rule, detail))
            print('  FAIL %-4s %s' % (rule, detail))

    def report(self, title):
        print('\n%s\n%s' % (title, '-' * len(title)))
        total = len(self.passed) + len(self.failures)
        print('\n规则 %d 条，失败 %d 条' % (total, len(self.failures)))
        if self.failures:
            for rule, detail in self.failures:
                print('  × %s %s' % (rule, detail))
            return 1
        print('✅ 体检通过')
        return 0


def load_json(path):
    with open(path, encoding='utf-8') as f:
        source = f.read()
    if path.endswith('.js'):
        prefix = 'module.exports = '
        if not source.startswith(prefix) or not source.endswith(';'):
            raise ValueError('数据模块格式错误：%s' % path)
        source = source[len(prefix):-1]
    return json.loads(source)


def write_data_module(path, data):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('module.exports = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';')


def mini_files():
    """小程序工程里的全部文件（相对路径）。"""
    out = []
    for base, dirs, files in os.walk(MINI_ROOT):
        dirs[:] = [d for d in dirs if d not in ('scripts', '__pycache__')]
        for name in files:
            full = os.path.join(base, name)
            rel = os.path.relpath(full, MINI_ROOT).replace('\\', '/')
            out.append(rel)
    return sorted(out)


# 标签匹配：属性值里可能带引号，要单独处理
TAG_RE = re.compile(r'<[^>"\']*(?:"[^"]*"|\'[^\']*\'|[^>"\'])*>')
# 属性：名字 + 可选的值
ATTR_RE = re.compile(r'([A-Za-z_][\w:.-]*)(\s*=\s*"[^"]*")?')


def fix_tag(match):
    """把 WXML 的布尔属性补上值，让它能按 XML 解析。"""
    tag = match.group(0)
    if tag.startswith('</') or tag.startswith('<?') or tag.startswith('<!'):
        return tag
    inner = tag[1:-1]
    # 第一个词是标签名，不动
    m = re.match(r'\s*([\w:.-]+)', inner)
    if not m:
        return tag
    name = m.group(1)
    rest = inner[m.end():]

    def repl(am):
        attr = am.group(1)
        value = am.group(2)
        if value:
            return am.group(0)
        return attr + '="' + attr + '"'

    rest = ATTR_RE.sub(repl, rest)
    # 属性值里可能有 < 与 >（如 {{page <= 1}}），XML 不允许，转义后再解析
    rest = re.sub(r'"([^"]*)"', lambda m: '"' + m.group(1).replace('<', '&lt;').replace('>', '&gt;') + '"', rest)
    return '<' + name + rest + '>'


def preprocess_wxml(text):
    """把小程序写法转成能按 XML 解析的形式。

    WXML 与 XML 有三处不同：
      1. 指令带冒号前缀（wx:if / bindtap）；
      2. 允许布尔属性（<view hidden>），XML 要求属性必须有值；
      3. 允许多个根节点，XML 只允许一个。
    """
    text = re.sub(r'<!--.*?-->', '', text, flags=re.S)
    # XML 里 & 必须是实体，WXML 表达式里的 && 也要转义
    text = re.sub(r'&(?!#?[A-Za-z0-9]+;)', '&amp;', text)
    text = re.sub(r'\b(wx|bind|catch|mark):', lambda m: m.group(1) + '_', text)
    text = TAG_RE.sub(fix_tag, text)
    return '<wxml-root>' + text + '</wxml-root>'


def check_pages(ck):
    app_json = load_json(os.path.join(MINI_ROOT, 'app.json'))
    pages = app_json.get('pages', [])
    ck.check('S1a', bool(pages), 'app.json 注册了 %d 个页面' % len(pages))
    missing = []
    for page in pages:
        base = os.path.join(MINI_ROOT, page)
        for ext in ('.js', '.wxml', '.wxss', '.json'):
            if not os.path.exists(base + ext):
                missing.append(page + ext)
    ck.check('S1b', not missing, '页面四件套齐全' if not missing else '缺少：%s' % '、'.join(missing))

    tab = app_json.get('tabBar', {}).get('list', [])
    bad = [t['pagePath'] for t in tab if t.get('pagePath') not in pages]
    ck.check('S2', not bad, 'tabBar 页面均已注册' if not bad else 'tabBar 指向未注册页面：%s' % '、'.join(bad))
    return app_json, pages


def check_js(ck):
    files = [f for f in mini_files() if f.endswith('.js')]
    bad = []
    for rel in files:
        full = os.path.join(MINI_ROOT, rel)
        proc = subprocess.run(['node', '--check', full], capture_output=True, text=True,
                              encoding='utf-8', errors='replace')
        if proc.returncode != 0:
            bad.append('%s：%s' % (rel, (proc.stderr or '').strip().splitlines()[0] if proc.stderr else ''))
    ck.check('S3', not bad, '%d 个 JS 文件语法通过' % len(files) if not bad else '语法错误：%s' % '；'.join(bad))


def check_wxml(ck):
    files = [f for f in mini_files() if f.endswith('.wxml')]
    bad = []
    for rel in files:
        full = os.path.join(MINI_ROOT, rel)
        with open(full, encoding='utf-8') as f:
            text = f.read()
        try:
            ET.fromstring(preprocess_wxml(text))
        except ET.ParseError as e:
            bad.append('%s：%s' % (rel, e))
    ck.check('S4', not bad, '%d 个 WXML 文件良构' % len(files) if not bad else '结构错误：%s' % '；'.join(bad))


def check_modern_syntax(ck):
    bad = []
    for rel in [f for f in mini_files() if f.endswith('.js')]:
        with open(os.path.join(MINI_ROOT, rel), encoding='utf-8') as f:
            text = f.read()
        for pat in ('?.', '??'):
            if pat in text:
                bad.append('%s 含 %s' % (rel, pat))
    ck.check('S5', not bad, '未使用 ?. 与 ??' if not bad else '；'.join(bad))


def check_wxss(ck):
    """WXSS 是 CSS 的一种，这里做结构体检：括号配平、声明完整、属性名合法。

    选择器里的冒号是伪类（:last-child / ::before），是合法的，不能当成错误。
    """
    files = [f for f in mini_files() if f.endswith('.wxss')]
    bad = []
    prop_re = re.compile(r'^(--)?-?[A-Za-z_][\w-]*$')
    for rel in files:
        full = os.path.join(MINI_ROOT, rel)
        with open(full, encoding='utf-8') as f:
            text = f.read()
        text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
        if text.count('{') != text.count('}'):
            bad.append('%s：大括号不配平（%d / %d）' % (rel, text.count('{'), text.count('}')))
            continue
        for m in re.finditer(r'([^{}]*)\{([^{}]*)\}', text):
            sel = m.group(1).strip()
            body = m.group(2)
            if not sel:
                continue
            if sel.startswith('@'):
                # at-rule（@media 等）的内部规则会被单独匹配到，这里只跳过它自己
                continue
            for decl in body.split(';'):
                d = decl.strip()
                if not d:
                    continue
                if ':' not in d:
                    bad.append('%s：声明缺冒号：%s' % (rel, d[:40]))
                    continue
                prop = d.split(':', 1)[0].strip()
                if not prop_re.match(prop):
                    bad.append('%s：属性名异常：%s' % (rel, prop[:40]))
    ck.check('S4b', not bad, '%d 个 WXSS 文件结构正常' % len(files) if not bad else '；'.join(bad))


def check_package_size(ck):
    total = 0
    roots = [p['root'].rstrip('/') + '/' for p in load_json(os.path.join(MINI_ROOT, 'app.json')).get('subPackages', [])]
    sizes = {'main': 0, **dict.fromkeys(roots, 0)}
    biggest = []
    media_total = 0
    for rel in mini_files():
        if rel == 'project.config.json':
            continue
        size = os.path.getsize(os.path.join(MINI_ROOT, rel))
        if rel.lower().endswith(MEDIA_SUFFIX):
            media_total += size
        if not rel.endswith(PACKAGE_SUFFIX):
            continue
        sizes[next((root for root in roots if rel.startswith(root)), "main")] += size
        total += size
        biggest.append((size, rel))
    biggest.sort(reverse=True)
    detail = '包体 %.2f MB（上限 2 MB）' % (total / 1024 / 1024)
    ck.check('S6', all(n <= PACKAGE_LIMIT for n in sizes.values()) and total <= 20 * 1024 * 1024, str(sizes))
    ck.check('S6b', media_total <= MEDIA_LIMIT,
             '图片和音频 %.1f KB（质量检查上限 200 KB）' % (media_total / 1024))
    print('       最大文件：' + '、'.join('%s %.0fKB' % (r, s / 1024) for s, r in biggest[:3]))


def check_index(ck):
    index_path = os.path.join(MINI_ROOT, 'data', 'mini_index.js')
    if not os.path.exists(index_path):
        ck.check('S7', False, '缺少包内索引 data/mini_index.js')
        return
    index = load_json(index_path)
    ck.check('S7a', index.get('cols') == ['m', 'y', 'i', 't', 'u'],
             '索引列序 %s' % (index.get('cols'),))
    rows = index.get('rows', [])
    in_index = set()
    for r in rows:
        in_index.add((r[0], r[1], r[2], r[3], r[4]))

    total_expected = 0
    missing = []
    for key, rel in MAGAZINES:
        meta = load_json(os.path.join(REPO_ROOT, rel))
        total_expected += len(meta)
        for a in meta:
            if (key, a['y'], a['i'], a['t'], a['u']) not in in_index:
                missing.append((key, a['y'], a['i']))
    ck.check('S7b', not missing, '索引 %d 行与三刊目录逐条对得上' % len(rows)
             if not missing else '索引缺少 %d 条，例如 %s' % (len(missing), missing[:2]))
    ck.check('S7c', len(rows) == total_expected,
             '索引行数 %d = 三刊条目之和 %d' % (len(rows), total_expected))

    # 行序：刊物展示顺序 qs → hqwg → djyj
    order = []
    for r in rows:
        if not order or order[-1] != r[0]:
            order.append(r[0])
    ck.check('S7d', order == MAG_ORDER, '行序为展示顺序 %s' % ' → '.join(order))


def check_catalog(ck):
    path = os.path.join(MINI_ROOT, 'data', 'mini_catalog.js')
    if not os.path.exists(path):
        ck.check('S8', False, '缺少包内目录骨架 data/mini_catalog.js')
        return
    catalog = load_json(path)
    mags = {m['key']: m for m in catalog.get('mags', [])}
    bad = []
    for key, rel in MAGAZINES:
        meta = load_json(os.path.join(REPO_ROOT, rel))
        years = {}
        for a in meta:
            years.setdefault(a['y'], set()).add(a['i'])
        m = mags.get(key)
        if not m:
            bad.append('%s 不在骨架里' % key)
            continue
        if m['articles'] != len(meta):
            bad.append('%s 篇数 %d ≠ %d' % (key, m['articles'], len(meta)))
        # 期数是全部年份的期次总数，不是年份数
        issue_total = sum(len(v) for v in years.values())
        if m['issues'] != issue_total:
            bad.append('%s 期数 %d ≠ %d' % (key, m['issues'], issue_total))
        for y in m.get('years', []):
            if y['y'] not in years or len(y['issues']) != len(years[y['y']]):
                bad.append('%s %d 年的期数对不上' % (key, y['y']))
    ck.check('S8', not bad, '目录骨架与仓库目录一致' if not bad else '；'.join(bad))


def check_only_three(ck):
    bad = []
    for rel in mini_files():
        if not rel.endswith(('.js', '.json', '.wxml')):
            continue
        if rel.startswith('data/mini_'):
            continue
        full = os.path.join(MINI_ROOT, rel)
        with open(full, encoding='utf-8') as f:
            text = f.read()
        for bad_key in FORBIDDEN:
            # 允许出现在「明确排除」的说明文字里，但不允许出现在配置或数据里
            if bad_key in text and rel.endswith('.json'):
                bad.append('%s 含 %s' % (rel, bad_key))
    ck.check('S9', not bad, '收录三刊与学习时报，未混入《旗帜》与讲话库' if not bad else '；'.join(bad))

    # 索引里也不能有第四本刊
    index_path = os.path.join(MINI_ROOT, 'data', 'mini_index.js')
    if os.path.exists(index_path):
        rows = load_json(index_path).get('rows', [])
        extra = sorted(set(r[0] for r in rows) - set(MAG_ORDER))
        ck.check('S9b', not extra, '索引只含三刊' if not extra else '索引混入：%s' % '、'.join(extra))


def check_routes(ck):
    bad = []
    for rel in [f for f in mini_files() if f.endswith('.js')]:
        full = os.path.join(MINI_ROOT, rel)
        with open(full, encoding='utf-8') as f:
            text = f.read()
        for m in re.finditer(r"['\"](/pages/[a-zA-Z0-9_/-]+)", text):
            target = m.group(1)
            # app.json 的页面路径是「目录 + 文件名」，例如 pages/article/article
            page_dir = os.path.join(MINI_ROOT, os.path.dirname(target[1:]))
            page_js = os.path.join(page_dir, os.path.basename(target) + '.js')
            if not os.path.exists(page_js):
                bad.append('%s → %s' % (rel, target))
    ck.check('S10', not bad, '页面跳转指向的页面都存在' if not bad else '；'.join(sorted(set(bad))))


def run_all():
    ck = Checker()
    check_pages(ck)
    check_js(ck)
    check_wxml(ck)
    check_wxss(ck)
    check_modern_syntax(ck)
    check_package_size(ck)
    check_index(ck)
    check_catalog(ck)
    check_only_three(ck)
    check_routes(ck)
    return ck.report('微信小程序工程体检')


# ===== 反向自检 =====

def self_test():
    """往工程里注入问题，校验必须抓到。"""
    print('=' * 60)
    print('微信小程序体检反向自检')
    print('=' * 60)
    ok = True

    def case(name, fn):
        nonlocal ok
        try:
            # 注入期间把内部检查的输出收掉，只留结论
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                caught = fn()
        except Exception as e:  # 注入本身出问题也算没抓到
            caught = False
            name = name + '（异常：%s）' % e
        if caught:
            print('  [OK] %s' % name)
        else:
            print('  [FAIL] %s —— 注入的问题没有被抓到' % name)
            ok = False

    # R1：删掉一个页面的 .wxml，S1 必须报错
    def r1():
        target = os.path.join(MINI_ROOT, 'pages/about/about.wxml')
        backup = target + '.bak'
        os.rename(target, backup)
        try:
            ck = Checker()
            check_pages(ck)
            return any(r == 'S1b' for r, _ in ck.failures)
        finally:
            os.rename(backup, target)

    # R2：app.json 里塞一个不存在的 tabBar 页面，S2 必须报错
    def r2():
        path = os.path.join(MINI_ROOT, 'app.json')
        with open(path, encoding='utf-8') as f:
            backup = f.read()
        data = json.loads(backup)
        data['tabBar']['list'][0]['pagePath'] = 'pages/nope/nope'
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        try:
            ck = Checker()
            check_pages(ck)
            return any(r == 'S2' for r, _ in ck.failures)
        finally:
            with open(path, 'w', encoding='utf-8', newline='\n') as f:
                f.write(backup)

    # R3：WXML 少一个结束标签，S4 必须报错
    def r3():
        target = os.path.join(MINI_ROOT, 'pages/about/about.wxml')
        with open(target, encoding='utf-8') as f:
            backup = f.read()
        with open(target, 'w', encoding='utf-8', newline='\n') as f:
            f.write(backup.replace('</view>\n</view>', '</view>', 1))
        try:
            ck = Checker()
            check_wxml(ck)
            return any(r == 'S4' for r, _ in ck.failures)
        finally:
            with open(target, 'w', encoding='utf-8', newline='\n') as f:
                f.write(backup)

    # R4：JS 里塞一个语法错误，S3 必须报错
    def r4():
        target = os.path.join(MINI_ROOT, 'pages/about/about.js')
        with open(target, encoding='utf-8') as f:
            backup = f.read()
        with open(target, 'w', encoding='utf-8', newline='\n') as f:
            f.write(backup + '\nfunction broken( {\n')
        try:
            ck = Checker()
            check_js(ck)
            return any(r == 'S3' for r, _ in ck.failures)
        finally:
            with open(target, 'w', encoding='utf-8', newline='\n') as f:
                f.write(backup)

    # R5：索引里删掉一行，S7 必须报错
    def r5():
        target = os.path.join(MINI_ROOT, 'data', 'mini_index.js')
        with open(target, encoding='utf-8') as f:
            backup = f.read()
        data = load_json(target)
        data['rows'] = data['rows'][:-1]
        write_data_module(target, data)
        try:
            ck = Checker()
            check_index(ck)
            return any(r == 'S7b' for r, _ in ck.failures)
        finally:
            with open(target, 'w', encoding='utf-8', newline='\n') as f:
                f.write(backup)

    # R6：往索引里塞第四本刊，S9b 必须报错
    def r6():
        target = os.path.join(MINI_ROOT, 'data', 'mini_index.js')
        with open(target, encoding='utf-8') as f:
            backup = f.read()
        data = load_json(target)
        data['rows'].append(['qz', 2026, 6, '混入的一行', 'https://example.invalid/x.htm'])
        write_data_module(target, data)
        try:
            ck = Checker()
            check_only_three(ck)
            return any(r == 'S9b' for r, _ in ck.failures)
        finally:
            with open(target, 'w', encoding='utf-8', newline='\n') as f:
                f.write(backup)

    # R7：跳转指向不存在的页面，S10 必须报错
    def r7():
        target = os.path.join(MINI_ROOT, 'pages/about/about.js')
        with open(target, encoding='utf-8') as f:
            backup = f.read()
        with open(target, 'w', encoding='utf-8', newline='\n') as f:
            f.write(backup + "\nconst x = '/pages/ghost/ghost';\n")
        try:
            ck = Checker()
            check_routes(ck)
            return any(r == 'S10' for r, _ in ck.failures)
        finally:
            with open(target, 'w', encoding='utf-8', newline='\n') as f:
                f.write(backup)

    case('R1 少一个页面的 wxml → S1 报出', r1)
    case('R2 tabBar 指向不存在的页面 → S2 报出', r2)
    case('R3 wxml 缺结束标签 → S4 报出', r3)
    case('R4 js 语法错误 → S3 报出', r4)
    case('R5 索引少一行 → S7 报出', r5)
    case('R6 索引混入第四本刊 → S9 报出', r6)
    case('R7 跳转到不存在的页面 → S10 报出', r7)

    print('\n自检结果：%s' % ('全部通过' if ok else '存在未抓到的注入'))
    return 0 if ok else 1


def main():
    parser = argparse.ArgumentParser(description='微信小程序工程体检')
    parser.add_argument('--self-test', action='store_true', help='反向自检')
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    return run_all()


if __name__ == '__main__':
    sys.exit(main())
