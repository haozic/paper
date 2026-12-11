#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""生成微信小程序包内的数据包。

小程序只收录《求是》《红旗文稿》《党建研究》三刊。本脚本从仓库的权威数据
（data/*/meta.json 与 data/search_index.json）派生两份包内数据：

  data/mini_index.js    三刊标题索引（跨刊检索用），列序 m,y,i,t,u
  data/mini_catalog.js  三刊的年／期／篇数骨架与数据版本

生成物是「快照」：网站内容每天自动更新后，包内快照会落后。
运行时由 utils/net.js 用 ETag 校验线上索引，线上有更新就自动重拉，
包内快照只作为首次启动与离线时的兜底。

用法：
    python scripts/build_mini_data.py            # 生成
    python scripts/build_mini_data.py --check    # 校验磁盘上的产物与当前数据一致
"""
import argparse
import hashlib
import json
import os
import sys

MINI_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # 微信小程序/
APP_ROOT = os.path.join(MINI_ROOT, 'miniprogram')                        # 小程序工程根
REPO_ROOT = os.path.dirname(MINI_ROOT)                                  # 仓库根目录
OUT_DIR = os.path.join(APP_ROOT, 'data')
ROOT = REPO_ROOT                                                       # 权威数据在仓库根的 data/ 下

# 三刊：代号、目录文件、目录里的小节名
MAGAZINES = [
    ('qs', 'data/qs/meta.json', '求是'),
    ('hqwg', 'data/hqwg/meta.json', '红旗文稿'),
    ('djyj', 'data/meta.json', '党建研究'),
]
MAG_ORDER = ['qs', 'hqwg', 'djyj']

INDEX_NAME = 'mini_index.js'
CATALOG_NAME = 'mini_catalog.js'
MODULE_PREFIX = 'module.exports = '


def load_json(path):
    with open(path, encoding='utf-8') as f:
        source = f.read()
    if path.endswith('.js'):
        if not source.startswith(MODULE_PREFIX) or not source.endswith(';'):
            raise ValueError('小程序数据模块格式错误：%s' % path)
        source = source[len(MODULE_PREFIX):-1]
    return json.loads(source)


def write_module(path, obj):
    """写成可被小程序 require 的紧凑 JS 模块。"""
    text = MODULE_PREFIX + json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + ';'
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    return text


def build_index():
    """从线上那份四刊索引里筛出三刊。"""
    full = load_json(os.path.join(ROOT, 'data', 'search_index.json'))
    if full.get('cols') != ['m', 'y', 'i', 't', 'u']:
        raise SystemExit('search_index.json 列序异常：%r' % (full.get('cols'),))
    rows = [r for r in full['rows'] if r and r[0] in MAG_ORDER]
    return {'v': full.get('v', ''), 'cols': list(full['cols']), 'rows': rows}


def build_catalog(metas):
    """三刊的年／期／篇数骨架。"""
    mags = []
    for key, rel, name in MAGAZINES:
        meta = metas[key]
        issues = {}
        for a in meta:
            yk = str(a['y'])
            ik = str(a['i'])
            issues.setdefault(yk, {})
            issues[yk][ik] = issues[yk].get(ik, 0) + 1
        years = []
        issue_total = 0
        for y in sorted(issues.keys(), key=lambda v: -int(v)):
            issue_list = []
            for i in sorted(issues[y].keys(), key=lambda v: -int(v)):
                issue_list.append({'i': int(i), 'n': issues[y][i]})
            issue_total += len(issue_list)
            years.append({'y': int(y), 'issues': issue_list, 'n': sum(
                it['n'] for it in issue_list)})
        mags.append({
            'key': key,
            'name': name,
            'articles': len(meta),
            'latestArticles': [a for a in meta if a['y'] == years[0]['y'] and a['i'] == years[0]['issues'][0]['i']] if years else [],
            # 期数是全部年份的期次总数，不是年份数
            'issues': issue_total,
            'years': years,
        })
    return {'mags': mags}


def main():
    parser = argparse.ArgumentParser(description='生成微信小程序包内数据')
    parser.add_argument('--check', action='store_true', help='只校验，不写盘')
    args = parser.parse_args()

    metas = {}
    for key, rel, _name in MAGAZINES:
        metas[key] = load_json(os.path.join(ROOT, rel))

    index = build_index()
    catalog = build_catalog(metas)

    # 一致性断言：索引里的每一条都要能在对应刊的目录里找到
    index_set = set()
    for row in index['rows']:
        index_set.add((row[0], row[1], row[2], row[3], row[4]))
    for key, _rel, _name in MAGAZINES:
        for a in metas[key]:
            item = (key, a['y'], a['i'], a['t'], a['u'])
            if item not in index_set:
                raise SystemExit('索引里缺少条目：%r' % (item,))

    summary = load_json(os.path.join(ROOT, "data", "archive-summary.json"))
    summary["magazines"] = {key: summary["magazines"][key] for key in MAG_ORDER}
    targets = [
        (os.path.join(OUT_DIR, "mini_summary.js"), summary),
        (os.path.join(OUT_DIR, INDEX_NAME), index),
        (os.path.join(OUT_DIR, CATALOG_NAME), catalog),
    ]

    versions = load_json(os.path.join(ROOT, 'data', 'reader', 'versions.json'))
    for key, rel, _ in MAGAZINES:
        next(m for m in catalog['mags'] if m['key'] == key)['version'] = versions[key]['version']
        year, issue = versions[key]['latest']
        shard = os.path.join(ROOT, os.path.dirname(rel), 'issues', f'{year}-{issue}.json')
        bodies = load_json(shard) if os.path.exists(shard) else {}
        if any(a['u'] not in bodies for a in metas[key] if a['y'] == year and a['i'] == issue and a['h']):
            raise ValueError(f'{key} 最新期正文不完整')
        targets.append((os.path.join(APP_ROOT, 'packs', key, 'snapshot.js'),
                        dict(version=versions[key]['version'], meta=metas[key], bodies=bodies)))

    if args.check:
        bad = 0
        for path, obj in targets:
            if not os.path.exists(path):
                print('  缺失 %s' % os.path.relpath(path, ROOT))
                bad += 1
                continue
            disk = load_json(path)
            if disk != obj:
                print('  不一致 %s' % os.path.relpath(path, ROOT))
                bad += 1
            else:
                print('  一致 %s（%d 字节）' % (os.path.relpath(path, ROOT), os.path.getsize(path)))
        if bad:
            print('包内数据与当前仓库数据不一致，请重新运行 build_mini_data.py')
            return 1
        print('包内数据与当前仓库数据一致')
        return 0

    for path, obj in targets:
        text = write_module(path, obj)
        digest = hashlib.sha256(text.encode('utf-8')).hexdigest()
        print('生成 %s（%d 字节，sha256 %s）' % (
            os.path.relpath(path, ROOT), len(text.encode('utf-8')), digest[:16]))
    print('索引行数：%d（%s）' % (
        len(index['rows']), '、'.join('%s %d' % (k, sum(1 for r in index['rows'] if r[0] == k))
                                      for k in MAG_ORDER)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
