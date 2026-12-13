// node --test 微信小程序/scripts/test_backup.js
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const disk = new Map(), store = new Map();
let failKey, failFile, form, sent;
const fs = {
  readdirSync:p => [...disk.keys()].filter(k => k.startsWith(p+'/')).map(k=>k.slice(p.length+1)),
  readFileSync:p => { if (!disk.has(p)) throw Error('missing'); return disk.get(p); },
  writeFileSync:(p,s) => { if (failFile) throw Error('out of space'); disk.set(p,s); },
  unlinkSync:p => disk.delete(p),
  renameSync:(a,b) => { disk.set(b,disk.get(a)); disk.delete(a); },
  statSync:p => ({size:Buffer.byteLength(disk.get(p))}),
  accessSync:p => { if (!disk.has(p)) throw Error('missing'); },
};
const app = {globalData:{},applyTheme(){}};
global.getApp = () => app;
global.wx = {
  env:{USER_DATA_PATH:'user'}, getFileSystemManager:()=>fs,
  setStorageSync:(k,v) => {
    if (failKey === k) { failKey = null; throw Error('full'); }
    assert(Buffer.byteLength(JSON.stringify(v)) < 1024*1024);
    store.set(k,v);
  },
  getStorageSync:k=>store.has(k)?store.get(k):'',
  removeStorageSync:k=>store.delete(k),
  showToast(){},setBackgroundColor(){},setNavigationBarColor(){},
  showModal:opts => {form = opts;},
  shareFileMessage:opts => {sent=opts;},
};
const notebook = require('../miniprogram/utils/notebook');
const backup = require('../miniprogram/utils/backup');
const transfer = require('../miniprogram/utils/transfer');
const {KEY} = require('../miniprogram/utils/store');
const url = 'https://example.org/article';
const first = {id:'a',text:'原文',url,mag:'qs',magName:'求是',t:'测试',y:2026,i:10,ts:1754500000000,
  note:'我的想法',segments:[{start:0,text:'原文',paragraph:0,paragraphText:'原文内容'}]};
