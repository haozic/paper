const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { articleId } = require('../微信小程序/miniprogram/utils/article-id');
const root = path.resolve(__dirname, '..', 'data');
const output = path.join(root, 'reader');
const versions = {};
const versionFile = path.join(output,'versions.json');
const previous = fs.existsSync(versionFile) ? JSON.parse(fs.readFileSync(versionFile)) : {};
const collectedAt = new Date().toISOString();
function save(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.writeFileSync(file, text);
}
for (const mag of ['qs', 'hqwg', 'djyj']) {
  const source = mag === 'djyj' ? root : path.join(root, mag);
  const dir = path.join(output, mag);
  fs.mkdirSync(dir, { recursive: true });
  const meta = JSON.parse(fs.readFileSync(path.join(source, 'meta.json')));
  const shards = new Map();
  const ids = new Set();
  const digest = crypto.createHash('sha256');
  const latest = meta.reduce((a,b) => b.y > a.y || b.y === a.y && b.i > a.i ? b : a);
  for (const article of meta) {
    const id = articleId(article.u);
    if (ids.has(id)) throw new Error('Duplicate article ID: ' + article.u);
    ids.add(id);
    const issue = article.y + '-' + article.i;
    let body = '';
    if (article.h) {
      if (!shards.has(issue)) shards.set(issue, JSON.parse(fs.readFileSync(path.join(source, 'issues', issue + '.json'))));
      body = shards.get(issue)[article.u];
      if (!body) throw new Error('Missing body: ' + article.u);
    }
    const text = JSON.stringify({ article, body });
    digest.update(text);
    save(path.join(dir, id + '.json'), text);
  }
  for (const file of fs.readdirSync(dir)) {
    if (/^[a-f0-9]{8}\.json$/.test(file) && !ids.has(file.slice(0,-5))) fs.unlinkSync(path.join(dir,file));
  }
  const cover = fs.readFileSync(path.join(root,'..','assets','img','cover_'+mag+'.jpg'));
  const prior = previous[mag];
  const unchanged = prior && prior.latest[0] === latest.y && prior.latest[1] === latest.i;
  versions[mag] = { latest: [latest.y, latest.i], updatedAt:unchanged ? prior.updatedAt : collectedAt,
    version: digest.digest('hex').slice(0,16),
    cover:crypto.createHash('sha256').update(cover).digest('hex').slice(0,16) };
}
save(versionFile, JSON.stringify(versions));
