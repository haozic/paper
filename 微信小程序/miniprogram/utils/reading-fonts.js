const { DATA_HOST } = require('./config.js');
const options = [{id:'default',name:'系统默认',family:''}].concat(require('../data/reader-fonts.js'));
const ready = new Set(['default']);
const pending = new Map();

function find(id) {
  return options.find(font => font.id === id) || options[0];
}

function load(id) {
  const font = find(id);
  if (ready.has(font.id)) return Promise.resolve(font);
  if (pending.has(id)) return pending.get(id);
  const request = new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(new Error('font timeout')), 15000);
    try {
      wx.loadFontFace({
        global:true, family:font.family,
        source:'url("' + DATA_HOST + '/assets/fonts/' + font.file + '")',
        success() { clearTimeout(timer); resolve(font); },
        fail(error) { clearTimeout(timer); reject(error); },
      });
    } catch (error) { clearTimeout(timer); reject(error); }
  }).then(value => {
    pending.delete(id);
    ready.add(id);
    return value;
  }, error => { pending.delete(id); throw error; });
  pending.set(id, request);
  return request;
}

function style(font) {
  return font.family ? 'font-family:'+font.family+',serif;' : '';
}

module.exports = { options, find, load, style };
