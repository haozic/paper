const { DATA_HOST } = require('./config.js');
const options = [{id:'default',name:'系统默认',family:''}].concat(require('../data/reader-fonts.js'));
const ready = new Set(['default']);
const pending = new Map();

function find(id) {
  return options.find(font => font.id === id) || options[0];
}

function register(font,source) {
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(new Error('font timeout')), 15000);
    try {
      wx.loadFontFace({
        global:true, family:font.family,
        source:'url("' + source + '")',
        success() { clearTimeout(timer); resolve(font); },
        fail(error) { clearTimeout(timer); reject(error); },
      });
    } catch (error) { clearTimeout(timer); reject(error); }
  });
}

function localPath(font) {
  return wx.env.USER_DATA_PATH+'/reader-font-'+font.file.replace('?v=','-')+'.bin';
}
function stored(font) {
  if (!font.file) return false;
  try { return wx.getFileSystemManager().statSync(localPath(font)).size === font.bytes; }
  catch (_) { return false; }
}
function inventory() { return options.map(font=>({...font,cached:stored(font)})); }
function invoke(fn,args) {
  return new Promise((resolve,reject)=>fn({...args,success:resolve,fail:reject}));
}
async function install(font) {
  const fs=wx.getFileSystemManager();
  const url=DATA_HOST+'/assets/fonts/'+font.file;
  if (!fs.readFile || !fs.copyFile) return register(font,url);
  const target=localPath(font);
  const fromFile=async filePath=>{
    const {data}=await invoke(o=>fs.readFile(o),{filePath,encoding:'base64'});
    if (data.length!==4*Math.ceil(font.bytes/3) || !data.startsWith('d09GR')) throw new Error('Invalid WOFF');
    return register(font,'data:font/woff;base64,'+data);
  };
  if (stored(font)) {
    try {return await fromFile(target);} catch(error) {
      // 保留完整缓存；注册失败时避免每次启动重新下载。
      if (error.message!=='Invalid WOFF') throw error;
    }
  }
  const res=await invoke(o=>wx.downloadFile(o),{url,timeout:90000});
  if (res.statusCode!==200) throw new Error('Download failed');
  await fromFile(res.tempFilePath);
  const stage=target+'.part';
  await invoke(o=>fs.copyFile(o),{srcPath:res.tempFilePath,destPath:stage});
  await invoke(o=>fs.rename(o),{oldPath:stage,newPath:target});
  try {
    for (const name of fs.readdirSync(wx.env.USER_DATA_PATH)) {
      if (name.startsWith('reader-font-'+font.id+'.woff-') && name.endsWith('.bin') && target!==wx.env.USER_DATA_PATH+'/'+name)
        fs.unlinkSync(wx.env.USER_DATA_PATH+'/'+name);
    }
  } catch (_) { /* 下次更新再清理旧版本 */ }
  return font;
}
function load(id) {
  const font = find(id);
  if (ready.has(font.id)) return Promise.resolve(font);
  if (pending.has(id)) return pending.get(id);
  const request = install(font).then(value => {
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

module.exports = { options, find, load, style, inventory };
