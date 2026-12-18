"""Archive Study Times HTML editions from the publisher's monthly calendars."""
import concurrent.futures
import datetime as dt
import json
from pathlib import Path
import re
import threading
import time
from urllib.parse import urljoin
from io import BytesIO
from PIL import Image

import requests
from lxml import html

ROOT = Path(__file__).resolve().parents[1] / "data" / "studytimes"
BASE = "https://paper.studytimes.cn/cntheory/"
local = threading.local()


def fetch(url, optional=False):
    if not url.startswith(BASE) or not url.endswith((".html", "/nav.json")):
        raise ValueError(f"Unexpected source: {url}")
    if not hasattr(local, "session"):
        local.session = requests.Session()
    for attempt in range(4):
        try:
            res = local.session.get(url, timeout=(10, 30), allow_redirects=False)
            if optional and res.status_code == 404:
                return None
            if res.status_code != 200:
                raise ValueError(f"{res.status_code} {url}")
            return res.content.decode("utf-8-sig", errors="strict")
        except (requests.RequestException, ValueError):
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(path)


def calendar(month):
    raw = fetch(BASE + month + "/nav.json", optional=True)
    if raw is None:
        return []
    dates = set()
    for link in json.loads(raw):
        if isinstance(link, str):
            match = re.search(r"(\d{4}-\d{2})/(\d{2})/node_1\.html$", link)
            if match and match[1] == month:
                dates.add(match[1] + "-" + match[2])
    return sorted(dates, reverse=True)


def text(tree, xpath):
    return " ".join(" ".join(tree.xpath(xpath)).split())


def article(url, title, section, date):
    tree = html.fromstring(fetch(url))
    main = tree.xpath('//*[@id="news_content"]')
    if not main:
        raise ValueError(f"Missing article container: {url}")
    main = main[0]
    nodes = main.xpath('.//cms-content | .//founder-content')
    if not nodes:
        nodes = main.xpath('.//*[@id="content"]')
    if not nodes:
        raise ValueError(f"Missing body container: {url}")
    body = nodes[0]
    for image in body.xpath(".//img[@src]"):
        src = urljoin(url, image.get("src"))
        if src.startswith("https://paper.studytimes.cn/") and ".pdf" not in src.lower():
            image.tail = f"\n![插图]({src})\n" + (image.tail or "")
    # Older editions use a single paragraph with line breaks.
    for el in body.iterdescendants():
        if el.tag in ("br", "p", "div", "h2", "h3"):
            el.text = "\n" + (el.text or "")
            el.tail = "\n" + (el.tail or "")
    lines = [" ".join(line.split()) for line in body.text_content().splitlines() if line.strip()]
    title = text(main, "./h1//text()") or title
    author = text(main, '(.//p[@class="datesource"])[1]//text()').split("字数")[0].strip(" □：:")
    row = dict(t=title, u=url, s=section, a=author, y=int(date[:4]), i=int(date[5:].replace("-", "")), h=bool(lines))
    for key, cls in [("intro", "headline"), ("subtitle", "subtitle")]:
        value = text(main, f'./h3[@class="{cls}"]//text()')
        if value:
            row[key] = value
    return row, "\n\n".join(lines)


def archive(date):
    directory = BASE + date[:7] + "/" + date[8:] + "/"
    front = html.fromstring(fetch(directory + "node_1.html"))
    pages = {}
    for a in front.xpath("//a[@href]"):
        link = urljoin(directory, a.get("href"))
        label = a.text_content().strip()
        if re.fullmatch(re.escape(directory) + r"node_\d+\.html", link) and "版" in label and re.search(r"\d", label):
            pages[link] = label
    if not pages:
        raise ValueError(f"No pages: {date}")
    rows, bodies = [], {}
    for url, section in pages.items():
        page = front if url.endswith("/node_1.html") else html.fromstring(fetch(url))
        for a in page.xpath("//a[@href]"):
            link = urljoin(directory, a.get("href"))
            if not re.fullmatch(re.escape(directory) + r"content_\d+\.html", link) or link in bodies:
                continue
            row, body = article(link, a.text_content().strip(), section, date)
            rows.append(row)
            bodies[link] = body
    if not rows:
        raise ValueError(f"No articles: {date}")
    return dict(date=date, pages=list(pages.values()), articles=rows, bodies=bodies)


