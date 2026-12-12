const { DATA_HOST, MAGAZINE_ORDER, MAGAZINES } = require('./config.js');
const KEY = 'reader_issue_reminders';
// 仅填已核对适用场景的新刊一次性模板，服务端须配置同一模板。
const TEMPLATE = '';

function list() {
  const choices = wx.getStorageSync(KEY) || {};
  return MAGAZINE_ORDER.map(key => ({key,name:MAGAZINES[key].name,enabled:choices[key] !== false}));
}
function set(key,enabled) {
  if (!MAGAZINE_ORDER.includes(key)) return;
  wx.setStorageSync(KEY,{...(wx.getStorageSync(KEY) || {}),[key]:!!enabled});
}
function badges(state) {
  const result = {};
  for (const item of list()) {
    const info = state[item.key];
    result[item.key] = !!(item.enabled && info && info.number > info.seen);
  }
  return result;
}
function call(api, options) {
  return new Promise((resolve,reject) => api({...options,success:resolve,fail:reject}));
}
async function request(action,mag) {
  if (!TEMPLATE) throw new Error('Unavailable');
  if (action === 'subscribe') {
    const permission = await call(wx.requestSubscribeMessage,{tmplIds:[TEMPLATE]});
    if (permission[TEMPLATE] !== 'accept') return null;
  }
  const {code} = await call(wx.login,{timeout:8000});
  const res = await call(wx.request,{url:DATA_HOST+'/issue-reminders',method:'POST',timeout:12000,
    data:{action,mag,code,template:TEMPLATE}});
  if (res.statusCode !== 200 || !Array.isArray(res.data.pending)) throw new Error('Unavailable');
  return {pending:res.data.pending,processing:res.data.processing || []};
}
module.exports = {list,set,badges,request,available:!!TEMPLATE};
