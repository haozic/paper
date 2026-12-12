// Run with node --test scripts/test_reader_tools.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { articleId } = require('../微信小程序/miniprogram/utils/article-id');
const app = fs.readFileSync('assets/js/app.js', 'utf8');
const reader = fs.readFileSync('assets/js/reader.js', 'utf8');

function loadFunction(source, name, context = {}) {
    const declaration = source.match(new RegExp('^( *)(?:async )?function ' + name + '\\([^\\n]*[\\s\\S]*?^\\1}', 'm'));
    assert.ok(declaration, name);
    return vm.runInNewContext(declaration[0] + '\n' + name, context);
}

test('网页与小程序共用单篇路径，拒绝错配正文和无效响应', async () => {
    let url = '', result;
    const getBody = loadFunction(app, 'fetchReaderBody', {
        dataUrl: path => path, setTimeout, clearTimeout, AbortController,
        fetch: async path => { url = path; return result; }
    });
    for (const mag of ['qs','djyj','hqwg']) {
        const dir = mag === 'djyj' ? 'data' : 'data/' + mag;
        const article = JSON.parse(fs.readFileSync(dir + '/meta.json')).find(a => a.h);
        const path = 'data/reader/' + mag + '/' + articleId(article.u) + '.json';
        const data = JSON.parse(fs.readFileSync(path));
        result = { ok: true, json: async () => data };
        assert.equal(await getBody(mag, article.u), data.body);
        assert.equal(url, path);
        assert.equal(await getBody(mag, 'other'), '');
        result = { ok: false };
        assert.equal(await getBody(mag, article.u), '');
    }
});

test('原文调整后仅自动重定位唯一摘录', () => {
    const locate = loadFunction(reader, 'locate');
    const note = { quote: '学习', start: 3 };
    assert.equal(locate(note,'学习与学习'), 3);
    assert.equal(locate(note,'在实践中学习'), 4);
    assert.equal(locate(note,'学习再多也要学习'), -1);
    assert.equal(locate(note,'正文已更正'), -1);
});

test('笔记新增、编辑、删除保留其他记录，损坏的本地数据不会被覆盖', () => {
    let raw = '[]';
    const context = {
        key: 'notes', active: null, pages:new Map(), notify() {},
        localStorage: { getItem:()=>raw, setItem:(_,v)=>{raw=v;} }
    };
    context.read = loadFunction(reader,'read',context);
    const save = loadFunction(reader,'save',context);
    save({ id:'a' });
    save({ id:'b' });
    save({ id:'a', thought:'想法' });
    assert.deepEqual(JSON.parse(raw), [{id:'a',thought:'想法'},{id:'b'}]);
    save({id:'a'},true);
    assert.deepEqual(JSON.parse(raw), [{id:'b'}]);
    raw = '{';
    assert.equal(save({id:'a'}),false);
    assert.equal(raw,'{');
});

test('首篇和末篇均按当前目录视口高度居中', () => {
    const center = loadFunction(reader,'center');
    const menu = { clientHeight:400, scrollTop:0, getBoundingClientRect:()=>({top:200}) };
    for (const y of [0,2800]) {
        const parentElement = {style:{}};
        const current = { parentElement, offsetHeight:60,
            getBoundingClientRect:()=>({top:200 + parseFloat(parentElement.style.paddingBlock) + y - menu.scrollTop}) };
        center(menu,current);
        assert.equal(current.getBoundingClientRect().top + 30,400);
    }
});
