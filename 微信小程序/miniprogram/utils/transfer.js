const backup = require('./backup.js');
const notes = require('./notebook.js');
function error(message) {
  wx.showModal({title:'未完成操作',content:message,showCancel:false});
}
function cancelled(e) { return /cancel/i.test(e && e.errMsg || ''); }
function send(content, ext, complete) {
  if (!wx.shareFileMessage) return error('当前微信版本无法发送文件，请更新微信后重试。');
  const name = '知更助手-' + (ext === 'json' ? '备份' : '读书笔记') + '-' + Date.now() + '.' + ext;
  const fs = wx.getFileSystemManager();
  const filePath = wx.env.USER_DATA_PATH + '/' + name;
  function clean() {
    try { fs.unlinkSync(filePath); } catch (_) {}
  }
  try {
    fs.writeFileSync(filePath,content,'utf8');
    if (fs.readFileSync(filePath,'utf8') !== content) throw Error();
    wx.shareFileMessage({filePath,fileName:name,
      success:() => { if (complete) complete(); },
      fail:e => { if (!cancelled(e)) error('文件发送失败，请检查微信版本和存储空间后重试。'); },
      complete:clean});
  } catch (_) {
    clean();
    error('文件生成失败，请检查手机可用空间。');
  }
}
function exportNotes() {
  let list;
  try { list = notes.read(); } catch (_) { return error('无法读取本机笔记，原数据已保留。'); }
  if (!list.length) return wx.showToast({title:'还没有划线或想法',icon:'none'});
  wx.showActionSheet({itemList:['Markdown 文件','纯文本文件 TXT','复制到剪贴板'],success:({tapIndex}) => {
    const content = backup.render(list, tapIndex === 0);
    if (tapIndex === 2) wx.setClipboardData({data:content,fail:()=>error('复制失败，请改用文件导出。')});
    else send(content,tapIndex === 0 ? 'md' : 'txt', () => wx.showToast({title:'笔记文件已发送',icon:'success'}));
  }});
}
function exportBackup(refresh) {
  wx.showModal({title:'导出完整备份',content:'文件包含未加密的想法和阅读记录。建议发送到文件传输助手，并另存到安全位置。',confirmText:'选择会话',
    success:res => {
      if (!res.confirm) return;
      try {
        const data = backup.snapshot();
        const hash = notes.digest(JSON.stringify(data.notes));
        send(backup.encode(data),'json',() => {
          try { wx.setStorageSync(notes.EXPORTED,{time:Date.now(),hash}); }
          catch (_) { return error('文件已发送，但未能记录导出时间。'); }
          refresh();
        });
      } catch (e) { error(e.message || '无法读取本机数据'); }
    }});
}
function importBackup(refresh) {
  if (!wx.chooseMessageFile) return error('请在支持从聊天导入文件的微信版本中操作。');
  wx.chooseMessageFile({count:1,type:'file',extension:['json'],
    fail:e => { if (!cancelled(e)) error('未能读取文件，请从微信聊天选择 JSON 备份。'); },
    success:res => {
      try {
        const file = res.tempFiles[0];
        if (!file || file.size > backup.LIMIT) return error('请选择 32 MB 以内的备份。');
        const incoming = backup.decode(wx.getFileSystemManager().readFileSync(file.path,'utf8'));
        const local = backup.snapshot();
        const plan = backup.merge(local,incoming);
        const n = backup.summary(plan.data), old = backup.summary(local);
        const conflicts = plan.conflicts ? '\n'+plan.conflicts+' 条笔记有不同版本，保留本机内容。' : '';
        wx.showModal({title:'合并到本机？',confirmText:'合并恢复',
          content:'新增 '+(n.favorites-old.favorites)+' 篇收藏、'+(n.marks-old.marks)+' 条划线（含 '+(n.thoughts-old.thoughts)+' 条想法）、'+(n.positions-old.positions)+' 条阅读记录。已有记录和偏好优先保留。'+conflicts,
          success:result => {
            if (!result.confirm) return;
            try {
              backup.restore(incoming);
              const app = getApp();
              app.globalData.settings = require('./store.js').getReadingSettings();
              app.applyTheme(app.globalData.settings.theme);
              refresh();
              wx.showToast({title:'已合并恢复',icon:'success'});
            } catch (_) { error('未能完成恢复，请检查剩余空间后重新启动小程序。'); }
          }});
      } catch (e) { error(e.message || '文件无法读取，请选择完整的备份。'); }
    }});
}
module.exports = { exportNotes, exportBackup, importBackup };
