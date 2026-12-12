const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
test('真实 WOFF 首次下载、并发合并、冷启动断网复用及截断恢复', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'reader-font-'));
  t.after(()=>{fs.rmSync(root,{recursive:true,force:true});delete global.wx;});
  const source=path.resolve(__dirname,'../../assets/fonts/kai.woff');
  let downloads=0, offline=false;
  global.wx={env:{USER_DATA_PATH:root},getFileSystemManager:()=>({
    statSync:fs.statSync,readdirSync:fs.readdirSync,unlinkSync:fs.unlinkSync,
    readFile:o=>o.success({data:fs.readFileSync(o.filePath,o.encoding)}),
    copyFile:o=>{fs.copyFileSync(o.srcPath,o.destPath);o.success();},
    rename:o=>{fs.renameSync(o.oldPath,o.newPath);o.success();}
  }),downloadFile:o=>{downloads++;if(offline)o.fail(Error('offline'));else o.success({statusCode:200,tempFilePath:source});},
  loadFontFace:o=>{assert.ok(o.source.startsWith('url("data:font/woff;base64,d09GR'));o.success();}};
  function restart(){const file=require.resolve('../miniprogram/utils/reading-fonts');delete require.cache[file];return require(file);}
  let fonts=restart();
  await Promise.all([fonts.load('kai'),fonts.load('kai')]);
  offline=true;fonts=restart();
  assert.ok(fonts.inventory().find(f=>f.id==='kai').cached);
  await fonts.load('kai');assert.equal(downloads,1);
  fs.truncateSync(path.join(root,fs.readdirSync(root)[0]),16);
  offline=false;fonts=restart();await fonts.load('kai');assert.equal(downloads,2);
});
