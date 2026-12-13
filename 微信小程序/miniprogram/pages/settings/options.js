const nav = require('../../utils/nav.js');
const store = require('../../utils/store.js');
const theme = require('../../utils/theme.js');
const backup = require('../../utils/backup.js');
const notes = require('../../utils/notebook.js');
const transfer = require('../../utils/transfer.js');
const net = require('../../utils/net.js');
const covers = require('../../utils/covers.js');
const {formatBytes} = require('../../utils/format.js');
const reminders = require('../../utils/reminders.js');
const titles = {settings:'设置',backup:'备份与恢复',storage:'存储空间',reminders:'新刊提醒'};
const themes = {auto:'跟随系统',light:'白天',dark:'夜晚'};
function storage() {
  const fs = wx.getFileSystemManager();
  function measure(paths) {
    let size = 0;
    for (const path of paths) {
      try { size += fs.statSync(path).size || 0; } catch (_) { /* 文件在统计时被移除 */ }
    }
    return size;
  }
  let files = [];
  try { files = fs.readdirSync(net.CACHE_DIR); } catch (_) {}
  const content = measure(files.map(f => net.CACHE_DIR+'/'+f));
  const images = measure(Object.values(covers.getCached()));
  return {content:formatBytes(content),images:formatBytes(images),total:formatBytes(content+images),canClear:!!(content+images)};
}
module.exports = function settingsPage() {
  return {
    data:{title:'设置',mode:'settings',headingTop:24,headingRight:108,themeClass:'',version:'',last:'',count:{},cache:{}},
    onLoad(options = {}) {
      const mode = ['backup','storage','reminders'].includes(options.mode) ? options.mode : 'settings';
      const version = wx.getAccountInfoSync ? (wx.getAccountInfoSync().miniProgram || {}).version : '';
      this.setData({...nav.metrics(),mode,title:titles[mode],version:version || ''});
    },
    onResize() { this.setData(nav.metrics()); },
    onHide() { this.setData({tabVisible:false}); },
    onShow() {
      this.setData({tabVisible:true});
      this.refresh();
      if (this.data.mode === 'reminders' && this.data.pending && !this.data.busy) this.changeSubscription();
    },
    toggleBadge(e) {
      reminders.set(e.currentTarget.dataset.mag,e.detail.value);
      this.refresh();
    },
    async testReminder() {
      if (this.data.busy) return;
      this.setData({busy:true});
      try {
        await reminders.selftest();
        wx.showModal({title:'微信已接受发送请求',content:'请到微信「服务通知」查看，点开消息检查是否进入《求是》本期目录。',showCancel:false});
      } catch (e) {
        wx.showModal({title:'测试未完成',content:e.message || e.errMsg || '请检查网络及订阅权限',showCancel:false});
      } finally { this.setData({busy:false}); }
    },
    async changeSubscription(e) {
      if (this.data.busy || !reminders.available) return;
      const mag = e && e.currentTarget.dataset.mag;
      if (mag && (!this.data.pending || this.data.processing[mag])) return;
      const action = !mag ? 'status' : this.data.pending.includes(mag) ? 'cancel' : 'subscribe';
      this.setData({busy:true});
      try {
        const result = await reminders.request(action,mag);
        if (!result) {
          wx.showToast({title:'未获得订阅授权',icon:'none'});
          return;
        }
        const {pending,processing} = result;
        const flags = keys => Object.fromEntries(keys.map(key=>[key,true]));
        this.setData({pending,subscribed:flags(pending),processing:flags(processing),unavailable:false});
        if (mag) {
          const title = processing.includes(mag) ? '发送状态待确认' :
            pending.includes(mag) ? '已订阅下一期' : '已取消提醒';
          wx.showToast({title,icon:'none'});
        }
      } catch (_) {
        this.setData({unavailable:true});
        wx.showToast({title:'请重新查询订阅状态',icon:'none'});
      } finally { this.setData({busy:false}); }
    },
    refresh() {
      const appearance = store.getReadingSettings().theme;
      if (this.data.mode === 'settings') require('../../utils/tabbar.js').sync(this,2,false);
      else theme.syncPage(this,appearance);
      const journals = reminders.list();
      if (this.data.mode==='reminders') this.setData({canTest:['develop','trial'].includes(reminders.version())});
      this.setData({journals,enabledCount:journals.filter(j=>j.enabled).length,canSubscribe:reminders.available});
      if (this.data.mode === 'reminders') return;
      const status = notes.status();
      const last = backup.date(status.time,true);
      this.setData({appearance:themes[appearance],last,remind:status.remind,failed:false});
      if (this.data.mode !== 'backup') this.setData({cache:storage()});
      if (this.data.mode === 'settings') return;
      try {
        const data = backup.snapshot();
        this.setData({count:backup.summary(data),size:formatBytes(notes.bytes(JSON.stringify(data)))});
      } catch (_) {
        let broken = false;
        try { notes.read(); } catch (_) { broken = true; }
        this.setData({failed:true,broken});
      }
    },
    recoverCopy() {
      wx.showModal({title:'尝试恢复上一份笔记？',content:'上一次保存后新增的内容可能不在副本中。仅在副本校验通过后切换。',confirmText:'恢复副本',
        success:res => {
          if (!res.confirm) return;
          try { notes.fallback(); this.refresh(); }
          catch (_) { wx.showToast({title:'未找到可用副本',icon:'none'}); }
        }});
    },
    back() { wx.navigateBack(); },
    open(e) {
      wx.navigateTo({url:'/pages/settings/detail?mode='+e.currentTarget.dataset.mode});
    },
    about() { wx.navigateTo({url:'/pages/about/about'}); },
    appearance() {
      const keys = Object.keys(themes);
      wx.showActionSheet({itemList:keys.map(k => themes[k]),success:({tapIndex}) => {
        getApp().setTheme(keys[tapIndex]);
        this.refresh();
      }});
    },
    exportNotes:transfer.exportNotes,
    exportBackup() { transfer.exportBackup(()=>this.refresh()); },
    importBackup() { transfer.importBackup(()=>this.refresh()); },
    clear() {
      wx.showModal({title:'清理阅读缓存？',content:'移除已下载的文章、目录和封面。个人笔记、收藏、阅读记录和设置都会保留。',confirmText:'清理',confirmColor:'#a43a38',
        success:res => {
          if (!res.confirm) return;
          net.clearCache();
          covers.clear();
          getApp().globalData.coversCleared = true;
          this.refresh();
          wx.showToast({title:this.data.cache.canClear ? '部分缓存仍在使用' : '缓存已清理',icon:'none'});
        }});
    }
  };
};