def bundle_key(date):
    return date[:7] + "-" + str(min(3, (int(date[8:]) + 9) // 10))


def update_cover(date):
    directory = BASE + date[:7] + "/" + date[8:] + "/"
    front = html.fromstring(fetch(directory + "node_1.html"))
    url = urljoin(directory, front.xpath('//img[@id="mapimage"]/@src')[0])
    if not url.startswith("https://paper.studytimes.cn/") or not re.search(r"\.(png|jpe?g)$", url, re.I):
        raise ValueError("Unexpected cover image URL")
    response = requests.get(url, timeout=30, allow_redirects=False)
    if response.status_code != 200:
        raise ValueError("Missing cover image")
    image = Image.open(BytesIO(response.content)).convert("RGB")
    image.thumbnail((640, 960))
    image.save(ROOT / "cover.jpg", quality=85, optimize=True)


def normalize_edition(obj):
    # The publisher sometimes lists an identical full article on both continuation pages.
    unique = {}
    rows = []
    bodies = {}
    for row in obj["articles"]:
        body = obj["bodies"][row["u"]].strip()
        if not row["t"] or row["t"].lower() == "404 not found":
            if not body:
                continue
            row["t"] = row["s"].split("：")[-1] + "（图片）"
        key = (row["t"], body)
        if body and key in unique:
            previous = unique[key]
            if previous["s"] != row["s"]:
                previous.setdefault("also", []).append(row["s"])
            continue
        unique[key] = row
        rows.append(row)
        bodies[row["u"]] = body
    return {**obj, "articles": rows, "bodies": bodies}


def publish(days):
    months_data = {}
    bundles = {}
    years = {}
    for date in sorted(days, reverse=True):
        obj = normalize_edition(days[date])
        rows = obj["articles"]
        if not rows or len(rows) != len(obj["bodies"]) or not any(a["h"] for a in rows):
            raise ValueError(f"Invalid edition {date}")
        for a in rows:
            if not a["u"].startswith(BASE + date[:7] + "/" + date[8:] + "/content_") or not a["t"]:
                raise ValueError(f"Invalid article {date} {a}")
            if bool(obj["bodies"][a["u"]]) != a["h"]:
                raise ValueError(f"Invalid body {a['u']}")
        bundles.setdefault(bundle_key(date), {})[date] = obj
        months_data.setdefault(date[:7], []).append(dict(date=date, count=len(rows), pages=len(obj["pages"])))
        years.setdefault(date[:4], []).extend(rows)
    for key, bundle in bundles.items():
        save(ROOT / "issues" / (key + ".json"), bundle)
    for year, rows in years.items():
        save(ROOT / "years" / (year + ".json"), rows)
    catalog = ROOT / "catalog.json"
    previous = json.loads(catalog.read_text(encoding="utf-8")) if catalog.exists() else {}
    latest = max(days)
    updated = previous.get("updatedAt") if previous.get("months", {}).get(latest[:7], [{}])[0].get("date") == latest else None
    updated = updated or dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    save(catalog, dict(months=months_data, articles=sum(map(len, years.values())), issues=len(days), updatedAt=updated))


def main():
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat()
    days = {}
    for path in (ROOT / "issues").glob("*.json"):
        days.update(json.loads(path.read_bytes()))
    months = [f"{y}-{m:02}" for y in range(2020, int(today[:4])+1) for m in range(1, 13)
              if f"{y}-{m:02}" <= today[:7]]
    if days:
        # Catch up after an interruption even when the previous update was months ago.
        start = max(0, months.index(max(days)[:7]) - 1)
        months = months[start:]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        dates = sorted({d for group in pool.map(calendar, months) for d in group if d <= today}, reverse=True)
        if not dates or dates[0][:7] < months[max(0, len(months) - 2)]:
            raise ValueError("Missing current publisher calendar")
        pending = [d for d in dates if d not in days]
        print(f"{len(dates)} dates, {len(pending)} new editions")
        if not pending:
            return
        for obj in pool.map(archive, pending):
            days[obj["date"]] = obj
    update_cover(max(days))
    publish(days)


if __name__ == "__main__":
    main()
