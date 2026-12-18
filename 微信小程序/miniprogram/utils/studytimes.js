const ROOT = 'data/studytimes/';
const net = require('./net.js');

function issueDate(year, issue) {
  return year + '-' + String(Math.floor(issue / 100)).padStart(2, '0') + '-' + String(issue % 100).padStart(2, '0');
}
function dayPath(date) {
  if (!/^20\d\d-\d\d-\d\d$/.test(date)) throw new Error('报纸日期无效');
  const part = Math.min(3, Math.ceil(Number(date.slice(-2)) / 10));
  return ROOT + 'issues/' + date.slice(0,7) + '-' + part + '.json';
}
async function day(date) {
  const path = dayPath(date);
  let result = await net.getJSON(path, {maxAgeMs:7 * 86400000});
  if (!result.data[date] && result.fromCache && !result.stale) {
    result = await net.getJSON(path, {forceRefresh:true});
  }
  if (!result.data[date]) throw new Error('本机尚未保存该日报纸，请联网刷新');
  return {...result, data:result.data[date]};
}
function catalog(forceRefresh) {
  return net.getJSON(ROOT + 'catalog.json', {maxAgeMs:300000, forceRefresh});
}
async function read(url) {
  const match = /^https:\/\/paper\.studytimes\.cn\/cntheory\/(\d{4}-\d{2})\/(\d{2})\/content_\d+\.html$/.exec(url);
  if (!match) throw new Error('报纸文章地址无效');
  const result = await day(match[1] + '-' + match[2]);
  const article = result.data.articles.find(item => item.u === url);
  if (!article) throw new Error('本期目录中找不到这篇文章');
  return {data:{article, body:result.data.bodies[url]}, stale:result.stale, neighbors:result.data.articles};
}
async function metadata() {
  const index = (await catalog()).data;
  const years = [...new Set(Object.keys(index.months).map(month => month.slice(0,4)))].sort().reverse();
  const rows = [];
  const results = await Promise.all(years.map(year =>
    net.getJSON(ROOT + 'years/' + year + '.json', {maxAgeMs:300000}).catch(() => null)));
  for (const result of results) if (result) rows.push(...result.data);
  if (results.some(result => !result)) {
    const known = new Set(rows.map(a => a.u));
    const names = net.cachedIssueNames();
    for (const month of Object.keys(index.months)) {
      if (results[years.indexOf(month.slice(0,4))]) continue;
      const paths = new Set(index.months[month].map(item => dayPath(item.date)));
      for (const path of paths) {
        if (!names.has(net.cacheKey(path) + '.json')) continue;
        const saved = net.record(path);
        if (!saved) continue;
        for (const issue of Object.values(saved.data)) {
          for (const article of issue.articles) if (!known.has(article.u)) rows.push(article);
        }
      }
    }
    rows.sort((a,b) => b.y - a.y || b.i - a.i);
    rows.partial = true;
  }
  if (!rows.length) throw new Error('报纸索引暂不可用');
  return rows;
}
module.exports = {issueDate, dayPath, catalog, day, read, metadata};
