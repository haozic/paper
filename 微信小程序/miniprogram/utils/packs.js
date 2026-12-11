const issueState = require('./issue-state.js');
const loaders = {
  qs: () => require.async('../packs/qs/snapshot.js'),
  hqwg: () => require.async('../packs/hqwg/snapshot.js'),
  djyj: () => require.async('../packs/djyj/snapshot.js'),
};
const loaded = new Map();
function load(mag) {
  if (!loaded.has(mag)) loaded.set(mag, Promise.resolve().then(loaders[mag]).catch(() => {
    loaded.delete(mag);
    return null;
  }));
  return loaded.get(mag);
}
function matches(mag, pack) {
  const known = issueState.state()[mag];
  return pack && (!known || known.version === pack.version);
}
module.exports = {load, matches, loaders};
