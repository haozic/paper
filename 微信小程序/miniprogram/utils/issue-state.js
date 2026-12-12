const KEY = 'reader_issue_state';
function state() { return wx.getStorageSync(KEY) || {}; }
function serial(year, issue) { return year * 100 + Number(issue); }
function update(versions) {
  const saved = state();
  const badges = {};
  for (const mag of Object.keys(versions)) {
    const { latest, version } = versions[mag];
    const number = serial(latest[0], latest[1]);
    const seen = saved[mag] ? saved[mag].seen : number;
    const previous = saved[mag];
    const changedAt = previous && previous.version === version ? previous.changedAt || 0 : Date.now();
    saved[mag] = { number, seen, version, changedAt, cover:versions[mag].cover || '' };
    badges[mag] = number > seen;
  }
  wx.setStorageSync(KEY, saved);
  return badges;
}
function visit(mag, year, issue) {
  const saved = state();
  const entry = saved[mag];
  if (entry && serial(year, issue) === entry.number && entry.seen < entry.number) {
    entry.seen = entry.number;
    wx.setStorageSync(KEY, saved);
  }
}
function revision(path) {
  const match = /^data\/(?:reader\/)?(?:(qs|hqwg|djyj)\/)?(?:meta\.json|issues\/\d+-\d+\.json|[0-9a-f]{8}\.json)$/.exec(path);
  return match && state()[match[1] || 'djyj'];
}
module.exports = { state, update, visit, revision };