const second = {...first,id:'b',note:'',text:'另一处'};
beforeEach(()=>{
  store.clear(); disk.clear(); failKey=null; failFile=false; sent=null;
  notebook.all();
});
test('旧笔记迁移失败保留原键，重试后可读',()=>{
  store.set(notebook.LEGACY,[first]);
  failFile=true;
  assert.deepEqual(notebook.all(),[first]);
  assert(store.has(notebook.LEGACY));
  failFile=false;
  assert.deepEqual(notebook.all(),[first]);
  assert(!store.has(notebook.LEGACY));
  assert(store.has(notebook.INDEX));
});
test('超过单键容量仍可保存、重启后读取、导出',()=>{
  const big = {...first,text:'笔记'.repeat(185000)};
  assert(notebook.write([big]));
  assert(notebook.bytes(JSON.stringify(big))>1024*1024);
  delete require.cache[require.resolve('../miniprogram/utils/notebook')];
  assert.equal(require('../miniprogram/utils/notebook').all()[0].text,big.text);
  assert.deepEqual(backup.decode(backup.encode(backup.snapshot())).notes,[big]);
});
test('未能提交新索引时仍能读旧副本',()=>{
  notebook.write([first]);
  failKey=notebook.INDEX;
  assert.equal(notebook.write([second]),false);
  assert.deepEqual(notebook.all(),[first]);
});
test('当前副本损坏不会被空记录覆盖，手动切回上一个有效副本',()=>{
  notebook.write([first]); notebook.write([first,second]);
  disk.set('user/notes-0.json','{');
  delete require.cache[require.resolve('../miniprogram/utils/notebook')];
  const restarted = require('../miniprogram/utils/notebook');
  assert.deepEqual(restarted.all(),[]);
  assert(!restarted.write([]));
  assert.deepEqual(restarted.fallback(),[first]);
});
test('导出后取消不消除提醒，发送成功记录时间，30 天后笔记有变更再提醒',()=>{
  notebook.write([first]);
  assert(notebook.status().remind);
  transfer.exportBackup(()=>{});
  form.success({confirm:true});
  sent.fail({errMsg:'cancel'}); sent.complete();
  assert(notebook.status().remind);
  transfer.exportBackup(()=>{});
  form.success({confirm:true});
  assert.deepEqual(backup.decode(disk.get(sent.filePath)).notes,[first]);
  sent.success(); sent.complete();
  assert(!disk.has(sent.filePath));
  assert(!notebook.status().remind);
  store.get(notebook.EXPORTED).time-=31*86400000;
  assert(!notebook.status().remind);
  notebook.write([first,second]);
  assert(notebook.status().remind);
});
test('非法版本、破损 JSON、篡改内容和不合法字段均拒绝',()=>{
  const data=backup.snapshot();
  const text=backup.encode(data);
  for(const invalid of ['{}','[',text.replace('"version":1','"version":2'),text.replace('default','kai')])
    assert.throws(()=>backup.decode(invalid));
  for(const bad of [{...first,url:'__proto__'},{...first,segments:'bad'},{...first,mag:'xxx'}])
    assert.throws(()=>backup.restore({...data,notes:[bad]}));
  assert.equal(store.size,0);
});
test('恢复预览、取消、重复导入与本机冲突保护',()=>{
  notebook.write([first]);
  store.set(KEY.THEME,'dark');
  const data=backup.snapshot();
  const more={notes:[{...first,note:'旧版本'},second],settings:{...data.settings,theme:'light',fontFace:'kai'},
    favorites:[{url,mag:'qs',t:'测试'}],positions:{[url]:{ratio:.5,ts:1,mag:'qs',title:'测试',anchor:{id:3,fraction:.2}}}};
  disk.set('chat.json',backup.encode(more));
  wx.chooseMessageFile=o=>o.success({tempFiles:[{path:'chat.json'}]});
  transfer.importBackup(()=>{});
  assert.match(form.content,/1 条笔记有不同版本/);
  form.success({confirm:false});
  assert.deepEqual(backup.snapshot(),data);
  transfer.importBackup(()=>{});
  form.success({confirm:true});
  backup.restore(more);
  assert.deepEqual(backup.snapshot(),{...more,notes:[first,second],settings:{...more.settings,theme:'dark'}});
});
test('中途写失败，恢复前的收藏、偏好、进度和笔记全部保留',()=>{
  notebook.write([first]);
  store.set(KEY.FAVORITES,[{url,mag:'qs'}]);
  const data=backup.snapshot();
  failKey=notebook.INDEX;
  assert.throws(()=>backup.restore({...data,notes:[second],favorites:[{url:url+'/x'}],positions:{[url]:{ratio:.4}}}));
  assert.deepEqual(backup.snapshot(),data);
  assert(!disk.has('user/restore-pending.json'));
});
test('备份不包含文章缓存，清理操作保留笔记和进度',()=>{
  notebook.write([first]);
  store.set(KEY.POSITIONS,{[url]:{ratio:.3}});
  store.set('magazine_covers_v1',{qs:'user/cover.jpg'});
  disk.set('user/cover.jpg','cover');
  disk.set('user/cache/foo.json','cached-body');
  const data=backup.snapshot();
  assert(!backup.encode(data).includes('cached-body'));
  global.Page=p=>{p.setData=patch=>Object.assign(p.data,patch);global.page=p;};
  require('../miniprogram/pages/settings/detail');
  page.onLoad({mode:'storage'});page.onShow();
  assert(page.data.cache.canClear);
  page.clear();form.success({confirm:true});
  assert.deepEqual(backup.snapshot(),data);
  assert(!disk.has('user/cache/foo.json') && !disk.has('user/cover.jpg'));
  assert(!page.data.cache.canClear);
});
test('文本按篇归类，含想法、摘录、来源和日期',()=>{
  const text=backup.render([first,second],true);
  assert.equal(text.match(/## 测试/g).length,1);
  for (const term of ['求是','2026年第10期','我的想法','> 原文','> 另一处',url]) assert(text.includes(term));
  assert(!backup.render([first],false).includes('##'));
});
test('强制退出后下次启动回滚未提交的恢复，保留本机内容',()=>{
  notebook.write([first]);
  store.set(KEY.THEME,'dark');
  const previous=backup.snapshot();
  const original = fs.unlinkSync;
  fs.unlinkSync = p => {
    if (p.endsWith('restore-pending.json')) throw Error('interrupted');
    original(p);
  };
  try {
    assert.throws(()=>backup.restore({...previous,notes:[second],favorites:[{url,mag:'qs'}]}));
    assert(disk.has('user/restore-pending.json'));
  } finally { fs.unlinkSync=original; }
  backup.recover();
  assert.deepEqual(backup.snapshot(),previous);
  assert(!disk.has('user/restore-pending.json'));
});
test('首页设置和收藏菜单可进入同一备份页，偏好与备份数量可读',()=>{
  let route,menu;
  wx.navigateTo = o=>{route=o.url;};
  wx.switchTab = o=>{route='tab:'+o.url;};
  wx.showActionSheet = o=>{menu=o;};
  function load(name) {
    let page;
    global.Page = p=>{page=p;p.setData=patch=>Object.assign(p.data,patch);};
    const file=require.resolve('../miniprogram/pages/'+name+'/'+name+'.js');
    delete require.cache[file];require(file);
    return page;
  }
  const home=load('index');
  home.goSettings();
  assert.equal(home.data.mainTab,2);
  home.goFavorites();
  assert.equal(home.data.mainTab,1);
  home.selectMain(0);
  assert(home.data.visitedFavorites && home.data.visitedSettings);
  assert.equal(route,undefined);
  const settings=load('settings');
  settings.onLoad({});settings.onShow();
  assert.equal(settings.data.appearance,'跟随系统');
  settings.open({currentTarget:{dataset:{mode:'backup'}}});
  const url=route;
  assert.equal(url,'/pages/settings/detail?mode=backup');
  route='';
  const fav=load('favorites');
  fav.more();
  menu.success({tapIndex:menu.itemList.indexOf('备份与恢复')});
  assert.equal(route,url);
  notebook.write([first,second]);
  settings.onLoad({mode:'backup'});settings.onShow();
  assert.equal(settings.data.count.marks,2);
  assert.equal(settings.data.count.thoughts,1);
});
test('仅补齐未配置的阅读偏好，限制阅读进度且不挤掉本机记录',()=>{
  store.set(KEY.FONT_SIZE,'20');
  const data=backup.snapshot();
  const positions=Object.fromEntries(Array.from({length:205},(_,i)=>[url+'/'+i,{ratio:.5,ts:i}]));
  const merged=backup.merge({...data,positions:{[url]:{ratio:.8,ts:1}}},
    {...data,positions,settings:{...data.settings,fontSize:24,theme:'dark'}}).data;
  assert.equal(merged.settings.fontSize,20);
  assert.equal(merged.settings.theme,'dark');
  assert.equal(merged.positions[url].ratio,.8);
  assert.equal(Object.keys(merged.positions).length,200);
});
