'use strict';

/* ===== 全局缓存版本号（与 index.html 一致，用于 data 目录下的 json 缓存破坏） ===== */
const DATA_VERSION = (typeof window !== 'undefined' && window.__DATA_VERSION__) || '20261212084000';
function dataUrl(p) { return p + (p.includes('?') ? '&' : '?') + 'v=' + DATA_VERSION; }

/* ===== 杂志配置 ===== */
const MAGAZINES = {
    qs: {
        name: '求是',
        fullName: '《求是》',
        color: '#8b0000',
        colorDark: '#8b0000',
        dataPath: 'data/qs',
        issuesPath: 'data/qs/issues',
        source: 'https://www.qstheory.cn/qs/mulu.htm',
        desc: '中共中央委员会机关刊',
        cover: 'assets/img/cover_qs.jpg?v=20261122g',
    },
    hqwg: {
        name: '红旗文稿',
        fullName: '《红旗文稿》',
        color: '#8b0000',
        colorDark: '#8b0000',
        dataPath: 'data/hqwg',
        issuesPath: 'data/hqwg/issues',
        source: 'https://www.qstheory.cn/hqwglist/mulu.htm',
        desc: '政治理论半月刊',
        cover: 'assets/img/cover_hqwg.jpg?v=20261122g',
    },
    djyj: {
        name: '党建研究',
        fullName: '《党建研究》',
        color: '#8b0000',
        colorDark: '#8b0000',
        dataPath: 'data',
        issuesPath: 'data/issues',
        source: 'https://djyj.12371.cn/',
        desc: '党建理论与实践研究月刊',
        cover: 'assets/img/cover_djyj.jpg',
    },
    qz: {
        name: '旗帜',
        fullName: '《旗帜》',
        color: '#8b0000',
        colorDark: '#8b0000',
        dataPath: 'data/qz',
        issuesPath: 'data/qz/issues',
        source: 'https://www.qizhiwang.org.cn/GB/433029/433031/index.html',
        desc: '中央和国家机关工委机关刊',
        cover: 'assets/img/cover_qz_2026_06.jpg',
    },
};

/* 刊物展示顺序：跨刊检索结果按这个顺序分组。
   与 scripts/build_search_index.py 的 MAG_ORDER、scripts/check_data.py 的 MAGAZINES 一致。 */
const MAGAZINE_ORDER = ['qs', 'hqwg', 'djyj', 'qz'];

/* 每期正文分片的实测均值（字节），用于在下载前告知用户预计流量。
   由 python scripts/build_search_index.py --print-avg 实测得出
   （qs 188 期 43.3 MB / hqwg 164 期 27.5 MB / djyj 70 期 13.2 MB）。
   数据更新后重跑该命令并更新这里。 */
const BODY_AVG_BYTES = { qs: 241619, hqwg: 176044, djyj: 198248, qz: 277117 };

/* 正文搜索窗口：最新年份起几年（基准是该刊数据里的最新年份，不是浏览器时间） */
const BODY_YEAR_SPAN = 3;

const appRoot = document.getElementById('app');
function appElement(id) { return appRoot.querySelector('#' + id); }
const articleRoot = document.getElementById('articlePage');
function articleElement(id) { return articleRoot.querySelector('#' + id); }

/* ===== 状态管理 ===== */
const state = {
    currentMag: null,       // null=首页, 'qs'|'hqwg'|'djyj'
    magLoadToken: 0,
    magCache: {},           // {qs: {meta, bodyText, loadedIssues, fullTextReady}, ...}
    favorites: [],
    currentMode: 'section',
    currentArticleUrl: null,
    lastCatalogArticle: null,
    fullTextReady: false,
    catalogRendered: false,
    catalogPending: false,
    catalogExpanded: new Set(),
    isSearching: false,
    searchResults: [],
    searchToken: 0,         // 递增令牌：查询词变化时让旧的正文搜索立即作废
    lastQuery: '',         // 最近一次已提交的搜索词
    searchIndex: null,     // 跨刊标题索引（懒加载，data/search_index.json）
    searchIndexStatus: 'idle',   // idle / loading / ready / error
    bodySearchKey: '',      // 当前正文搜索的（词|范围|仅全文）指纹，用于判断是否续跑
    bodySearchCursor: 0,    // 已搜过的期次数量（断点，停止后再次触发从此处续）
    bodySearchTotal: 0,     // 该刊有正文的期次总数
    bodySearchRunning: false,
    bodySearchDone: 0,      // 本轮已处理的期次数（进度显示用）
    globalSearchResults: [],   // 主页浮层里的跨刊命中
    globalSearchMag: 'all',    // 共用搜索面板的刊物范围
    currentPage: 1,
    pageSize: 20,
    readingFs: 20,          // 文章字号
    readingTheme: 'auto',   // light / dark / auto
    readingLh: '2.05',      // 行距
    readingW: '0',          // 页宽偏移（px）
    readingIndent: '2',     // 首行缩进（em）
    readingPaper: 'default', // 纸张：default / warm / white
};

const CN = ['一','二','三','四','五','六','七','八','九','十','十一','十二','十三','十四','十五','十六','十七','十八','十九','二十','二十一','二十二','二十三','二十四'];
const FAV_KEY = 'djyj_favorites';

/* ===== SVG 辅助 ===== */
function svgStar(filled) {
    return `<svg class="icon"><use href="#${filled ? 'i-star-fill' : 'i-star'}"/></svg>`;
}
function svgIcon(name) {
    return `<svg class="icon"><use href="#${name}"/></svg>`;
}

/* ===== 当前杂志数据快捷访问 ===== */
/* 正文按"期"分片加载，合并到扁平的 bodyText（URL → 正文）里，
   这样无论哪一期加载完，都能 O(1) 取到任意文章的正文。 */
function newMagState() {
    return {
        meta: [],
        bodyText: {},              // URL → 正文（扁平）
        loadedIssues: new Set(),   // 已加载的期次 "<年>-<期>"
        loadingIssues: new Set(),  // 正在加载的期次
        fullTextReady: false,      // 该刊全部期次是否都已加载完
        articleIndex: null,
    };
}

function getMagState() {
    if (!state.currentMag) return null;
    if (!state.magCache[state.currentMag]) {
        state.magCache[state.currentMag] = newMagState();
    }
    return state.magCache[state.currentMag];
}

function getMeta() { var ms = getMagState(); return ms ? (ms.meta || []) : []; }

/* ===== 首页：加载各杂志计数 ===== */
/* 只取一个几十字节的 counts.json，不再为了三个数字下载 1.3 MB 的 meta.json */
async function loadHomeCounts() {
    let counts = null;
    try {
        const resp = await fetch(dataUrl('data/counts.json'));
        if (resp.ok) counts = await resp.json();
    } catch (e) {
        console.warn('counts.json 加载失败，回退到 meta.json 统计:', e);
    }
    if (counts) {
        for (const [key, c] of Object.entries(counts)) {
            const countEl = document.getElementById(`${key}Count`);
            const issuesEl = document.getElementById(`${key}Issues`);
            if (countEl) countEl.textContent = c.articles;
            if (issuesEl) {
                issuesEl.textContent = c.issues;
                ReaderTools.issue(key, c.issues, issuesEl);
            }
        }
        return;
    }
    // 回退：老版本没有 counts.json 时仍能显示计数
    for (const [key, conf] of Object.entries(MAGAZINES)) {
        try {
            const resp = await fetch(dataUrl(`${conf.dataPath}/meta.json`));
            const meta = await resp.json();
            const countEl = document.getElementById(`${key}Count`);
            const issuesEl = document.getElementById(`${key}Issues`);
            if (countEl) countEl.textContent = meta.length;
            if (issuesEl) {
                issuesEl.textContent = [...new Set(meta.map(a => `${a.y}-${a.i}`))].length;
            }
        } catch (e) {
            console.error(`加载 ${key} 计数失败:`, e);
        }
    }
}

/* ===== 进入/退出杂志 ===== */
function enterMagazine(magKey) {
    loadReadingSettings();
    document.body.classList.remove('speech-active', 'speech-page', 'reading', 'speech-reading');
    state.currentMag = magKey;
    const loadToken = ++state.magLoadToken;
    const conf = MAGAZINES[magKey];

    // 重置状态
    state.catalogRendered = false;
    state.catalogPending = false;
    state.catalogExpanded = new Set();
    state.isSearching = false;
    state.currentMode = 'catalog';
    state.searchResults = [];
    state.currentPage = 1;
    document.querySelectorAll('[data-mode="section"]').forEach(btn => { btn.hidden = magKey === 'qz'; });
    document.body.classList.remove('mag-search-open');
    document.getElementById('magSearchToggle').setAttribute('aria-expanded', 'false');

    // 显示应用页
    document.body.classList.add('mag-active');

    // 更新标题
    document.getElementById('magTitle').textContent = conf.name;
    const cover = document.getElementById('journalCoverImage');
    if (cover) cover.src = conf.cover;
    document.documentElement.style.setProperty('--mag-color-base', conf.color);
    document.documentElement.style.setProperty('--mag-color-dark-base', conf.colorDark);

    // 清空搜索
    document.getElementById('searchInput').value = '';
    document.getElementById('searchStatus').textContent = '加载中...';
    document.getElementById('searchStatus').className = 'search-status';

    // 重置视图
    appRoot.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    appElement('catalogView').classList.add('active');
    document.getElementById('catalogContent').innerHTML = '<div class="loading" role="status">目录加载中…</div>';
    document.getElementById('sectionContent').replaceChildren();
    document.querySelectorAll('.nav-tab, .bn-item[data-mode]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === 'catalog');
    });

    // 加载数据
    initMagazine(magKey, loadToken);

    // History
    history.pushState({ mag: magKey }, '', `#m=${magKey}`);
    window.scrollTo(0, 0);
}

function goHome() {
    ReaderTools.reset();
    // 关闭所有覆盖层
    closeShareOptions();
    document.body.classList.remove('article-active', 'section-active', 'about-active', 'mag-active', 'mag-search-open', 'global-search-active', 'speech-active', 'speech-page', 'reading', 'speech-reading');
    state.currentMag = null;
    state.currentArticleUrl = null;
    state.magLoadToken++;

    // 重置杂志颜色
    document.documentElement.style.setProperty('--mag-color-base', '#8b0000');
    document.documentElement.style.setProperty('--mag-color-dark-base', '#8b0000');

    history.pushState({ home: true }, '', '#');
    renderHomeResume();
    window.scrollTo(0, 0);
}

let speechLoading;
let speechLoadAttempt = 0;
async function enterSpeechLibrary(push = true) {
    state.currentMag = null;
    state.currentArticleUrl = null;
    state.magLoadToken++;
    document.body.classList.remove('mag-active', 'about-active', 'section-active', 'article-active');
    document.body.classList.add('speech-active', 'speech-page');
    const host = document.getElementById('speechApp');
    host.hidden = false;
    if (push) history.pushState({ speech: true }, '', '#m=speeches');
    if (!speechLoading) speechLoading = (async () => {
        host.innerHTML = '<div class="loading" role="status">讲话库目录加载中…</div>';
        const shellUrl = 'speeches/shell.txt?v=20261212084000';
        let shell;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const response = await fetch(shellUrl, attempt ? { cache: 'reload' } : undefined);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                shell = await response.text();
                if (!shell.includes('id="library"')) throw new Error('讲话库界面格式不正确');
                break;
            } catch (error) {
                if (attempt) throw error;
                if ('caches' in window) {
                    try {
                        const key = new URL(shellUrl, location.href).href;
                        await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).delete(key)));
                    } catch (cacheError) { console.warn('清理旧讲话库界面缓存失败:', cacheError); }
                }
                await new Promise(resolve => setTimeout(resolve, 300));
            }
        }
        host.innerHTML = shell;
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.type = 'module';
            script.src = 'speeches/speeches.js?v=20261212084000&load=' + (++speechLoadAttempt);
            script.onload = resolve; script.onerror = reject;
            document.body.appendChild(script);
        });
    })();
    try { await speechLoading; window.__speechRoute?.(); }
    catch (error) {
        speechLoading = null;
        host.innerHTML = '<div class="loading" role="alert">讲话库加载失败。<button type="button">重试加载</button></div>';
        host.querySelector('button').onclick = () => enterSpeechLibrary(false);
        console.error(error);
    }
    window.scrollTo(0, 0);
}

/* 按需加载某本杂志的 meta.json（首页不再预加载，收藏页/跨杂志跳转时才用） */
async function loadMagMeta(magKey) {
    if (!state.magCache[magKey]) state.magCache[magKey] = newMagState();
    const ms = state.magCache[magKey];
    if (ms.meta.length > 0) return ms.meta;
    const conf = MAGAZINES[magKey];
    if (!conf) return [];
    try {
        const resp = await fetch(dataUrl(`${conf.dataPath}/meta.json`));
        ms.meta = await resp.json();
    } catch (e) {
        console.error(`加载 ${magKey} 元数据失败:`, e);
    }
    return ms.meta;
}

async function fetchMagazineMeta(conf) {
    const url = dataUrl(`${conf.dataPath}/meta.json`);
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const resp = await fetch(url, attempt ? { cache: 'reload' } : undefined);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const meta = await resp.json();
            if (!Array.isArray(meta) || !meta.length) throw new Error('期刊目录格式不正确');
            return meta;
        } catch (error) {
            if (attempt) throw error;
            if ('caches' in window) {
                try {
                    const key = new URL(url, location.href).href;
                    await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).delete(key)));
                } catch (cacheError) { console.warn('清理旧目录缓存失败:', cacheError); }
            }
            await new Promise(resolve => setTimeout(resolve, 300));
        }
    }
}

async function initMagazine(magKey, loadToken = state.magLoadToken) {
    const conf = MAGAZINES[magKey];
    const ms = getMagState();

    if (ms.meta.length === 0) {
        try {
            ms.meta = await fetchMagazineMeta(conf);
        } catch (e) {
            console.error('加载元数据失败:', e);
            if (state.currentMag !== magKey || state.magLoadToken !== loadToken) return;
            const catalog = document.getElementById('catalogContent');
            catalog.innerHTML = '<div class="loading" role="alert">目录加载失败。<button type="button">重试加载</button></div>';
            catalog.querySelector('button').onclick = () => {
                catalog.innerHTML = '<div class="loading" role="status">目录加载中…</div>';
                initMagazine(magKey, loadToken);
            };
            return;
        }
    }
    if (state.currentMag !== magKey || state.magLoadToken !== loadToken) return;

    document.getElementById('totalCount').textContent = ms.meta.length;
    ReaderTools.seen(magKey);

    // 如果用户已在目录视图，重新渲染目录
    if (state.catalogPending && state.currentMode === 'catalog') {
        state.catalogPending = false;
        renderCatalog();
    }

    // 默认显示板块
    renderSections();
    if (state.currentMode === 'catalog') renderCatalog();
    onMagazineDataReady();
    updateStickyOffsets();

    // 字体加载后重新测量（字体加载会改变 header 实际高度）
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => updateStickyOffsets());
    }
    // 延迟再测一次，确保布局稳定
    requestAnimationFrame(() => requestAnimationFrame(updateStickyOffsets));
}

/* ===== 动态测量 sticky 偏移量 ===== */
function updateStickyOffsets() {
    const header = document.querySelector('.app-header');
    const searchBar = document.getElementById('searchBar');
    if (!header) return;
    const headerH = header.offsetHeight;
    document.documentElement.style.setProperty('--header-h', headerH + 'px');
    if (searchBar) {
        const searchH = searchBar.offsetHeight;
        document.documentElement.style.setProperty('--search-h', searchH + 'px');
    }
}

/* ===== 数据加载 ===== */
/* 加载某一期的正文分片：data/<mag>/issues/<年>-<期>.json
   单片约 200 KB（旧方案是整年 4~18 MB），合并进 ms.bodyText 扁平表。 */
async function loadIssueData(year, issue, retry = 2) {
    const ms = getMagState();
    if (!ms) return false;
    const conf = MAGAZINES[state.currentMag];
    if (!conf) return false;
    const key = year + '-' + issue;
    if (ms.loadedIssues.has(key)) return true;
    if (ms.loadingIssues.has(key)) return false;     // 已在加载中，不重复发起
    ms.loadingIssues.add(key);
    let resp = null;
    try {
        resp = await fetch(dataUrl(`${conf.issuesPath}/${key}.json`));
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const obj = await resp.json();
        for (const u in obj) ms.bodyText[u] = obj[u];
        ms.loadedIssues.add(key);
        return true;
    } catch (e) {
        // 整期无正文（如党建研究 2024 年第 8 期）会返回 404，属正常情况，不重试；
        // 网络中断 / 5xx 属临时故障，退避 800ms 后重试。
        if (retry > 0 && (!resp || resp.status !== 404)) {
            await new Promise(r => setTimeout(r, 800));
            ms.loadingIssues.delete(key);
            return ms === getMagState() && loadIssueData(year, issue, retry - 1);
        }
        ms.loadedIssues.add(key);        // 标记为已处理，避免反复重试
        return false;
    } finally {
        ms.loadingIssues.delete(key);
    }
}

/* 列出某本杂志所有"有正文"的期次（按最新在前） */
function listBodyIssues(ms) {
    const seen = new Set();
    const list = [];
    for (const a of ms.meta) {
        if (!a.h) continue;
        const key = a.y + '-' + a.i;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ y: a.y, i: a.i, key: key });
    }
    list.sort((x, y) => (y.y - x.y) || (y.i - x.i));
    return list;
}

function onMagazineDataReady() {
    const ms = getMagState();
    if (!ms) return;
    const status = document.getElementById('searchStatus');
    status.className = 'search-status ready';
    status.textContent = '标题搜索就绪 · 正文搜索按需加载';

    // 正文不再预加载：搜索时按期增量加载
    ms.fullTextReady = false;
    state.fullTextReady = false;

    const q = document.getElementById('searchInput').value.trim();
    if (q) performSearch();
}

/* ===== 收藏管理 ===== */
function loadFavorites() {
    try {
        const data = localStorage.getItem(FAV_KEY);
        state.favorites = data ? JSON.parse(data) : [];
    } catch (e) {
        state.favorites = [];
    }
}

function saveFavorites() {
    try {
        localStorage.setItem(FAV_KEY, JSON.stringify(state.favorites));
    } catch (e) {}
    updateFavBadges();
}

function isFavorite(url) {
    return state.favorites.includes(url);
}

function toggleFavorite(url) {
    const idx = state.favorites.indexOf(url);
    if (idx >= 0) state.favorites.splice(idx, 1);
    else state.favorites.unshift(url);
    saveFavorites();
}

function updateFavBadges() {
    const count = state.favorites.length;
    document.querySelectorAll('.fav-badge').forEach(b => {
        b.textContent = count;
        b.setAttribute('data-count', count);
    });
}

/* ===== 搜索 ===== */

/* 载入跨刊标题索引。
   失败时不抛错、不影响本刊搜索：状态置 'error'，调用方负责提示与降级。 */
async function loadSearchIndex() {
    if (state.searchIndexStatus === 'ready' && state.searchIndex) return true;
    if (state.searchIndexStatus === 'loading') return false;
    state.searchIndexStatus = 'loading';
    try {
        const resp = await fetch(dataUrl('data/search_index.json'));
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const idx = await resp.json();
        if (!idx || !Array.isArray(idx.rows) || !Array.isArray(idx.cols)) {
            throw new Error('索引结构不正确');
        }
        if (idx.cols.join(',') !== 'm,y,i,t,u') {
            throw new Error('索引列序不正确：' + idx.cols.join(','));
        }
        state.searchIndex = idx;
        state.searchIndexStatus = 'ready';
        return true;
    } catch (e) {
        console.warn('跨刊标题索引加载失败：', e);
        state.searchIndex = null;
        state.searchIndexStatus = 'error';
        return false;
    }
}

/* 跨刊标题检索：只匹配标题（不含作者与板块）。
   返回顺序即索引行序：刊物展示顺序 → 年降 → 期降 → 期内官网目录顺序。 */
function searchAllTitles(index, query) {
    const out = [];
    if (!index || !index.rows) return out;
    const q = String(query || '').trim().toLowerCase();
    if (!q) return out;
    for (const row of index.rows) {
        if (!row || row.length < 4) continue;
        if (String(row[3]).toLowerCase().indexOf(q) >= 0) {
            out.push({ m: row[0], y: row[1], i: row[2], t: row[3], u: row[4] });
        }
    }
    return out;
}

/* 把跨刊命中切成组：{mag, name, count, items} */
function groupCrossMagResults(results) {
    const groups = [];
    let cur = null;
    for (const r of results) {
        if (!cur || cur.mag !== r.m) {
            const conf = MAGAZINES[r.m];
            cur = { mag: r.m, name: conf ? conf.name : r.m === 'speeches' ? '习近平讲话库' : r.m, count: 0, items: [] };
            groups.push(cur);
        }
        cur.count++;
        cur.items.push(r);
    }
    return groups;
}

/* 正文搜索窗口：从已按 (y,i) 降序的期次表里取最新年份起的 yearSpan 年。
   基准是期次表里最大的年份（不读浏览器时间，避免用户机器日期算错）。 */
function pickBodyWindow(issues, yearSpan) {
    if (!issues || !issues.length) return [];
    const span = yearSpan || 1;
    const maxYear = issues[0].y;
    const minYear = maxYear - span + 1;
    return issues.filter(it => it.y >= minYear);
}

/* 字节数转可读文本 */
function formatBytes(n) {
    const num = Number(n) || 0;
    if (num < 1024) return num + ' B';
    if (num < 1024 * 1024) return (num / 1024).toFixed(1) + ' KB';
    return (num / 1024 / 1024).toFixed(1) + ' MB';
}

/* 检索范围：本刊 / 三刊 */
function getMagScope() {
    const checked = document.querySelector('input[name="magScope"]:checked');
    return checked ? checked.value : 'current';
}

/* 同步「本刊 / 三刊」开关的选中态。
   Chrome 69 不支持 CSS :has()，用 .checked 类兜底（与 syncScopeChecked 同一套路）。 */
function syncMagScopeChecked() {
    document.querySelectorAll('.mag-scope-option').forEach(opt => {
        const input = opt.querySelector('input[name="magScope"]');
        if (input && input.checked) opt.classList.add('checked');
        else opt.classList.remove('checked');
    });
}

function getSearchScope() {
    const checked = document.querySelector('input[name="searchScope"]:checked');
    return checked ? checked.value : 'all';
}

/* 同步搜索范围按钮的选中态。
   Chrome 69 不支持 CSS :has()，需要用 .checked 类兜底；
   现代浏览器同时保留 :has() 规则，两者结果一致。 */
function syncScopeChecked() {
    document.querySelectorAll('.scope-option').forEach(opt => {
        const input = opt.querySelector('input[name="searchScope"]');
        if (input && input.checked) opt.classList.add('checked');
        else opt.classList.remove('checked');
    });
}

function performSearch() {
    const input = document.getElementById('searchInput');
    const query = input.value.trim().toLowerCase();
    const hasQuery = query.length > 0;
    const ms = getMagState();
    if (!ms) return;

    if (hasQuery && !state.isSearching) {
        state.isSearching = true;
        appRoot.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
        document.getElementById('searchView').classList.add('active');
    } else if (!hasQuery && state.isSearching) {
        state.isSearching = false;
        state.searchResults = [];
        appRoot.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
        const viewMap = { section: 'sectionView', catalog: 'catalogView', favorites: 'favoritesView' };
        const view = appElement(viewMap[state.currentMode]);
        if (view) view.classList.add('active');
        document.getElementById('resultInfo').textContent = '';
        document.getElementById('searchResults').innerHTML = '';
        document.getElementById('pagination').innerHTML = '';
        const bsBox0 = document.getElementById('bodySearchActions');
        if (bsBox0) { bsBox0.innerHTML = ''; bsBox0.hidden = true; }
        return;
    }

    if (!hasQuery) return;

    // 记住本次查询词，供 Esc 失焦还原
    state.lastQuery = input.value;
    // 使上一次尚未结束的正文搜索失效
    state.searchToken++;

    // 正文搜索断点：查询词 / 范围 / 仅有全文 任一变化就从头开始，
    // 否则保留断点（停止后再次触发要能续跑）
    const scope0 = getSearchScope();
    const bo0 = document.getElementById('bodyOnly').checked;
    const bodyKey = query + '|' + scope0 + '|' + (bo0 ? '1' : '0');
    if (bodyKey !== state.bodySearchKey) {
        state.bodySearchKey = bodyKey;
        state.bodySearchCursor = 0;
        state.bodySearchRunning = false;
    }

    const scope = getSearchScope();
    const bo = document.getElementById('bodyOnly').checked;
    const magScope = getMagScope();

    // 三刊模式：只做标题检索，走全局索引
    if (magScope === 'all') {
        const infoEl = document.getElementById('resultInfo');
        const bsBox = document.getElementById('bodySearchActions');
        if (bsBox) { bsBox.innerHTML = ''; bsBox.hidden = true; }
        if (state.searchIndexStatus === 'error') {
            infoEl.textContent = '索引不可用，仅可搜本刊';
            document.getElementById('searchResults').innerHTML =
                '<div class="loading"><div>跨刊索引不可用，请切回「本刊」检索</div></div>';
            document.getElementById('pagination').innerHTML = '';
            return;
        }
        infoEl.textContent = '正在加载跨刊标题索引...';
        document.getElementById('searchResults').innerHTML =
            '<div class="loading"><div class="spinner"></div><div>加载跨刊标题索引中...</div></div>';
        const tok = state.searchToken;
        loadSearchIndex().then(function (ok) {
            // 等待索引期间用户可能又改了关键词 / 换了范围，别把过期结果写回界面
            if (state.searchToken !== tok) return;
            if (!ok) {
                infoEl.textContent = '索引不可用，仅可搜本刊';
                document.getElementById('searchResults').innerHTML =
                    '<div class="loading"><div>跨刊索引不可用，请切回「本刊」检索</div></div>';
                document.getElementById('pagination').innerHTML = '';
                return;
            }
            state.searchResults = searchAllTitles(state.searchIndex, query);
            state.currentPage = 1;
            renderCrossMagResults();
        });
        return;
    }

    // 标题搜索：立即执行
    let results;
    if (scope === 'title') {
        results = collectMatches(ms, query, scope, bo);
    } else {
        // 正文相关范围：**不自动下载正文**。先把已加载正文能命中的结果给出来，
        // 正文部分等用户点「开始搜正文」再跑（见 startBodySearch）。
        results = collectMatches(ms, query, scope, bo);
    }

    finishSearch(results, query, scope, input);
}

/* 单篇文章是否命中查询 */
function articleMatches(a, query, scope, ms) {
    if (scope === 'title' || scope === 'all') {
        const metaData = (a.t + ' ' + a.a + ' ' + a.s).toLowerCase();
        if (metaData.includes(query)) return true;
    }
    if ((scope === 'body' || scope === 'all') && a.h) {
        const body = ms.bodyText[a.u];
        if (body && body.toLowerCase().includes(query)) return true;
    }
    return false;
}

/* 按已加载的正文收集命中结果 */
function collectMatches(ms, query, scope, bo) {
    return ms.meta.filter(a => {
        if (bo && !a.h) return false;
        return articleMatches(a, query, scope, ms);
    });
}

/* 正文搜索：点「开始搜正文」后才跑。
   先跑该刊数据最新年份起的 BODY_YEAR_SPAN 年，跑完可继续搜更早年份；
   任何时候都能「停止」，停止后保留已命中结果与断点，再次触发从断点续。 */
function startBodySearch() {
    if (state.bodySearchRunning) return;
    const ms = getMagState();
    if (!ms) return;
    const input = document.getElementById('searchInput');
    const query = (input.value || '').trim().toLowerCase();
    if (!query) return;
    const scope = getSearchScope();
    const bo = document.getElementById('bodyOnly').checked;

    const key = query + '|' + scope + '|' + (bo ? '1' : '0');
    if (key !== state.bodySearchKey) {
        state.bodySearchKey = key;
        state.bodySearchCursor = 0;
    }

    const issues = listBodyIssues(ms);
    state.bodySearchTotal = issues.length;
    const cursor = Math.min(state.bodySearchCursor || 0, issues.length);
    const rest = issues.slice(cursor);
    if (!rest.length) {
        updateBodySearchActions();
        return;
    }
    const win = pickBodyWindow(rest, BODY_YEAR_SPAN);
    state.bodySearchRunning = true;
    state.bodySearchDone = cursor;
    updateBodySearchActions();
    runBodySearch(query, scope, bo, state.searchToken, win, cursor);
}

/* 跑一个窗口的期次：每批 6 期并发加载，每批完成即刷新结果。 */
async function runBodySearch(query, scope, bo, token, win, startAt) {
    const ms = getMagState();
    if (!ms) {
        state.bodySearchRunning = false;
        updateBodySearchActions();
        return;
    }
    const input = document.getElementById('searchInput');
    const infoEl = document.getElementById('resultInfo');
    const qDisplay = (input.value || '').trim();
    const scopeLabel = scope === 'all' ? '标题+正文' : '仅正文';
    const BATCH = 6;          // 每批并发的期次数
    let done = startAt;

    for (let k = 0; k < win.length; k += BATCH) {
        if (state.searchToken !== token) {
            state.bodySearchRunning = false;
            updateBodySearchActions();
            return;
        }
        const batch = win.slice(k, k + BATCH);
        await Promise.all(batch.map(it => loadIssueData(it.y, it.i)));
        // 等这一批的工夫里，用户可能已经改了关键词 / 换了范围 / 切了视图。
        // 慢网下这一等可达数秒，不重新校验就会把过期结果写回界面。
        if (state.searchToken !== token) {
            state.bodySearchRunning = false;
            updateBodySearchActions();
            return;
        }
        done += batch.length;
        state.bodySearchDone = done;
        state.bodySearchCursor = done;

        // 每批加载完立刻用最新的正文重新匹配并刷新结果
        const results = collectMatches(ms, query, scope, bo);
        state.searchResults = results;
        state.currentPage = 1;
        infoEl.textContent = '共 ' + results.length + ' 篇（关键词："' + qDisplay + '" ｜ 范围：' + scopeLabel + '）'
            + ' · 本刊 · 正文已加载 ' + done + '/' + state.bodySearchTotal + ' 期';
        renderSearchPage();
        updateBodySearchActions();
    }

    state.bodySearchRunning = false;
    if (state.bodySearchCursor >= state.bodySearchTotal) {
        ms.fullTextReady = true;
        state.fullTextReady = true;
        const statusEl = document.getElementById('searchStatus');
        if (statusEl) statusEl.textContent = '全文搜索就绪';
    }
    updateBodySearchActions();
}

/* 停止正文搜索：作废当前批次循环，保留已命中结果与断点。 */
function stopBodySearch() {
    if (!state.bodySearchRunning) return;
    state.searchToken++;              // 让正在跑的循环立刻作废
    state.bodySearchRunning = false;
    updateBodySearchActions();
}

/* 正文搜索的预计下载量：期次数 × 该刊每期均值 */
function estimateBodyBytes(mag, issues) {
    const avg = BODY_AVG_BYTES[mag] || 0;
    return (issues ? issues.length : 0) * avg;
}

/* 正文搜索按钮区：默认不下载正文，必须用户点「开始搜正文」才跑。
   四种形态互不相同，任何一档退化成别的样子，用户就会以为"点了没反应"：
     ① 开始搜正文（近 N 年 X 期 · 约 Y MB）
     ② 继续搜索更早年份（a–b 年 · 约 Y MB）
     ③ 正在加载正文...（已处理 X/Y 期）+ 停止
     ④ 本刊正文已全部搜索完毕 */
function updateBodySearchActions() {
    const box = document.getElementById('bodySearchActions');
    if (!box) return;
    const scope = getSearchScope();
    const magScope = getMagScope();
    // 三刊模式只搜标题；「仅标题」也不涉及正文 —— 两种情况都不给正文按钮
    if (magScope === 'all' || (scope !== 'all' && scope !== 'body')) {
        box.innerHTML = '';
        box.hidden = true;
        return;
    }
    const ms = getMagState();
    const input = document.getElementById('searchInput');
    const query = input ? (input.value || '').trim() : '';
    if (!ms || !query) {
        box.innerHTML = '';
        box.hidden = true;
        return;
    }
    const issues = listBodyIssues(ms);
    state.bodySearchTotal = issues.length;
    box.hidden = false;

    if (state.bodySearchRunning) {
        box.innerHTML =
            '<span class="bs-progress">正在加载正文...（' + state.bodySearchDone + '/' + state.bodySearchTotal + ' 期）</span>'
            + '<button class="btn-ghost btn-ghost--warn" onclick="stopBodySearch()">停止</button>';
        return;
    }

    const cursor = Math.min(state.bodySearchCursor || 0, issues.length);
    if (cursor >= issues.length) {
        box.innerHTML = '<span class="bs-done">本刊正文已全部搜索完毕</span>';
        return;
    }

    const rest = issues.slice(cursor);
    const win = pickBodyWindow(rest, BODY_YEAR_SPAN);
    const est = estimateBodyBytes(state.currentMag, win);
    const label = cursor === 0
        ? '开始搜正文（近 ' + BODY_YEAR_SPAN + ' 年 ' + win.length + ' 期 · 约 ' + formatBytes(est) + '）'
        : '继续搜索更早年份（' + win[win.length - 1].y + '–' + win[0].y + ' 年 · 约 ' + formatBytes(est) + '）';

    box.innerHTML = '<button class="btn-ghost" id="bodySearchBtn" onclick="startBodySearch()">' + label + '</button>';
}

function finishSearch(results, query, scope, input) {
    state.searchResults = results;
    state.currentPage = 1;

    const qDisplay = input.value.trim();
    const scopeLabel = scope === 'all' ? '标题+正文' : (scope === 'title' ? '仅标题' : '仅正文');
    let infoText = `共 ${results.length} 篇文章`;
    if (qDisplay) infoText += `（关键词："${qDisplay}" ｜ 范围：${scopeLabel}）`;
    if (scope !== 'title' && !state.fullTextReady) infoText += ' · 正文未加载，点下方按钮再搜正文';
    document.getElementById('resultInfo').textContent = infoText;

    renderSearchPage();
    updateBodySearchActions();
}

/* 跨刊结果卡片 HTML —— 杂志内结果区与主页搜索浮层**共用这一份**，
   免得两处模板各改各的、悄悄漂移。
   showFav=true 时带收藏按钮（杂志内结果区需要），主页浮层不带。 */
function crossMagCardsHtml(groups, query, showFav) {
    let html = '';
    groups.forEach(function (g) {
        html += '<div class="result-group">';
        html += '<div class="result-group-head"><span class="result-group-name">' + escHtml(g.name) + '</span>'
            + '<span class="result-group-count">' + g.count + ' 篇</span></div>';
        g.items.forEach(function (a) {
            const ci = a.m === 'speeches' ? '' : a.i <= 24 ? CN[a.i - 1] : a.i;
            const encUrl = encodeURIComponent(a.u);
            const titleHtml = query ? highlightText(a.t, query) : escHtml(a.t);
            let favBtn = '';
            if (showFav) {
                const isFav = isFavorite(a.u);
                favBtn = '<button class="rc-fav-btn ' + (isFav ? 'active' : '')
                    + '" aria-label="' + (isFav ? '取消收藏' : '收藏文章') + '：' + escHtml(a.t) + '" onclick="toggleFavFromCard(this, \'' + encUrl + '\')">'
                    + svgStar(isFav) + '</button>';
            }
            html += '<div class="result-card">' + favBtn
                + '<button type="button" class="result-card-main" onclick="' + (a.m === 'speeches' ? 'openSpeechArticle' : 'openCrossMagArticle') + '(\'' + a.m + '\', \'' + encUrl + '\')">'
                + '<span class="rc-title">' + titleHtml + '</span>'
                + '<span class="rc-meta"><span class="rc-tag">' + (a.m === 'speeches' ? a.y + '年' : a.y + '年第' + ci + '期') + '</span></span>'
                + (a.snippet ? '<span class="rc-snippet">' + escHtml(a.snippet) + '</span>' : '')
                + '</button></div>';
        });
        html += '</div>';
    });
    return html;
}

/* 跨刊检索结果：按刊物分组平铺，组内沿用索引行序（新 → 旧）。
   沿用既有 .results-list / .result-card / .rc-* 样式，不引入新的视觉语言。 */
function renderCrossMagResults() {
    const container = document.getElementById('searchResults');
    const pagination = document.getElementById('pagination');
    const infoEl = document.getElementById('resultInfo');
    const results = state.searchResults;
    const query = document.getElementById('searchInput').value.trim().toLowerCase();

    if (!results.length) {
        container.innerHTML = '<div class="loading"><div>四刊标题中没有匹配的文章</div></div>';
        pagination.innerHTML = '';
        infoEl.textContent = query ? '共 0 篇（关键词："' + query + '" ｜ 范围：四刊标题）' : '';
        return;
    }

    const groups = groupCrossMagResults(results);
    container.innerHTML = crossMagCardsHtml(groups, query, true);

    const total = results.length;
    infoEl.textContent = '共 ' + total + ' 篇（关键词："' + query + '" ｜ 范围：四刊标题 · 只匹配标题）';
    pagination.innerHTML = '<span class="page-info">共 ' + total + ' 条</span>';
}

/* 首页与杂志页共用的文章搜索 */
function syncGlobalSearchViewport() {
    const box = document.getElementById('globalSearch');
    if (!box || box.hidden) return;
    const viewport = window.visualViewport;
    box.style.setProperty('--gs-viewport-top', (viewport ? viewport.offsetTop : 0) + 'px');
    box.style.setProperty('--gs-viewport-height', (viewport ? viewport.height : window.innerHeight) + 'px');
}

function openGlobalSearch(initialQuery) {
    const box = document.getElementById('globalSearch');
    if (!box) return;
    box.hidden = false;
    syncGlobalSearchViewport();
    document.body.classList.add('global-search-active');
    state.globalSearchMag = state.currentMag || (document.body.classList.contains('speech-active') ? 'speeches' : 'all');
    updateGlobalSearchScope();
    const trigger = document.getElementById('magSearchToggle');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    const input = document.getElementById('globalSearchInput');
    if (input) {
        if (typeof initialQuery === 'string') input.value = initialQuery;
        input.focus();
        input.select();
    }
    requestAnimationFrame(syncGlobalSearchViewport);
    runGlobalSearch();
}

if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncGlobalSearchViewport);
    window.visualViewport.addEventListener('scroll', syncGlobalSearchViewport);
}

function closeGlobalSearch() {
    speechBodySearchToken++;
    const box = document.getElementById('globalSearch');
    if (!box) return;
    box.hidden = true;
    document.body.classList.remove('global-search-active');
    const trigger = document.getElementById('magSearchToggle');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function updateGlobalSearchScope() {
    document.querySelectorAll('[data-gs-mag]').forEach(btn => {
        const active = btn.dataset.gsMag === (state.globalSearchMag || 'all');
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
    });
    const bodyButton = document.getElementById('globalBodySearch');
    if (bodyButton) {
        bodyButton.hidden = !state.globalSearchMag || state.globalSearchMag === 'all';
        bodyButton.firstChild.textContent = state.globalSearchMag === 'speeches' ? '进一步搜正文 ' : '搜索本刊正文 ';
    }
    const input = document.getElementById('globalSearchInput');
    if (input) input.placeholder = state.globalSearchMag === 'all' ? '搜索四刊与讲话库文章' : '搜索文章标题';
}

let speechSearchItems;
async function loadSpeechSearchItems() {
    if (speechSearchItems) return speechSearchItems;
    const response = await fetch(dataUrl('data/speeches/index.json'));
    if (!response.ok) throw new Error('讲话库目录加载失败');
    speechSearchItems = (await response.json()).items;
    return speechSearchItems;
}

function openBodySearchFromGlobal() {
    const mag = state.globalSearchMag;
    if (!mag || mag === 'all') return;
    const query = document.getElementById('globalSearchInput').value.trim();
    if (mag === 'speeches') { searchSpeechBodies(query); return; }
    closeGlobalSearch();
    if (state.currentMag !== mag) enterMagazine(mag);
    document.getElementById('searchInput').value = query;
    toggleMagazineSearch(true);
}

let speechBodySearchToken = 0;
async function searchSpeechBodies(query) {
    const list = document.getElementById('globalSearchResults');
    const count = document.getElementById('globalSearchCount');
    const more = document.getElementById('globalSearchMore');
    const token = ++speechBodySearchToken;
    state.globalSearchVisible = 80;
    if (query.length < 2) { count.textContent = '正文检索至少输入两个字'; return; }
    more.hidden = true;
    list.replaceChildren();
    count.textContent = '正在准备讲话库正文检索…';
    try {
        const items = await loadSpeechSearchItems();
        const byId = new Map(items.map(item => [item.p?.match(/ARTI\d+/)?.[0] || item.u.match(/ARTI\d+/)?.[0], item]));
        const years = [...new Set(items.map(item => item.y))].sort((a,b) => b-a);
        const found = [];
        const q = query.toLocaleLowerCase('zh-CN');
        for (let i = 0; i < years.length; i++) {
            const response = await fetch(dataUrl('data/speeches/body_search/' + years[i] + '.json'));
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const rows = await response.json();
            if (token !== speechBodySearchToken) return;
            for (const [id, body] of rows) {
                const position = body.toLocaleLowerCase('zh-CN').indexOf(q);
                if (position < 0) continue;
                const item = byId.get(id);
                if (item) found.push({m:'speeches',y:item.y,t:item.t,u:id,snippet:(position > 36 ? '…' : '') + body.slice(Math.max(0,position-36),position+q.length+56) + '…'});
            }
            count.textContent = `已检索 ${i+1}/${years.length} 年 · 找到 ${found.length} 篇`;
        }
        if (token !== speechBodySearchToken) return;
        state.globalSearchResults = found;
        renderGlobalSearchResults(query);
    } catch (error) {
        if (token === speechBodySearchToken) count.textContent = '正文检索暂不可用，请稍后重试';
        console.warn('讲话库正文检索失败：', error);
    }
}

function renderGlobalSearchResults(query) {
    const results = state.globalSearchResults;
    const visible = state.globalSearchVisible || 80;
    const list = document.getElementById('globalSearchResults');
    const count = document.getElementById('globalSearchCount');
    list.innerHTML = results.length ? crossMagCardsHtml(groupCrossMagResults(results.slice(0,visible)), query, false) : '<div class="loading"><div>没有匹配的文章</div></div>';
    count.textContent = '找到 ' + results.length + ' 篇文章';
    document.getElementById('globalSearchMore').hidden = results.length <= visible;
}

async function runGlobalSearch() {
    const token = ++speechBodySearchToken;
    state.globalSearchVisible = 80;
    document.getElementById('globalSearchMore').hidden = true;
    const input = document.getElementById('globalSearchInput');
    const list = document.getElementById('globalSearchResults');
    const count = document.getElementById('globalSearchCount');
    if (!input || !list) return;
    const query = input.value.trim();
    if (!query) {
        list.innerHTML = '';
        count.textContent = '';
        return;
    }
    count.textContent = '正在搜索…';
    const scope = state.globalSearchMag;
    const wantSpeeches = scope === 'all' || scope === 'speeches';
    let speechFailed = false;
    const [magOk, speeches] = await Promise.all([
        scope === 'speeches' ? Promise.resolve(true) : loadSearchIndex(),
        wantSpeeches ? loadSpeechSearchItems().catch(error => { speechFailed = true; console.warn('讲话库搜索不可用：', error); return []; }) : Promise.resolve([])
    ]);
    if (token !== speechBodySearchToken) return;
    if (!magOk && (!wantSpeeches || speechFailed)) {
        count.textContent = '索引不可用，请稍后再试或回到杂志内搜索';
        list.innerHTML = '';
        return;
    }
    if (scope === 'speeches' && speechFailed) {
        count.textContent = '讲话库目录暂不可用，请稍后重试';
        list.innerHTML = '';
        return;
    }
    const allResults = magOk && scope !== 'speeches' ? searchAllTitles(state.searchIndex, query) : [];
    if (wantSpeeches) {
        const q = query.toLocaleLowerCase('zh-CN');
        for (const item of speeches) {
            if ((item.t + ' ' + item.d).toLocaleLowerCase('zh-CN').includes(q)) {
                const id = item.p?.match(/ARTI\d+/)?.[0] || item.u.match(/ARTI\d+/)?.[0];
                if (id) allResults.push({m:'speeches',y:item.y,t:item.t,u:id});
            }
        }
    }
    const results = state.globalSearchMag && state.globalSearchMag !== 'all'
        ? allResults.filter(item => item.m === state.globalSearchMag)
        : allResults;
    state.globalSearchResults = results;
    if (!results.length) {
        count.textContent = '未找到匹配的文章';
        list.innerHTML = '<div class="loading"><div>所选刊物中没有匹配的文章</div></div>';
        return;
    }
    renderGlobalSearchResults(query);
}

function renderSearchPage() {
    const results = state.searchResults;
    const container = document.getElementById('searchResults');
    const pagination = document.getElementById('pagination');
    const query = document.getElementById('searchInput').value.trim().toLowerCase();
    const scope = getSearchScope();
    const ms = getMagState();

    if (results.length === 0) {
        container.innerHTML = '<div class="loading"><div>未找到匹配文章</div></div>';
        pagination.innerHTML = '';
        return;
    }

    const totalPages = Math.ceil(results.length / state.pageSize);
    if (state.currentPage > totalPages) state.currentPage = totalPages;
    if (state.currentPage < 1) state.currentPage = 1;

    const start = (state.currentPage - 1) * state.pageSize;
    const end = Math.min(start + state.pageSize, results.length);
    const pageResults = results.slice(start, end);

    let html = '';
    pageResults.forEach(a => {
        let titleHtml = escHtml(a.t);
        let snippet = '';
        let authorHtml = a.a ? `<span class="rc-author">｜${escHtml(a.a)}</span>` : '';

        if (query) {
            titleHtml = highlightText(a.t, query);
            if (a.h && (scope === 'body' || scope === 'all')) {
                const body = ms.bodyText[a.u] || '';
                if (body) {
                    const lb = body.toLowerCase();
                    const pos = lb.indexOf(query);
                    if (pos >= 0) {
                        const s = Math.max(0, pos - 40);
                        const e = Math.min(body.length, pos + query.length + 80);
                        snippet = (s > 0 ? '...' : '') + body.substring(s, e) + (e < body.length ? '...' : '');
                        snippet = highlightText(snippet, query);
                    } else {
                        snippet = escHtml(body.substring(0, 120)) + '...';
                    }
                }
            }
            if (!snippet) {
                if (scope === 'title') snippet = '';
                else if (!a.h) snippet = '<span style="color:var(--text-3);">无正文</span>';
            }
        }

        const ci = a.i <= 24 ? CN[a.i - 1] : a.i;
        const isFav = isFavorite(a.u);
        const favClass = isFav ? 'active' : '';
        const favIcon = svgStar(isFav);
        const noBodyTag = a.h ? '' : '<span class="rc-tag no-body">无全文</span>';
        const encUrl = encodeURIComponent(a.u);
        const snippetHtml = snippet ? `<span class="rc-snippet">${snippet}</span>` : '';

        html += `<div class="result-card">
            <button class="rc-fav-btn ${favClass}" onclick="toggleFavFromCard(this, '${encUrl}')" aria-label="${isFav ? '取消收藏' : '收藏文章'}：${escHtml(a.t)}">${favIcon}</button>
            <button type="button" class="result-card-main" onclick="showArticle('${encUrl}')">
            <span class="rc-title">${titleHtml}</span>
            <span class="rc-meta">
                <span class="rc-tag">${a.y}年第${ci}期</span>
                ${sectionLabel(a.s) ? `<span class="rc-tag">${escHtml(sectionLabel(a.s))}</span>` : ''}
                ${authorHtml}
                ${noBodyTag}
            </span>
            ${snippetHtml}
            </button>
        </div>`;
    });

    container.innerHTML = html;
    renderPagination(totalPages);
}

function renderPagination(totalPages) {
    const pagination = document.getElementById('pagination');
    if (totalPages <= 1) {
        pagination.innerHTML = `<span class="page-info">共 ${state.searchResults.length} 条</span>`;
        return;
    }
    let html = '';
    const cur = state.currentPage;
    html += `<button class="page-btn" onclick="goToPage(${cur - 1})" ${cur <= 1 ? 'disabled' : ''}><svg class="icon" style="width:14px;height:14px;transform:rotate(90deg);"><use href="#i-chevron"/></svg></button>`;
    const pages = [];
    if (totalPages <= 7) {
        for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
        pages.push(1);
        if (cur > 4) pages.push('...');
        const start = Math.max(2, cur - 1);
        const end = Math.min(totalPages - 1, cur + 1);
        for (let i = start; i <= end; i++) pages.push(i);
        if (cur < totalPages - 3) pages.push('...');
        pages.push(totalPages);
    }
    pages.forEach(p => {
        if (p === '...') html += '<span class="page-ellipsis">…</span>';
        else html += `<button class="page-btn ${p === cur ? 'active' : ''}" onclick="goToPage(${p})">${p}</button>`;
    });
    html += `<button class="page-btn" onclick="goToPage(${cur + 1})" ${cur >= totalPages ? 'disabled' : ''}><svg class="icon" style="width:14px;height:14px;transform:rotate(-90deg);"><use href="#i-chevron"/></svg></button>`;
    html += `<span class="page-info">${cur}/${totalPages} 页 · 共 ${state.searchResults.length} 条</span>`;
    pagination.innerHTML = html;
}

function goToPage(page) {
    const totalPages = Math.ceil(state.searchResults.length / state.pageSize);
    if (page < 1 || page > totalPages) return;
    state.currentPage = page;
    renderSearchPage();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function toggleFavFromCard(btn, encUrl) {
    const url = decodeURIComponent(encUrl);
    toggleFavorite(url);
    const active = isFavorite(url);
    btn.classList.toggle('active', active);
    btn.innerHTML = svgStar(active);
    btn.setAttribute('aria-label', (active ? '取消收藏' : '收藏文章') + '：' + (btn.parentElement.querySelector('.rc-title')?.textContent || '文章'));
}

/* ===== 文章详情 ===== */
async function openCrossMagArticle(magKey, encUrl) {
    if (!MAGAZINES[magKey]) return;
    if (state.currentMag !== magKey) enterMagazine(magKey);
    const meta = await loadMagMeta(magKey);
    if (state.currentMag !== magKey || !meta.some(a => a.u === decodeURIComponent(encUrl))) return;
    closeGlobalSearch();
    await showArticle(encUrl);
}

function openSpeechArticle(magKey, encId) {
    if (magKey !== 'speeches') return;
    closeGlobalSearch();
    history.pushState({ speech: true }, '', '#m=speeches&a=' + decodeURIComponent(encId));
    enterSpeechLibrary(false);
}

/* replaceHist=true 时用 replaceState 改写当前历史条目（上一/下一篇切换用，避免后退键逐篇回溯） */
async function showArticle(encUrl, replaceHist) {
    closeShareOptions();
    const url = decodeURIComponent(encUrl);
    let ms = getMagState();
    let idx = -1;

    // 在当前杂志中查找
    if (ms && ms.meta.length > 0) {
        idx = ms.meta.findIndex(a => a.u === url);
    }

    // 跨杂志查找（如从收藏列表点击）
    if (idx < 0) {
        for (const [magKey, magState] of Object.entries(state.magCache)) {
            if (magState.meta.length > 0) {
                const found = magState.meta.findIndex(a => a.u === url);
                if (found >= 0) {
                    if (state.currentMag !== magKey) {
                        enterMagazine(magKey);
                        setTimeout(() => showArticle(encUrl), 600);
                        return;
                    }
                    ms = magState;
                    idx = found;
                    break;
                }
            }
        }
    }

    // meta 尚未加载，等待重试
    if (!ms || ms.meta.length === 0) {
        setTimeout(() => showArticle(encUrl), 500);
        return;
    }
    if (idx < 0) return;
    const a = ms.meta[idx];
    ReaderTools.reset();

    state.currentArticleUrl = url;
    state.currentArticleIdx = idx;
    state.lastCatalogArticle = { mag: state.currentMag, url: url };
    document.querySelectorAll('#catalogContent .art-item.is-current').forEach(item => {
        item.classList.remove('is-current');
        item.removeAttribute('aria-current');
    });
    document.querySelectorAll('#catalogContent .art-item[data-url]').forEach(item => {
        if (decodeURIComponent(item.dataset.url) === url) {
            item.classList.add('is-current');
            item.setAttribute('aria-current', 'page');
        }
    });

    articleElement('articleTitle').textContent = a.t;
    updateArticleMeta(a, 0);
    showContinueBanner(url);
    renderArticleFooter(url, a);

    const origLink = document.getElementById('articleOrigLink');
    if (a.u) { origLink.href = a.sourceUrl || a.u; origLink.style.display = ''; }
    else origLink.style.display = 'none';

    const favBtn = document.getElementById('articleFavBtn');
    const isFav = isFavorite(url);
    favBtn.classList.toggle('active', isFav);
    favBtn.innerHTML = svgStar(isFav) + '<span>收藏</span>';

    const bodyEl = articleElement('articleBody');
    document.body.classList.add('article-active');
    document.getElementById('backToTopBtn').classList.remove('show');
    articleElement('progressRingFg').style.strokeDashoffset = RING_CIRCUMFERENCE;
    window.scrollTo(0, 0);

    const magKey = state.currentMag;
    if (!history.state || history.state.articleUrl !== url) {
        const st = { articleUrl: url, mag: magKey };
        if (replaceHist && history.state && history.state.articleUrl) {
            history.replaceState(st, '', `#m=${magKey}&a=${idx}`);
        } else {
            history.pushState(st, '', `#m=${magKey}&a=${idx}`);
        }
    }

    if (!a.h) {
        bodyEl.innerHTML = '<div class="no-body">该文章无全文内容<br><small>可能为新闻汇总条目或专刊文献</small></div>';
        return;
    }

    bodyEl.innerHTML = '<div class="article-loading"><div class="spinner"></div><div>加载正文...</div></div>';

    // 与小程序共用三刊单篇文件。整期搜索缓存优先，单篇不可用时回退到整期和 Markdown。
    if (!ms.bodyText[url] && ['qs', 'hqwg', 'djyj'].includes(magKey)) {
        const body = await fetchReaderBody(magKey, url);
        if (state.currentArticleUrl !== url || state.currentMag !== magKey) return;
        if (body) ms.bodyText[url] = body;
    }
    if (ms.bodyText[url]) return renderArticleBody(url, bodyEl);
    if (!ms.loadedIssues.has(a.y + '-' + a.i)) {
        const ok = await loadIssueData(a.y, a.i);
        if (state.currentArticleUrl !== url || magKey !== state.currentMag) return;
        if (!ok && !ms.bodyText[url]) {
            if (await loadArticleBackup(magKey, a, bodyEl) || state.currentArticleUrl !== url) return;
            bodyEl.innerHTML = `<div class="no-body">正文数据加载失败<br>
                <small>可能是网络不稳定，请重试</small><br>
                <button class="retry-btn" onclick="retryShowArticle('${encUrl}')">重新加载</button></div>`;
            return;
        }
    }
    if (!ms.bodyText[url] && await loadArticleBackup(magKey, a, bodyEl)) return;
    renderArticleBody(url, bodyEl);
}

// Same FNV-1a URL key as 微信小程序/miniprogram/utils/article-id.js.
async function fetchReaderBody(mag, url) {
    let hash = 2166136261;
    for (let i = 0; i < url.length; i++) hash = Math.imul(hash ^ url.charCodeAt(i), 16777619);
    const id = (hash >>> 0).toString(16).padStart(8, '0');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
        const response = await fetch(dataUrl('data/reader/' + mag + '/' + id + '.json'), {signal: controller.signal});
        if (!response.ok) return '';
        const item = await response.json();
        return item.article?.u === url && typeof item.body === 'string' ? item.body : '';
    } catch (_) { return ''; }
    finally { clearTimeout(timer); }
}

let articleIndexPromise = null;
async function loadArticleBackup(magKey, article, bodyEl, refresh) {
    const ms = state.magCache[magKey];
    if (!ms) return false;
    if (!ms.articleIndex) {
        if (!articleIndexPromise) {
            articleIndexPromise = fetch(dataUrl('data/article_index.json'))
                .then(r => { if (!r.ok) throw new Error('文章索引不可用'); return r.json(); })
                .catch(() => { articleIndexPromise = null; return null; });
        }
        const all = await articleIndexPromise;
        if (!all) return false;
        ms.articleIndex = all[magKey] || {};
    }
    const path = ms.articleIndex[article.u];
    if (!path) return false;
    try {
        const resp = await fetch(path + (refresh ? '?t=' + Date.now() : ''));
        if (!resp.ok) return false;
        const md = (await resp.text()).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const sepIdx = md.indexOf('\n---\n');
        const bodyMd = sepIdx >= 0 ? md.substring(sepIdx + 5).trim() : md;
        if (state.currentArticleUrl !== article.u || state.currentMag !== magKey) return true;
        bodyEl.innerHTML = renderMarkdown(bodyMd, article.t);
        attachMagazineReader(bodyEl, article);
        updateArticleMeta(article, countWords(bodyEl.textContent));
        requestAnimationFrame(updateReadingProgress);
        return true;
    } catch (e) { return false; }
}

function updateArticleMeta(a, wordCount) {
    const ci = a.i <= 24 ? CN[a.i - 1] : a.i;
    const sec = sectionLabel(a.s);
    let meta = `${a.y}年第${ci}期`;
    if (sec) meta += ` ｜ ${escHtml(sec)}`;
    if (a.a) meta += ` ｜ ${escHtml(a.a)}`;
    if (wordCount > 0) {
        meta += ` ｜ 约 ${wordCount} 字`;
        // 按 400 字/分钟估算阅读时长
        const mins = Math.max(1, Math.round(wordCount / 400));
        meta += ` ｜ 约 ${mins} 分钟`;
    }
    document.getElementById('articleMeta').innerHTML = meta;
}

function countWords(text) {
    if (!text) return 0;
    return text.replace(/\s/g, '').length;
}

function attachMagazineReader(body, a) {
    ReaderTools.attach(body, {mag: state.currentMag, url: a.u, title: a.t,
        source: MAGAZINES[state.currentMag].fullName + ' · ' + issueLabel(a)});
}

function renderArticleBody(url, bodyEl) {
    if (state.currentArticleUrl !== url) return;
    const ms = getMagState();
    if (!ms) return;
    const text = ms.bodyText[url];
    if (text) {
        const body = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const a = ms.meta.find(x => x.u === url);
        bodyEl.innerHTML = renderMarkdown(body, a && a.t);
        if (a) attachMagazineReader(bodyEl, a);
        if (a) {
            const wordCount = countWords(bodyEl.textContent);
            updateArticleMeta(a, wordCount);
        }
        requestAnimationFrame(updateReadingProgress);
    } else {
        bodyEl.innerHTML = `<div class="no-body">未找到该文章的正文数据<br>
            <small>URL: ${escHtml(url.substring(0, 60))}...</small></div>`;
    }
}

async function retryShowArticle(encUrl) {
    const url = decodeURIComponent(encUrl);
    const ms = getMagState();
    if (!ms) return;
    const a = ms.meta.find(x => x.u === url);
    if (!a) return;
    const bodyEl = articleElement('articleBody');
    bodyEl.innerHTML = '<div class="article-loading"><div class="spinner"></div><div>重新加载中...</div></div>';

    // 先重试期次正文，再尝试按需加载 Markdown 备份。
    ms.loadedIssues.delete(a.y + '-' + a.i);
    const ok = await loadIssueData(a.y, a.i);
    if (state.currentArticleUrl !== url || ms !== getMagState()) return;
    if (ok && ms.bodyText[url]) { renderArticleBody(url, bodyEl); return; }
    if (await loadArticleBackup(state.currentMag, a, bodyEl, true) || state.currentArticleUrl !== url) return;
    if (!ok || !ms.bodyText[url]) {
        bodyEl.innerHTML = `<div class="no-body">加载仍然失败<br>
            <small>请检查网络后重试，或访问原文链接</small><br>
            <button class="retry-btn" onclick="retryShowArticle('${encUrl}')">再次重试</button>
            <a href="${a.u}" target="_blank" rel="noopener" style="display:inline-block;margin-top:10px;color:var(--primary);">直接查看原文</a></div>`;
        return;
    }
}

function toggleArticleFav() {
    if (!state.currentArticleUrl) return;
    const url = state.currentArticleUrl;
    toggleFavorite(url);
    const isFav = isFavorite(url);
    const btn = document.getElementById('articleFavBtn');
    btn.classList.toggle('active', isFav);
    btn.innerHTML = svgStar(isFav) + '<span>收藏</span>';
    if (state.currentMode === 'favorites' && !state.isSearching) renderFavorites();
    if (state.isSearching) performSearch();
}

function goBack() {
    if (document.body.classList.contains('article-active') ||
        document.body.classList.contains('section-active') ||
        document.body.classList.contains('about-active')) {
        history.back();
    } else if (state.currentMag) {
        goHome();
    }
}

function navigateFromReader(destination) {
    const magKey = state.currentMag;
    closeArticlePage();
    if (magKey) history.replaceState({ mag: magKey }, '', `#m=${magKey}`);
    if (destination === 'home' || !magKey) {
        goHome();
        return;
    }
    document.body.classList.remove('section-active', 'about-active');
    switchMode('catalog');
}

function closeArticlePage() {
    ReaderTools.reset();
    closeShareOptions();
    // 关闭前先记录当前阅读位置（此时页面仍在 article-active 状态，滚动高度有效）
    if (document.body.classList.contains('article-active')) {
        const url = state.currentArticleUrl;
        if (url) {
            const endScroll = getArticleEndScroll();
            if (endScroll !== null) saveReadPosition(url, getArticleProgressRatio());
        }
    }
    document.body.classList.remove('article-active');
    state.currentArticleUrl = null;
    const ring = articleElement('progressRingFg');
    if (ring) ring.style.strokeDashoffset = RING_CIRCUMFERENCE;
    var btt = document.getElementById('backToTopBtn');
    if (btt) btt.classList.remove('show');
    closeReadingTrays();
    // 隐藏"继续阅读"提示条与文末导航（下次进入文章时再按需显示）
    var banner = document.getElementById('articleContinue');
    if (banner) banner.hidden = true;
    var footer = document.getElementById('articleFooter');
    if (footer) footer.hidden = true;
    var dock = document.getElementById('readingDock');
    if (dock) dock.hidden = true;
    var rel = document.getElementById('articleRelated');
    if (rel) rel.hidden = true;
}

/* ===== 阅读设置 ===== */
const READING_FS_KEY = 'reading_fontsize';
const READING_THEME_KEY = 'reading_theme';
const READING_LH_KEY = 'reading_lineheight';
const READING_W_KEY = 'reading_width';
const READING_INDENT_KEY = 'reading_indent';
const READING_PAPER_KEY = 'reading_paper';

/* 纸张配色：仅浅色模式有意义，深色模式下自动失效 */
const PAPER_PRESETS = {
    default: {
        bg: '#f2f0e9', bg2: '#e9e6dc', card: '#f8f6f0', text: '#2b2b28',
        text2: '#5c5d59', text3: '#858680', border: '#deddd5', border2: '#d1d0c6'
    },
    warm: {
        bg: '#f3ecd7', bg2: '#ece2c6', card: '#f7f2e0', text: '#3b3429',
        text2: '#756b58', text3: '#9a8f78', border: '#ded3b6', border2: '#d0c3a0'
    },
    white: {
        bg: '#ffffff', bg2: '#f7f7f7', card: '#ffffff', text: '#2b2726',
        text2: '#66605e', text3: '#918a88', border: '#e9e9e9', border2: '#dcdcdc'
    }
};

function loadReadingSettings() {
    // 字号
    const fs = localStorage.getItem(READING_FS_KEY);
    if (fs) {
        applyFontSize(parseInt(fs, 10));
    }
    // 主题（会顺带重算纸张配色）
    const theme = localStorage.getItem(READING_THEME_KEY) || 'auto';
    applyTheme(theme);
    // 行距
    const lh = localStorage.getItem(READING_LH_KEY);
    if (lh) applyLineHeight(lh);
    // 页宽
    const w = localStorage.getItem(READING_W_KEY);
    if (w !== null && w !== '') applyWidth(w);
    // 首行缩进
    const ind = localStorage.getItem(READING_INDENT_KEY);
    if (ind !== null && ind !== '') applyIndent(ind);
    // 纸张
    applyPaper(localStorage.getItem(READING_PAPER_KEY) || 'default');
}

function saveReadingSettings() {
    if (state.readingFs) localStorage.setItem(READING_FS_KEY, String(state.readingFs));
    if (state.readingTheme) localStorage.setItem(READING_THEME_KEY, state.readingTheme);
    if (state.readingLh) localStorage.setItem(READING_LH_KEY, String(state.readingLh));
    if (state.readingW !== null && state.readingW !== undefined) localStorage.setItem(READING_W_KEY, String(state.readingW));
    if (state.readingIndent !== null && state.readingIndent !== undefined) localStorage.setItem(READING_INDENT_KEY, String(state.readingIndent));
    if (state.readingPaper) localStorage.setItem(READING_PAPER_KEY, state.readingPaper);
    requestAnimationFrame(updateReadingProgress);
}

function applyFontSize(size) {
    state.readingFs = size;
    document.documentElement.style.setProperty('--article-fs', size + 'px');
    // 更新按钮高亮
    articleRoot.querySelectorAll('#fontSizeGroup .asp-btn').forEach(btn => {
        btn.classList.toggle('active', parseInt(btn.dataset.fs, 10) === size);
    });
}

function applyLineHeight(lh) {
    state.readingLh = String(lh);
    document.documentElement.style.setProperty('--article-lh', String(lh));
    articleRoot.querySelectorAll('#lineHeightGroup .asp-btn').forEach(btn => {
        btn.classList.toggle('active', parseFloat(btn.dataset.lh) === parseFloat(lh));
    });
}

function applyWidth(delta) {
    var d = parseInt(delta, 10);
    if (isNaN(d)) d = 0;
    state.readingW = String(d);
    document.documentElement.style.setProperty('--article-w-delta', d + 'px');
    /* 同时切换页边距档位：<html data-article-width> 驱动 --article-gutter。
       只改 max-width 的话，窄视口下元素宽被视口顶住，页宽档位看不出任何变化。 */
    document.documentElement.setAttribute('data-article-width', d < 0 ? 'narrow' : (d > 0 ? 'wide' : 'standard'));
    articleRoot.querySelectorAll('#widthGroup .asp-btn').forEach(btn => {
        btn.classList.toggle('active', parseInt(btn.dataset.w, 10) === d);
    });
}

function applyIndent(em) {
    state.readingIndent = String(em);
    document.documentElement.style.setProperty('--article-indent', String(em) + 'em');
    articleRoot.querySelectorAll('#indentGroup .asp-btn').forEach(btn => {
        btn.classList.toggle('active', parseInt(btn.dataset.indent, 10) === parseInt(em, 10));
    });
}

/* 当前是否为深色（含"跟随系统"时的系统偏好） */
function isDarkTheme() {
    const t = state.readingTheme || 'auto';
    if (t === 'dark') return true;
    if (t === 'light') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

/* 纸张底色：作用在文章页自身的 CSS 变量上，深色模式下不生效 */
function applyPaper(name) {
    state.readingPaper = name;
    const page = document.getElementById('articlePage');
    const preset = PAPER_PRESETS[name];
    const props = ['--bg', '--bg-2', '--card', '--text', '--text-2', '--text-3', '--border', '--border-2'];
    if (page) {
        if (!preset || isDarkTheme()) {
            props.forEach(p => page.style.removeProperty(p));
        } else {
            page.style.setProperty('--bg', preset.bg);
            page.style.setProperty('--bg-2', preset.bg2);
            page.style.setProperty('--card', preset.card);
            page.style.setProperty('--text', preset.text);
            page.style.setProperty('--text-2', preset.text2);
            page.style.setProperty('--text-3', preset.text3);
            page.style.setProperty('--border', preset.border);
            page.style.setProperty('--border-2', preset.border2);
        }
    }
    articleRoot.querySelectorAll('#paperGroup .asp-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.paper === name);
    });
}

function applyTheme(theme) {
    state.readingTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    // 更新按钮高亮
    articleRoot.querySelectorAll('#themeGroup .asp-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.theme === theme);
    });
    // 主题变了，纸张配色要重算（深色下不生效）
    applyPaper(state.readingPaper || 'default');
}

function toggleArticleSettings(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const menu = document.getElementById('readingOperationMenu');
    const panel = document.getElementById('articleSettingsPanel');
    const btn = document.getElementById('articleSettingsBtn');
    const isOpen = menu.hidden;
    closeReadingTrays();
    menu.hidden = !isOpen;
    panel.classList.toggle('show', isOpen);
    btn.classList.toggle('active', isOpen);
    btn.setAttribute('aria-expanded', String(isOpen));
}

function closeReadingTrays() {
    const settings = document.getElementById('readingOperationMenu');
    const issue = document.getElementById('readingIssueMenu');
    if (settings) settings.hidden = true;
    if (issue) issue.hidden = true;
    const panel = document.getElementById('articleSettingsPanel');
    if (panel) panel.classList.remove('show');
    ['articleSettingsBtn', 'articleIssueBtn'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) { btn.classList.remove('active'); btn.setAttribute('aria-expanded', 'false'); }
    });
}

function toggleIssueContents() {
    const menu = document.getElementById('readingIssueMenu');
    const btn = document.getElementById('articleIssueBtn');
    const isOpen = menu.hidden;
    closeReadingTrays();
    menu.hidden = !isOpen;
    btn.classList.toggle('active', isOpen);
    btn.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) {
        const current = menu.querySelector('[aria-current="page"]');
        if (current) ReaderTools.center(menu, current);
    }
}

function initReadingSettingsListeners() {
    // 字号按钮
    articleRoot.querySelectorAll('#fontSizeGroup .asp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyFontSize(parseInt(btn.dataset.fs, 10));
            saveReadingSettings();
        });
    });
    // 主题按钮
    articleRoot.querySelectorAll('#themeGroup .asp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyTheme(btn.dataset.theme);
            saveReadingSettings();
        });
    });
    // 行距按钮
    articleRoot.querySelectorAll('#lineHeightGroup .asp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyLineHeight(btn.dataset.lh);
            saveReadingSettings();
        });
    });
    // 页宽按钮
    articleRoot.querySelectorAll('#widthGroup .asp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyWidth(btn.dataset.w);
            saveReadingSettings();
        });
    });
    // 首行缩进按钮
    articleRoot.querySelectorAll('#indentGroup .asp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyIndent(btn.dataset.indent);
            saveReadingSettings();
        });
    });
    // 纸张按钮
    articleRoot.querySelectorAll('#paperGroup .asp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyPaper(btn.dataset.paper);
            saveReadingSettings();
        });
    });
    // 系统主题变化时，纸张配色跟着重算
    if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onSchemeChange = () => {
            if ((state.readingTheme || 'auto') === 'auto') applyPaper(state.readingPaper || 'default');
        };
        if (mq.addEventListener) mq.addEventListener('change', onSchemeChange);
        else if (mq.addListener) mq.addListener(onSchemeChange);
    }
    // 点击正文时收起底栏弹出的目录与设置。
    document.addEventListener('click', (e) => {
        const dock = document.getElementById('readingDock');
        if (dock && !dock.contains(e.target)) closeReadingTrays();
    });
}

/* ===== 阅读位置记忆 ===== */
const READ_POS_KEY = 'reading_position';
const READ_POS_MAX = 60;      // 最多保留最近 60 篇的阅读位置
let _lastPosSaveAt = 0;

function getReadPositions() {
    try {
        const raw = localStorage.getItem(READ_POS_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
}

function saveReadPosition(url, ratio) {
    if (!url) return;
    try {
        const all = getReadPositions();
        const ms = getMagState();
        const current = ms && ms.meta[state.currentArticleIdx];
        const article = current && current.u === url ? current : null;
        all[url] = { r: Math.round(ratio * 1000) / 1000, t: Date.now(), m: state.currentMag, title: article ? article.t : '' };
        const keys = Object.keys(all);
        if (keys.length > READ_POS_MAX) {
            keys.sort(function (a, b) { return (all[b].t || 0) - (all[a].t || 0); });
            for (let i = READ_POS_MAX; i < keys.length; i++) delete all[keys[i]];
        }
        localStorage.setItem(READ_POS_KEY, JSON.stringify(all));
    } catch (e) { /* 隐私模式等场景忽略 */ }
}

function getReadPosition(url) {
    const all = getReadPositions();
    const v = all[url];
    if (!v) return 0;
    return typeof v === 'number' ? v : (v.r || 0);
}

function renderHomeResume() {
    const button = document.getElementById('homeResume');
    if (!button) return;
    const entries = Object.entries(getReadPositions())
        .filter(([url, v]) => v && typeof v === 'object' && MAGAZINES[v.m] && v.title && v.r > 0.05 && v.r < 0.95)
        .sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
    const latest = entries[0];
    button.hidden = !latest;
    if (!latest) return;
    button.dataset.url = latest[0];
    button.dataset.mag = latest[1].m;
    document.getElementById('homeResumeTitle').textContent = latest[1].title;
    document.getElementById('homeResumeProgress').textContent = Math.round(latest[1].r * 100) + '%';
}

async function openHomeResume() {
    const button = document.getElementById('homeResume');
    if (!button || !MAGAZINES[button.dataset.mag] || !button.dataset.url) return;
    const mag = button.dataset.mag;
    const url = button.dataset.url;
    const savedRatio = getReadPosition(url);
    enterMagazine(mag);
    const meta = await loadMagMeta(mag);
    if (state.currentMag !== mag || !meta.some(a => a.u === url)) return;
    await showArticle(encodeURIComponent(url));
    continueReading(savedRatio);
}

/* 滚动时按 1.5 秒节流记录进度 */
function maybeSaveReadPosition() {
    if (!document.body.classList.contains('article-active')) return;
    const now = Date.now();
    if (now - _lastPosSaveAt < 1500) return;
    _lastPosSaveAt = now;
    const url = state.currentArticleUrl;
    if (!url) return;
    if (getArticleEndScroll() !== null) saveReadPosition(url, getArticleProgressRatio());
}

function showContinueBanner(url) {
    const banner = document.getElementById('articleContinue');
    if (!banner) return;
    const ratio = getReadPosition(url);
    if (ratio > 0.15 && ratio < 0.9) {
        const pct = document.getElementById('articleContinuePct');
        if (pct) pct.textContent = Math.round(ratio * 100) + '%';
        banner.hidden = false;
    } else {
        banner.hidden = true;
    }
}

function continueReading(savedRatio) {
    const url = state.currentArticleUrl;
    if (!url) return;
    const ratio = typeof savedRatio === 'number' ? savedRatio : getReadPosition(url);
    const banner = document.getElementById('articleContinue');
    if (banner) banner.hidden = true;
    const go = function () {
        const endScroll = getArticleEndScroll();
        if (endScroll !== null) window.scrollTo({ top: Math.round(endScroll * ratio), behavior: 'smooth' });
    };
    go();
    // 正文可能还在异步加载，稍后按最终高度再校正一次
    setTimeout(go, 700);
}

function dismissContinue() {
    const banner = document.getElementById('articleContinue');
    if (banner) banner.hidden = true;
}

/* ===== 上下篇 / 相关阅读 ===== */

/* 按（年, 期, 抓取顺序）排好序的文章列表 */
function getOrderedMeta() {
    const ms = getMagState();
    if (!ms) return [];
    if (!ms._ordered || ms._orderedLen !== ms.meta.length) {
        const arr = ms.meta.map(function (a, i) { return { a: a, i: i }; });
        arr.sort(function (x, y) {
            if (x.a.y !== y.a.y) return x.a.y - y.a.y;
            if (x.a.i !== y.a.i) return x.a.i - y.a.i;
            return x.i - y.i;
        });
        ms._ordered = arr;
        ms._orderedLen = ms.meta.length;
    }
    return ms._ordered;
}

function issueLabel(a) {
    const ci = (a.i >= 1 && a.i <= 24) ? CN[a.i - 1] : a.i;
    return a.y + '年第' + ci + '期';
}

/* 取当前文章的上一篇 / 下一篇（供文末导航与键盘 ←/→ 共用） */
function getArticleNeighbours(url) {
    const ms = getMagState();
    if (!ms) return { prev: null, next: null, pos: -1, ordered: [] };
    const ordered = getOrderedMeta();
    let pos = -1;
    for (let i = 0; i < ordered.length; i++) {
        if (ordered[i].a.u === url) { pos = i; break; }
    }
    const prev = pos > 0 ? ordered[pos - 1].a : null;
    const next = (pos >= 0 && pos < ordered.length - 1) ? ordered[pos + 1].a : null;
    return { prev: prev, next: next, pos: pos, ordered: ordered };
}

function renderArticleFooter(url, cur) {
    const ms = getMagState();
    const footer = document.getElementById('articleFooter');
    const navEl = document.getElementById('articleNav');
    if (!ms || !footer || !navEl) return;

    const nb = getArticleNeighbours(url);
    const ordered = nb.ordered;
    const pos = nb.pos;
    const next = nb.next;
    const crossesIssue = next && (next.y !== cur.y || next.i !== cur.i);
    const nextLabel = crossesIssue ? (next.y < cur.y || (next.y === cur.y && next.i < cur.i) ? '上期' : '下期') : '下一篇';
    const nextAria = crossesIssue ? '继续阅读' + issueLabel(next) : '下一篇文章';
    const issueArticles = ordered.filter(item => item.a.y === cur.y && item.a.i === cur.i);
    const issueMenu = document.getElementById('readingIssueMenu');
    issueMenu.innerHTML = '<div class="reading-issue-heading"><strong>' + escHtml(MAGAZINES[state.currentMag].name) + ' · ' + issueLabel(cur) + '</strong><span>' + issueArticles.length + ' 篇</span></div>' +
        '<div class="reading-issue-list">' + issueArticles.map((item, index) => {
            const a = item.a;
            const active = a.u === url;
            return '<button type="button" class="reading-issue-item' + (active ? ' active' : '') + '" data-url="' + encodeURIComponent(a.u) + '"' + (active ? ' aria-current="page"' : '') + '>' +
                '<span class="reading-issue-number">' + String(index + 1).padStart(2, '0') + '</span><span class="reading-issue-title">' + escHtml(a.t) + '</span></button>';
        }).join('') + '</div>';
    issueMenu.querySelectorAll('[data-url]').forEach(btn => btn.addEventListener('click', () => showArticle(btn.dataset.url, true)));

    let html = '<button class="ap-bottom-home" type="button" onclick="navigateFromReader(\'home\')" aria-label="网站首页" title="网站首页">' + svgIcon('i-home') + '<span>网站首页</span></button>' +
        '<button class="ap-bottom-magazine" type="button" onclick="navigateFromReader(\'magazine\')" aria-label="杂志首页" title="杂志首页">' + svgIcon('i-book') + '<span>杂志首页</span></button>' +
        '<button class="ap-bottom-directory" id="articleIssueBtn" type="button" onclick="toggleIssueContents()" aria-label="本期目录" title="本期目录" aria-expanded="false" aria-controls="readingIssueMenu">' + svgIcon('i-list') + '<span>目录</span></button>' +
        '<button class="ap-bottom-settings" id="articleSettingsBtn" type="button" onclick="toggleArticleSettings(event)" aria-label="阅读设置" title="阅读设置" aria-expanded="false" aria-controls="readingOperationMenu">' + svgIcon('i-sliders') + '<span>设置</span></button>' +
        '<button class="ap-bottom-next" type="button" aria-label="' + nextAria + '" title="' + nextAria + '"' + (next ? ' data-url="' + encodeURIComponent(next.u) + '"' : ' disabled') + '>' + svgIcon('i-arrow-right') + '<span>' + nextLabel + '</span></button>';
    navEl.innerHTML = html;
    closeReadingTrays();

    navEl.querySelectorAll('[data-url]').forEach(function (btn) {
        btn.addEventListener('click', function () {
            showArticle(btn.getAttribute('data-url'), true);
        });
    });

    renderRelatedArticles(cur, pos, ordered);

    footer.hidden = false;
    document.getElementById('readingDock').hidden = false;
}

/* ===== 相关阅读：标题语义相似度 =====

 * 旧算法只看"同板块 + 在有序列表里离得近"，结果经常推出来同板块但主题完全
 * 不相干的文章（《求是》"评论"板块下有 499 篇，评论的对象各不相同）。
 *
 * 新算法以**标题关键词重合度**为主信号：
 *   1. 标题切成二元组（相邻两字），英文数字按单词切；
 *   2. 用本刊全部标题算 IDF —— "中国""发展""建设"这类高频套话权重被压低，
 *      真正体现主题的词（"反腐败""脱贫攻坚""从严治党"）权重高；
 *   3. IDF 加权余弦相似度作主分，再叠加同板块、同作者、同期的附加分；
 *   4. 标题本身没有信息量的条目（"本期导读""本期重点推荐""网站声明"）大幅降权。
 */

/* 标题取词：中文按相邻两字切，英文/数字按单词切。
 * 不引入分词库 —— 党刊标题多为长句，二元组对主题词的区分度已经够用，且零依赖。 */
function titleTokens(title) {
    const raw = String(title || '').toLowerCase();
    const tokens = [];
    const words = raw.match(/[a-z][a-z0-9]{1,}/g);
    if (words) {
        for (let i = 0; i < words.length; i++) tokens.push(words[i]);
    }
    const chunks = raw.split(/[^一-龥]+/);
    for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (!c) continue;
        if (c.length === 1) { tokens.push(c); continue; }
        for (let j = 0; j + 1 < c.length; j++) tokens.push(c.slice(j, j + 2));
    }
    return tokens;
}

/* 标题本身没有检索价值的标题（各期导语、声明之类），做推荐时要压下去 */
const NOISE_TITLES = ['本期导读', '本期要目', '本期重点推荐', '网站声明', '目录', '征稿启事'];
function isNoiseTitle(title) {
    const s = String(title || '').replace(/[\s　 ]+/g, '');
    return NOISE_TITLES.indexOf(s) >= 0;
}

/* 建标题的 TF-IDF 向量索引（按刊物缓存，只算一次） */
function getTitleIndex(ms) {
    if (!ms._titleIdx || ms._titleIdxLen !== ms.meta.length) {
        const N = ms.meta.length;
        const df = Object.create(null);
        const vecs = new Array(N);
        const cards = new Array(N);
        for (let i = 0; i < N; i++) {
            const toks = titleTokens(ms.meta[i].t);
            const tf = Object.create(null);
            for (let j = 0; j < toks.length; j++) tf[toks[j]] = (tf[toks[j]] || 0) + 1;
            vecs[i] = tf;
            cards[i] = toks.length;
            for (const tk in tf) df[tk] = (df[tk] || 0) + 1;
        }
        const idf = Object.create(null);
        for (const tk in df) idf[tk] = Math.log(1 + N / df[tk]);
        const norms = new Array(N);
        for (let i = 0; i < N; i++) {
            const tf = vecs[i];
            let sum = 0;
            for (const tk in tf) {
                const w = (1 + Math.log(tf[tk])) * idf[tk];
                tf[tk] = w;
                sum += w * w;
            }
            norms[i] = Math.sqrt(sum) || 1;
        }
        ms._titleIdx = { vecs: vecs, norms: norms, cards: cards };
        ms._titleIdxLen = N;
    }
    return ms._titleIdx;
}

/* IDF 加权余弦相似度 */
function titleSimilarity(idx, i, j) {
    const A = idx.vecs[i];
    const B = idx.vecs[j];
    if (!A || !B) return 0;
    /* 遍历 token 较少的一侧 */
    const smallIsA = idx.cards[i] <= idx.cards[j];
    const small = smallIsA ? A : B;
    const large = smallIsA ? B : A;
    let dot = 0;
    for (const tk in small) {
        const v = large[tk];
        if (v !== undefined) dot += small[tk] * v;
    }
    return dot / (idx.norms[i] * idx.norms[j]);
}

function renderRelatedArticles(cur, pos, ordered) {
    const relEl = document.getElementById('articleRelated');
    if (!relEl || !cur) { if (relEl) relEl.hidden = true; return; }

    const ms = getMagState();
    const idx = ms ? getTitleIndex(ms) : null;
    const curI = (ordered[pos] && ordered[pos].i >= 0) ? ordered[pos].i : -1;

    const curSec = normalizeSection(cur.s);
    const curAuthor = cur.a || '';
    const curYear = cur.y;
    const curIssue = cur.i;

    const scored = [];
    for (let k = 0; k < ordered.length; k++) {
        if (k === pos) continue;
        const a = ordered[k].a;
        if (isNoiseTitle(a.t)) continue;   /* "本期导读""网站声明"这类没有推荐价值 */
        const sim = (idx && curI >= 0) ? titleSimilarity(idx, curI, ordered[k].i) : 0;
        if (sim <= 0) continue;              /* 标题毫无重合，不算相关 */
        /* 相似度是主信号（×10），板块/作者/期次只作次级信号 ——
           否则同板块但主题完全不同的文章会挤掉真正相关的 */
        let score = sim * 10;
        const aSec = normalizeSection(a.s);
        if (aSec === curSec && curSec !== OTHER_SECTION) score += 0.3;
        if (curAuthor && a.a === curAuthor) score += 0.25;
        if (a.y === curYear && a.i === curIssue) score += 0.2;
        else if (a.y === curYear) score += 0.1;
        scored.push({ a: a, score: score, sim: sim });
    }
    scored.sort(function (x, y) { return y.score - x.score; });

    let picks = scored.slice(0, 3);

    /* 标题完全无重合时兜底：补同板块里离得最近的几篇 */
    if (picks.length < 3 && curSec !== OTHER_SECTION) {
        const used = picks.map(function (p) { return p.a.u; });
        for (let k = 0; k < ordered.length && picks.length < 3; k++) {
            if (k === pos) continue;
            const a = ordered[k].a;
            if (normalizeSection(a.s) !== curSec) continue;
            if (used.indexOf(a.u) >= 0) continue;
            used.push(a.u);
            picks.push({ a: a, score: 0, sim: 0 });
        }
    }
    if (picks.length === 0) { relEl.hidden = true; return; }

    let html = '<div class="ap-related-heading"><span class="ap-related-kicker">KEEP READING</span><h2 class="ap-related-title">相关阅读</h2></div><div class="ap-related-list">';
    picks.forEach(function (x) {
        const sec = sectionLabel(x.a.s);
        const metaTxt = issueLabel(x.a) + (sec ? ' · ' + escHtml(sec) : '');
        html += '<button type="button" class="ap-related-item" data-url="' + encodeURIComponent(x.a.u) + '">' +
            '<span class="ap-related-copy"><strong class="ap-related-name">' + escHtml(x.a.t) + '</strong>' +
            '<small class="ap-related-meta">' + escHtml(MAGAZINES[state.currentMag].name) + ' · ' + metaTxt + '</small></span>' +
            '<span class="ap-related-arrow" aria-hidden="true">↗</span></button>';
    });
    html += '</div>';
    relEl.innerHTML = html;
    relEl.hidden = false;

    relEl.querySelectorAll('.ap-related-item[data-url]').forEach(function (item) {
        item.addEventListener('click', function () {
            showArticle(item.getAttribute('data-url'), true);
        });
    });
}

/* ===== 分享文章；系统分享不可用时展示显式分享选项 ===== */
async function shareArticleLink() {
    if (!state.currentMag || !state.currentArticleUrl) return;
    closeShareOptions();
    const title = articleElement('articleTitle')?.textContent || document.title;
    const shareUrl = new URL('/share/', window.location.origin);
    shareUrl.searchParams.set('m', state.currentMag);
    shareUrl.searchParams.set('u', state.currentArticleUrl);
    const url = shareUrl.href;
    if (typeof navigator.share === 'function') {
        try { await navigator.share({ title: title, url: url }); return; }
        catch (error) { if (error.name === 'AbortError') return; }
    }
    showShareOptions(title, url);
}

function showShareOptions(title, url) {
    const sheet = document.getElementById('shareSheet');
    if (!sheet) return;
    closeReadingTrays();
    document.getElementById('shareSheetTitle').textContent = title;
    document.getElementById('shareSheetUrl').value = url;
    document.getElementById('shareSheetCopy').textContent = '复制链接';
    sheet.hidden = false;
}

function closeShareOptions() {
    const sheet = document.getElementById('shareSheet');
    if (sheet) sheet.hidden = true;
}

async function copyShareOptionLink() {
    const sheet = document.getElementById('shareSheet');
    if (!sheet || sheet.hidden) return;
    const url = document.getElementById('shareSheetUrl').value;
    let copied = false;
    try {
        if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); copied = true; }
    } catch (_) { /* Try the selection fallback below. */ }
    if (!copied) copied = fallbackCopyText(url);
    document.getElementById('shareSheetCopy').textContent = copied ? '已复制' : '复制失败';
}

document.addEventListener('click', function (event) {
    const sheet = document.getElementById('shareSheet');
    if (!sheet || sheet.hidden || sheet.contains(event.target)) return;
    if (event.target.closest('#articleCopyBtn, #speechShare')) return;
    closeShareOptions();
});
document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeShareOptions();
});
window.addEventListener('hashchange', closeShareOptions);

/* 非安全上下文（http）或老浏览器下的复制兜底 */
function fallbackCopyText(text) {
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', 'readonly');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const copied = document.execCommand('copy');
        document.body.removeChild(ta);
        return copied;
    } catch (e) { return false; }
}

/* ===== 快捷键：/ 与 Ctrl/⌘+K 聚焦搜索 ===== */
function toggleMagazineSearch(forceOpen) {
    const open = typeof forceOpen === 'boolean' ? forceOpen : !document.body.classList.contains('mag-search-open');
    document.body.classList.toggle('mag-search-open', open);
    const button = document.getElementById('magSearchToggle');
    if (button) button.setAttribute('aria-expanded', String(open));
    if (open) {
        const input = document.getElementById('searchInput');
        if (input) { input.focus(); input.select(); }
    }
    updateStickyOffsets();
}
function focusSearch() {
    if (!state.currentMag) return;                    // 首页没有搜索框
    const input = document.getElementById('searchInput');
    if (!input) return;
    const inOverlay = document.body.classList.contains('article-active') ||
        document.body.classList.contains('section-active') ||
        document.body.classList.contains('about-active');
    if (inOverlay) {
        goBack();                                    // 先退回杂志视图
        setTimeout(function () {
            const i = document.getElementById('searchInput');
            if (i) toggleMagazineSearch(true);
        }, 150);
        return;
    }
    toggleMagazineSearch(true);
}

/* ===== 关于页面 ===== */
function showAboutPage() {
    document.body.classList.add('about-active');
    window.scrollTo(0, 0);
    if ((!history.state || !history.state.about) && !location.hash.includes('&about')) {
        const magParam = state.currentMag || (document.body.classList.contains('speech-active') ? 'speeches' : null);
        if (magParam) {
            history.pushState({ about: true, mag: magParam }, '', `#m=${magParam}&about`);
        } else {
            history.pushState({ about: true }, '', '#about');
        }
    }
}

function closeAboutPage() {
    document.body.classList.remove('about-active');
}

/* ===== 阅读进度环 ===== */
const RING_CIRCUMFERENCE = 2 * Math.PI * 21; // r=21
function getArticleEndScroll() {
    const body = articleElement('articleBody');
    if (!body || !body.lastElementChild) return null;
    if (body.querySelector && body.querySelector('.article-loading, .no-body')) return null;
    const end = body.lastElementChild.getBoundingClientRect().bottom + window.scrollY;
    const dock = document.getElementById('readingDock');
    const dockSpace = dock && !dock.hidden ? Math.max(0, window.innerHeight - dock.getBoundingClientRect().top) : 0;
    return Math.max(0, end - window.innerHeight + dockSpace);
}

function getArticleProgressRatio() {
    const endScroll = getArticleEndScroll();
    if (endScroll === null) return 0;
    if (endScroll === 0) return 1;
    return Math.min(1, Math.max(0, window.scrollY / endScroll));
}

function updateReadingProgress() {
    if (!document.body.classList.contains('article-active')) return;
    const scrollTop = window.scrollY;
    const pct = getArticleProgressRatio();
    // 更新进度环
    const ring = articleElement('progressRingFg');
    if (ring) ring.style.strokeDashoffset = RING_CIRCUMFERENCE * (1 - pct);
    // 返回顶部按钮：滚动超过 300px 时显示
    const btn = document.getElementById('backToTopBtn');
    if (btn) btn.classList.toggle('show', scrollTop > 300);
    // 记录阅读位置（内部按 1.5 秒节流）
    maybeSaveReadPosition();
}

function scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ===== Markdown 渲染 ===== */
/* 允许的 HTML 标签白名单（匹配标签名，不含 < >） */
const SAFE_TAG_NAMES = /^(div|span|p|br|strong|em|b|i|img|a|blockquote|ul|ol|li|table|tr|td|th|tbody|thead|hr|sub|sup|center|h[1-6]|figure|figcaption|font|u|s|del|ins|mark|small|big)$/i;
/* 允许的属性白名单 */
const SAFE_ATTRS = /^(style|class|src|alt|href|title|align|width|height|colspan|rowspan|target|rel|color|size|face|id)$/i;

function sanitizeHtmlTag(tag) {
    // 提取标签名
    const m = tag.match(/^<\/?([a-zA-Z0-9]+)/);
    if (!m) return escHtml(tag);
    const tagName = m[1].toLowerCase();
    if (!SAFE_TAG_NAMES.test(tagName)) return escHtml(tag);
    // 闭标签直接返回
    if (tag.startsWith('</')) return `</${tagName}>`;
    // 开标签：过滤属性
    let attrs = '';
    const attrRegex = /\s([a-zA-Z-]+)\s*=\s*"([^"]*)"/g;
    let am;
    while ((am = attrRegex.exec(tag)) !== null) {
        if (SAFE_ATTRS.test(am[1])) {
            attrs += ` ${am[1].toLowerCase()}="${am[2]}"`;
        }
    }
    const selfClose = tag.endsWith('/>') ? ' /' : '';
    return `<${tagName}${attrs}${selfClose}>`;
}

function processInlineMarkdown(text) {
    // 按HTML标签分割，保留标签
    const parts = text.split(/(<[^>]+>)/g);
    let result = '';
    for (const part of parts) {
        if (part.startsWith('<') && part.endsWith('>')) {
            result += sanitizeHtmlTag(part);
        } else {
            // 普通文本：先转义，再处理 markdown 格式
            let escaped = escHtml(part);
            // 处理图片 ![alt](url) —— 必须在链接之前处理
            escaped = escaped.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
                return `<img src="${url}" alt="${alt}">`;
            });
            // 处理链接 [text](url)
            escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => {
                return `<a href="${url}" target="_blank" rel="noopener">${txt}</a>`;
            });
            // 先处理 **粗体**
            escaped = escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
            // 再处理 *斜体*
            escaped = escaped.replace(/\*(.+?)\*/g, '<em>$1</em>');
            result += escaped;
        }
    }
    return result;
}

/* 检测中文数字标题（一、二、三、...十、十一、... + 、） */
function isChineseHeading(text) {
    // 匹配：一、二、三、...十、十一、十二、... + 、 + 后续内容
    // 或：第一章/第一节/第一部分 等
    // 或：（一）（二）（三） 开头
    return /^[一二三四五六七八九十]{1,3}、/.test(text) ||
           /^[（(][一二三四五六七八九十]{1,3}[）)]/.test(text) ||
           /^第[一二三四五六七八九十百]{1,4}[章节部分条]/.test(text);
}

function renderMarkdown(md, articleTitle) {
    if (!md) return '';
    // 统一换行符：CRLF/CR -> LF
    md = md.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    // 合并 3+ 连续换行为 2 个（段落分隔）
    md = md.replace(/\n{3,}/g, '\n\n');
    const paras = md.split('\n\n');
    let html = '';
    paras.forEach((p, index) => {
        p = p.trim();
        if (!p) return;
        // 新版来源页会把文章标题再放进正文，阅读页已有独立标题。
        if (index === 0 && articleTitle) {
            const plain = p.replace(/<[^>]*>/g, '').replace(/\*\*/g, '').replace(/[#※\s　]/g, '');
            if (plain === articleTitle.replace(/[#※\s　]/g, '')) return;
        }
        // 保留原文居中，避免首行缩进把署名推向右侧。
        const aligned = p.match(/^<(div|p|center)\b([^>]*)>([\s\S]*)<\/\1>$/i);
        if (aligned && (aligned[1].toLowerCase() === 'center' ||
            /text-align\s*:\s*center\b|\balign\s*=\s*["']?center\b/i.test(aligned[2])) && !/<(?:div|p|table)\b/i.test(aligned[3])) {
            const inner = aligned[3].trim().replace(/^(\*\*|<strong>|<b>)\s+|\s+(\*\*|<\/strong>|<\/b>)$/gi, '$1$2');
            html += '<div class="source-center">' + processInlineMarkdown(inner) + '</div>';
            return;
        }
        if (p.startsWith('![') || p.startsWith('**![')) {
            html += processInlineMarkdown(p);
            return;
        }
        if (p.startsWith('### ')) {
            html += '<p class="md-subheading">' + processInlineMarkdown(p.substring(4)) + '</p>';
        } else if (p.startsWith('## ')) {
            html += '<p class="md-heading">' + processInlineMarkdown(p.substring(3)) + '</p>';
        } else if (p.startsWith('# ')) {
            html += '<p class="md-heading">' + processInlineMarkdown(p.substring(2)) + '</p>';
        } else if (p.startsWith('<div') || p.startsWith('<img') || p.startsWith('<table') || p.startsWith('<figure') || p.startsWith('<a ')) {
            // 块级 HTML 元素直接输出，不包裹 <p>
            html += processInlineMarkdown(p);
        } else {
            let processed = processInlineMarkdown(p);
            if (processed.startsWith('<strong>') && processed.endsWith('</strong>') &&
                processed.indexOf('<strong>') === processed.lastIndexOf('<strong>')) {
                const label = p.slice(2, -2).trim();
                const heading = label.length <= 70 && !/[。！？]$/.test(label);
                if (heading) {
                    html += '<p class="md-heading">' + processed + '</p>';
                } else if (label.length <= 70 || /^【\s*(摘\s*要|关键词)/.test(label)) {
                    html += '<p class="md-subheading">' + processed + '</p>';
                } else {
                    // 旧网页有时把小标题和整段正文都放进同一个 <strong>。
                    // 只保留开头短句的强调，正文恢复普通字重。
                    const lead = label.match(/^(.{2,45}?[。！？：:])(.{20,})$/);
                    html += '<p>' + (lead
                        ? '<strong>' + processInlineMarkdown(lead[1]) + '</strong>' + processInlineMarkdown(lead[2])
                        : processInlineMarkdown(label)) + '</p>';
                }
            } else if (isChineseHeading(p)) {
                // 编号与正文同段时，只强调编号后的短标题。
                const lead = p.length > 90 && p.match(/^(.{2,60}?[。！？：:])(.{20,})$/);
                html += lead
                    ? '<p><strong>' + processInlineMarkdown(lead[1]) + '</strong>' + processInlineMarkdown(lead[2]) + '</p>'
                    : '<p class="' + (p.length <= 90 ? 'md-subheading' : '') + '">' + processed + '</p>';
            } else {
                html += '<p>' + processed + '</p>';
            }
        }
    });
    return html;
}

/* ===== 板块视图 ===== */
/* ===== 板块名归一化 =====

 * 抓取时同一个板块可能写成三种样子：「目 录」（全角空格）、「目 录」（半角空格）、
 * 「目 录」（不换行空格），页面里会渲染成三个重复的板块卡片；
 * 另有一批文章根本没抓到板块名（空字符串），会渲染成一个没有名字的空白卡片。
 *
 * 这里统一规则：去掉所有空白字符后比较；去完后为空的统一归入「其他」。
 * 归一化后的名字用作板块标识（URL 参数、筛选条件、相关阅读的同板块判断），
 * 因此所有用到板块名的地方都必须走这个函数，不能直接读 meta 里的原始值。
 */
const OTHER_SECTION = '未分栏目';

function normalizeSection(name) {
    const s = String(name == null ? '' : name).replace(/[\s　 ]+/g, '');
    /* 「目录」是抓取脚本的兜底值（来源站并没有这个栏目），同样归到未分栏目 */
    if (!s || s === '目录') return OTHER_SECTION;
    return s;
}

/* 板块显示名：来源站没给栏目信息的文章不要显示板块名。
   显示成"未分栏目"会让人以为它们真属于某个栏目，不如这一段干脆不出现。 */
function sectionLabel(name) {
    const s = normalizeSection(name);
    return s === OTHER_SECTION ? '' : s;
}

function renderSections() {
    const meta = getMeta();
    const counter = {};
    meta.forEach(a => {
        const key = normalizeSection(a.s);
        counter[key] = (counter[key] || 0) + 1;
    });
    const sorted = Object.entries(counter).sort((a, b) => b[1] - a[1]);

    const container = document.getElementById('sectionContent');
    let html = '';
    sorted.forEach(([name, count]) => {
        /* 未分栏目不是真板块：来源站（旧期）已不再提供栏目信息，
           给个 title 说明，免得读者以为求是真有个叫"未分栏目"的栏目 */
        const tip = name === OTHER_SECTION
            ? ' title="来源站未提供这部分文章的栏目信息（2019—2025 年的目录页已下线栏目结构），按期浏览请用「目录」"'
            : '';
        html += `<button type="button" class="section-card"${tip} onclick="showSectionPage('${encodeURIComponent(name)}')">
            <span class="sc-name">${escHtml(name)}</span>
            <span class="sc-count">${count}<span class="sc-unit">篇</span></span>
        </button>`;
    });
    container.innerHTML = html;
}

/* ===== 板块文章页面 ===== */
function showSectionPage(encName) {
    const name = normalizeSection(decodeURIComponent(encName));
    const meta = getMeta();
    const articles = meta.filter(a => normalizeSection(a.s) === name).sort((a, b) => b.y - a.y || a.i - b.i);

    document.getElementById('sectionPageName').textContent = name;
    const countEl = document.getElementById('sectionPageCount');
    countEl.textContent = `${articles.length} 篇文章`;
    /* 未分栏目：说明它不是求是真有的栏目，免得读者误以为"求是有个未分栏目" */
    countEl.title = name === OTHER_SECTION
        ? '来源站未提供这部分文章的栏目信息（2019—2025 年的目录页已下线栏目结构），按期浏览请用「目录」'
        : '';
    document.getElementById('sectionPageSearch').value = '';
    renderSectionPageBody(articles, '');

    document.body.classList.add('section-active');
    window.scrollTo(0, 0);

    const magParam = state.currentMag;
    if (!history.state || history.state.section !== encName) {
        history.pushState({ section: encName, mag: magParam }, '', `#m=${magParam}&s=${encName}`);
    }
}

function renderSectionPageBody(articles, query) {
    const body = document.getElementById('sectionPageBody');
    body.innerHTML = '';
    let filtered = articles;
    if (query) {
        const lq = query.toLowerCase();
        filtered = articles.filter(a => (a.t + ' ' + a.a).toLowerCase().includes(lq));
    }
    if (filtered.length === 0) {
        body.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-3);">未找到匹配文章</div>';
        return;
    }
    const yg = {};
    filtered.forEach(a => { if (!yg[a.y]) yg[a.y] = []; yg[a.y].push(a); });
    const years = Object.keys(yg).sort((a, b) => parseInt(b) - parseInt(a));
    let html = '';
    years.forEach(year => {
        const ya = yg[year];
        const ig = {};
        ya.forEach(a => { if (!ig[a.i]) ig[a.i] = []; ig[a.i].push(a); });
        const issues = Object.keys(ig).sort((a, b) => parseInt(b) - parseInt(a));
        html += `<div class="sp-year-group"><div class="sp-year-header">${year}年 (${ya.length}篇)</div>`;
        issues.forEach(iss => {
            const ia = ig[iss];
            const cin = parseInt(iss) <= 24 ? CN[parseInt(iss) - 1] : iss;
            html += `<div class="sp-issue-group"><div class="sp-issue-label">${cin}期</div>`;
            ia.forEach(a => {
                const author = a.a ? `<span class="author">｜${escHtml(a.a)}</span>` : '';
                const encUrl = encodeURIComponent(a.u);
                if (a.h) {
                    html += `<button type="button" class="sp-article" onclick="showArticle('${encUrl}')">${escHtml(a.t)}${author}</button>`;
                } else {
                    html += `<div class="sp-article no-body">${escHtml(a.t)}<span class="sp-no-body-tag">无全文</span>${author}</div>`;
                }
            });
            html += `</div>`;
        });
        html += `</div>`;
    });
    body.innerHTML = html;
}

function filterSectionPage() {
    const q = document.getElementById('sectionPageSearch').value.trim();
    const name = normalizeSection(document.getElementById('sectionPageName').textContent);
    const meta = getMeta();
    const articles = meta.filter(a => normalizeSection(a.s) === name).sort((a, b) => b.y - a.y || a.i - b.i);
    renderSectionPageBody(articles, q);
}

function closeSectionPage() {
    document.body.classList.remove('section-active');
}

/* ===== 目录视图 ===== */
function renderCatalog() {
    const container = document.getElementById('catalogContent');
    if (state.catalogRendered) return;
    const meta = getMeta();
    if (meta.length === 0) {
        state.catalogPending = true;
        container.innerHTML = '<div class="loading"><div>数据加载中...</div></div>';
        return;
    }
    const catalog = {};
    meta.forEach(a => {
        if (!catalog[a.y]) catalog[a.y] = {};
        if (!catalog[a.y][a.i]) catalog[a.y][a.i] = {};
        const secKey = normalizeSection(a.s);
        if (!catalog[a.y][a.i][secKey]) catalog[a.y][a.i][secKey] = [];
        catalog[a.y][a.i][secKey].push(a);
    });
    state.catalogData = catalog;
    const years = Object.keys(catalog).sort((a, b) => parseInt(b) - parseInt(a));
    const chevron = svgIcon('i-chevron');
    let html = '';
    years.forEach(year => {
        const issues = Object.keys(catalog[year]).sort((a, b) => parseInt(b) - parseInt(a));
        let total = 0;
        issues.forEach(ik => total += Object.values(catalog[year][ik]).reduce((s, arr) => s + arr.length, 0));
        html += `<div class="year-block collapsed" id="yb-${year}">
            <div class="yb-header" role="button" tabindex="0" aria-expanded="false" aria-controls="yb-body-${year}" data-year="${year}">
                <h3>${year}年</h3>
                <div class="yb-right">
                    <span class="yb-info">${issues.length}期 ｜ ${total}篇</span>
                    <span class="yb-toggle">${chevron}</span>
                </div>
            </div>
            <div class="yb-body" id="yb-body-${year}"></div>
        </div>`;
    });
    container.innerHTML = html;
    state.catalogRendered = true;

    // 事件委托：年份/期数/文章点击
    container.onclick = function(e) {
        const ybHeader = e.target.closest('.yb-header');
        if (ybHeader) {
            toggleYear(ybHeader.dataset.year);
            return;
        }
        const irHeader = e.target.closest('.ir-header');
        if (irHeader) {
            toggleIssue(irHeader.dataset.year, irHeader.dataset.issue);
            return;
        }
        const artItem = e.target.closest('.art-item');
        if (artItem) {
            showArticle(artItem.dataset.url);
            return;
        }
    };
    container.onkeydown = function(e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const header = e.target.closest('.yb-header, .ir-header');
        if (!header || !container.contains(header)) return;
        e.preventDefault();
        header.click();
    };

    // 自动展开第一年
    if (years.length > 0) {
        requestAnimationFrame(() => {
            toggleYear(years[0]);
            const newest = Object.keys(catalog[years[0]]).sort((a, b) => parseInt(b) - parseInt(a))[0];
            if (newest) toggleIssue(years[0], newest);
        });
    }
}

function toggleYear(year) {
    const block = document.getElementById(`yb-${year}`);
    if (!block) return;
    const body = document.getElementById(`yb-body-${year}`);
    const wasCollapsed = block.classList.contains('collapsed');
    block.classList.toggle('collapsed');
    const header = block.querySelector('.yb-header');
    if (header) header.setAttribute('aria-expanded', String(wasCollapsed));
    if (wasCollapsed && !state.catalogExpanded.has(`y-${year}`)) {
        state.catalogExpanded.add(`y-${year}`);
        const catalog = state.catalogData;
        const issues = Object.keys(catalog[year]).sort((a, b) => parseInt(b) - parseInt(a));
        const chevron = svgIcon('i-chevron');
        let html = '';
        issues.forEach(ik => {
            const secs = catalog[year][ik];
            const secNames = Object.keys(secs);
            let issueTotal = secNames.reduce((s, sn) => s + secs[sn].length, 0);
            const cin = parseInt(ik) <= 24 ? CN[parseInt(ik) - 1] : ik;
            html += `<div class="issue-row collapsed" id="ir-${year}-${ik}">
                <div class="ir-header" role="button" tabindex="0" aria-expanded="false" aria-controls="ir-body-${year}-${ik}" data-year="${year}" data-issue="${ik}">
                    <span class="ir-title">第${cin}期</span>
                    <div class="ir-right">
                        <span class="ir-count">${issueTotal}篇</span>
                        <span class="ir-toggle">${chevron}</span>
                    </div>
                </div>
                <div class="ir-body" id="ir-body-${year}-${ik}"></div>
            </div>`;
        });
        body.innerHTML = html;
    }
}

function toggleIssue(year, ik) {
    const row = document.getElementById(`ir-${year}-${ik}`);
    if (!row) return;
    const body = document.getElementById(`ir-body-${year}-${ik}`);
    const wasCollapsed = row.classList.contains('collapsed');
    row.classList.toggle('collapsed');
    const header = row.querySelector('.ir-header');
    if (header) header.setAttribute('aria-expanded', String(wasCollapsed));
    if (wasCollapsed && !state.catalogExpanded.has(`i-${year}-${ik}`)) {
        state.catalogExpanded.add(`i-${year}-${ik}`);
        const catalog = state.catalogData;
        const secs = catalog[year][ik];
        const secNames = Object.keys(secs);
        let html = '';
        secNames.forEach(sn => {
            const arts = secs[sn];
            /* 未分栏目这一组不显示小标题（没有栏目名可写），直接列文章 */
            const titleHtml = sn === OTHER_SECTION
                ? ''
                : `<div class="sg-title">${escHtml(sn)} <span class="count">(${arts.length}篇)</span></div>`;
            html += `<div class="sec-group">${titleHtml}`;
            arts.forEach(a => {
                const au = a.a ? ` <span class="ai-author">｜${escHtml(a.a)}</span>` : '';
                const encUrl = encodeURIComponent(a.u);
                const isCurrent = state.lastCatalogArticle && state.lastCatalogArticle.mag === state.currentMag && state.lastCatalogArticle.url === a.u;
                html += `<button type="button" class="art-item${isCurrent ? ' is-current' : ''}" data-url="${encUrl}"${isCurrent ? ' aria-current="page"' : ''}>${escHtml(a.t)}${au}</button>`;
            });
            html += `</div>`;
        });
        body.innerHTML = html;
        // 不再预加载整年正文：文章页优先读单篇 markdown，
        // 万一缺失时按需加载"该期"分片即可（约 200 KB）。
    }
}

/* ===== 收藏视图 ===== */
/* 收藏可能来自任意一本杂志，而首页现在只加载 counts.json（不再预载三本 meta.json），
   所以这里在真正需要时才把对应杂志的 meta.json 补齐。 */
async function renderFavorites() {
    ReaderTools.book(document.getElementById('magBook'), document.getElementById('favoritesContent'),
        note => openCrossMagArticle(note.mag, encodeURIComponent(note.url)));
    const container = document.getElementById('favoritesContent');
    if (state.favorites.length === 0) {
        container.innerHTML = `<div class="fav-empty">
            <div class="fav-empty-icon">${svgIcon('i-bookmark')}</div>
            <div class="fav-empty-text">还没有收藏文章</div>
            <div class="fav-empty-hint">在文章详情中点击星标即可收藏</div>
        </div>`;
        return;
    }

    const collect = function () {
        const byUrl = new Map();
        for (const [mag, ms] of Object.entries(state.magCache)) {
            for (const a of ms.meta) byUrl.set(a.u, { ...a, mag });
        }
        return state.favorites.map(url => byUrl.get(url)).filter(Boolean);
    };

    let favArticles = collect();
    if (favArticles.length < state.favorites.length) {
        // 还有收藏没解析出来 —— 补齐各刊 meta.json
        container.innerHTML = '<div class="loading"><div class="spinner"></div><div>正在加载收藏列表...</div></div>';
        await Promise.all(Object.keys(MAGAZINES).map(k => loadMagMeta(k)));
        favArticles = collect();
    }

    let html = `<div class="fav-header">
        <div class="fh-count">${svgIcon('i-star-fill')} 已收藏 ${favArticles.length} 篇</div>
        <div class="fh-actions">
            <button onclick="exportFavorites()">导出</button>
            <button onclick="clearFavorites()">清空</button>
        </div>
    </div>`;

    favArticles.forEach(a => {
        const ci = a.i <= 24 ? CN[a.i - 1] : a.i;
        const encUrl = encodeURIComponent(a.u);
        html += `<div class="result-card saved-row" data-saved="${encUrl}">
            <button class="rc-fav-btn active" aria-label="取消收藏">${svgStar(true)}</button>
            <button type="button" class="result-card-main">
            <span class="rc-title">${escHtml(a.t)}</span>
            <span class="rc-meta">
                <span class="rc-tag">${a.y}年第${ci}期</span>
                ${sectionLabel(a.s) ? `<span class="rc-tag">${escHtml(sectionLabel(a.s))}</span>` : ''}
                ${a.a ? `<span class="rc-author">｜${escHtml(a.a)}</span>` : ''}
            </span></button>
        </div>`;
    });
    container.innerHTML = html;
    container.querySelectorAll('.saved-row').forEach((row, i) => {
        const a = favArticles[i];
        row.querySelector('.rc-meta').prepend(document.createTextNode(MAGAZINES[a.mag].name + ' · '));
        ReaderTools.savedRow(row, a.u, () => openCrossMagArticle(a.mag, row.dataset.saved), () => {
            if (isFavorite(a.u)) toggleFavorite(a.u);
            renderFavorites();
        });
    });
}

function exportFavorites() {
    const data = JSON.stringify(state.favorites, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'djyj_favorites.json';
    a.click();
    URL.revokeObjectURL(url);
}

function clearFavorites() {
    if (!confirm('清空四刊收藏的文章？划线和想法会保留。')) return;
    state.favorites = [];
    saveFavorites();
    renderFavorites();
}

/* ===== 导航 ===== */
function switchMode(mode) {
    state.currentMode = mode;
    state.isSearching = false;
    state.searchToken++;                 // 取消尚未结束的正文搜索
    document.getElementById('searchInput').value = '';
    document.querySelectorAll('.nav-tab, .bn-item[data-mode]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    appRoot.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const viewMap = { section: 'sectionView', catalog: 'catalogView', favorites: 'favoritesView' };
    const view = appElement(viewMap[mode]);
    if (view) view.classList.add('active');
    if (mode === 'section') renderSections();
    else if (mode === 'catalog') renderCatalog();
    else if (mode === 'favorites') renderFavorites();
    window.scrollTo(0, 0);
    requestAnimationFrame(updateStickyOffsets);
}

/* ===== 工具函数 ===== */
function escHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function highlightText(text, query) {
    if (!text || !query) return escHtml(text);
    const lt = text.toLowerCase();
    const lq = query.toLowerCase();
    let result = '';
    let lastIdx = 0;
    let idx = lt.indexOf(lq);
    while (idx >= 0) {
        result += escHtml(text.substring(lastIdx, idx));
        result += '<span class="hl">' + escHtml(text.substring(idx, idx + query.length)) + '</span>';
        lastIdx = idx + query.length;
        idx = lt.indexOf(lq, lastIdx);
    }
    result += escHtml(text.substring(lastIdx));
    return result;
}

/* ===== URL 路由解析 ===== */
function parseHash() {
    const hash = location.hash;
    if (!hash || hash === '#') return { page: 'home' };
    if (hash === '#about') return { page: 'about' };
    
    const params = new URLSearchParams(hash.substring(1));
    const mag = params.get('m');
    const articleRaw = params.get('a');
    const article = articleRaw != null ? parseInt(articleRaw, 10) : null;
    const section = params.get('s');
    const about = params.has('about');
    
    if (mag === 'speeches') return { page: 'speeches', about };
    if (!mag) return { page: 'home' };
    return { page: 'magazine', mag, article, section, about };
}

/* ===== 初始化 ===== */
/* ===== PWA：Service Worker / 离线提示 / 新版本提示（P2-1） ===== */
function updateOnlineStatus() {
    if (navigator.onLine) document.body.classList.remove('is-offline');
    else document.body.classList.add('is-offline');
}

/* 离线状态监听放在顶层：密码门阶段就该提示离线，而不是等进入系统后 */
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);
updateOnlineStatus();

function showUpdateToast() {
    const toast = document.getElementById('updateToast');
    if (!toast || toast.classList.contains('show')) return;
    toast.classList.add('show');
    toast.addEventListener('click', () => { location.reload(); }, { once: true });
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // Service Worker 仅在安全上下文可用（https 或 localhost）
    const host = location.hostname;
    const secure = location.protocol === 'https:' ||
        host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    if (!secure) return;

    // 用版本号注册：版本一变就装上新的 Service Worker，由它清掉旧缓存，
    // 保证不会把上一期的 meta / 索引当新数据用（版本常量与 index.html 共用同一个）
    navigator.serviceWorker.register('sw.js?v=' + DATA_VERSION).then(reg => {
        reg.addEventListener('updatefound', () => {
            const sw = reg.installing;
            if (!sw) return;
            sw.addEventListener('statechange', () => {
                // 已有旧 SW 在控制页面、且新 SW 装好 → 提示用户刷新
                if (sw.state === 'installed' && navigator.serviceWorker.controller) {
                    showUpdateToast();
                }
            });
        });
    }).catch(e => {
        console.warn('Service Worker 注册失败：', e);
    });
}

async function init() {
    document.getElementById('readingOperationMenu').prepend(document.getElementById('articleSettingsPanel'));
    loadFavorites();
    updateFavBadges();
    loadReadingSettings();
    initReadingSettingsListeners();
    renderHomeResume();
    const homeResume = document.getElementById('homeResume');
    if (homeResume) homeResume.addEventListener('click', openHomeResume);

    // 导航按钮
    document.querySelectorAll('.nav-tab, .bn-item[data-mode]').forEach(btn => {
        btn.addEventListener('click', () => switchMode(btn.dataset.mode));
    });

    // 搜索
    const searchInput = document.getElementById('searchInput');
    document.getElementById('searchBtn').addEventListener('click', performSearch);
    searchInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') performSearch();
    });
    document.getElementById('bodyOnly').addEventListener('change', performSearch);
    document.querySelectorAll('input[name="searchScope"]').forEach(r => {
        r.addEventListener('change', () => {
            syncScopeChecked();
            if (searchInput.value.trim()) performSearch();
        });
    });
    // Chrome 69 不支持 :has()，用 .checked 类同步搜索范围选中态
    syncScopeChecked();

    // 检索范围：本刊 / 三刊
    document.querySelectorAll('input[name="magScope"]').forEach(r => {
        r.addEventListener('change', () => {
            syncMagScopeChecked();
            const filters = document.getElementById('filters');
            if (filters) filters.classList.toggle('filters--all', getMagScope() === 'all');
            if (searchInput.value.trim()) performSearch();
        });
    });
    syncMagScopeChecked();

    // 主页三刊搜索浮层
    const gsInput = document.getElementById('globalSearchInput');
    document.querySelectorAll('[data-gs-mag]').forEach(btn => btn.addEventListener('click', function () {
        state.globalSearchMag = btn.dataset.gsMag;
        updateGlobalSearchScope();
        runGlobalSearch();
    }));
    if (gsInput) {
        let gsTimer = null;
        gsInput.addEventListener('input', function () {
            if (gsTimer) clearTimeout(gsTimer);
            gsTimer = setTimeout(runGlobalSearch, 150);
        });
        gsInput.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                if (gsTimer) clearTimeout(gsTimer);
                runGlobalSearch();
            } else if (e.key === 'Escape') {
                closeGlobalSearch();
            }
        });
    }
    // 点结果进文章前先收起浮层，否则浮层会盖在文章上面
    const gsResults = document.getElementById('globalSearchResults');
    if (gsResults) {
        gsResults.addEventListener('click', function () {
            closeGlobalSearch();
        });
    }
    document.getElementById('globalSearchMore').addEventListener('click', function () {
        state.globalSearchVisible = (state.globalSearchVisible || 80) + 80;
        renderGlobalSearchResults(document.getElementById('globalSearchInput').value.trim());
    });

    // "继续阅读"按钮
    const continueBtn = document.getElementById('articleContinueBtn');
    if (continueBtn) continueBtn.addEventListener('click', continueReading);

    // 键盘
    document.addEventListener('keydown', e => {
        if (document.querySelector('.note-sheet[open]')) return;
        if (e.key === 'Escape') {
            // 先关闭阅读目录或设置面板
            if (!document.getElementById('readingOperationMenu').hidden || !document.getElementById('readingIssueMenu').hidden) {
                closeReadingTrays();
                return;
            }
            // 搜索框内按 Esc：失焦并还原为上次已提交的查询词
            const si = document.getElementById('searchInput');
            if (si && document.activeElement === si) {
                si.blur();
                si.value = state.lastQuery || '';
                toggleMagazineSearch(false);
                return;
            }
            if (document.body.classList.contains('mag-search-open')) {
                toggleMagazineSearch(false);
                return;
            }
            if (document.body.classList.contains('article-active') ||
                document.body.classList.contains('section-active') ||
                document.body.classList.contains('about-active')) {
                goBack();
            }
            return;
        }

        // 输入状态下不劫持快捷键
        const t = e.target;
        const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' ||
            t.tagName === 'SELECT' || t.isContentEditable);

        // Ctrl/⌘ + K：聚焦搜索框
        if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
            e.preventDefault();
            focusSearch();
            return;
        }
        if (typing) return;

        // "/"：聚焦搜索框
        if (e.key === '/') {
            e.preventDefault();
            focusSearch();
            return;
        }

        // 文章页 ← / →（或 J / K）：上一篇 / 下一篇
        const panelOpen = document.getElementById('articleSettingsPanel');
        if (document.body.classList.contains('article-active') &&
            !(panelOpen && panelOpen.classList.contains('show')) && document.getElementById('readingIssueMenu').hidden &&
            (e.key === 'ArrowLeft' || e.key === 'ArrowRight' ||
             e.key === 'j' || e.key === 'J' || e.key === 'k' || e.key === 'K')) {
            const nb = getArticleNeighbours(state.currentArticleUrl);
            const isPrev = (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J');
            const target = isPrev ? nb.prev : nb.next;
            if (target) {
                e.preventDefault();
                showArticle(encodeURIComponent(target.u), true);
            }
        }
    });

    // History API
    window.addEventListener('popstate', e => {
        const route = parseHash();
        if (route.page !== 'speeches' || !location.hash.includes('&a=')) ReaderTools.reset();
        if (route.page === 'speeches') {
            enterSpeechLibrary(false).then(() => {
                if (location.hash.includes('&about')) showAboutPage();
            });
            return;
        }
        if (document.body.classList.contains('speech-active')) {
            document.body.classList.remove('speech-active', 'speech-page', 'reading', 'speech-reading');
            if (route.page === 'home') { renderHomeResume(); window.scrollTo(0, 0); }
            return;
        }
        if (document.body.classList.contains('article-active')) {
            closeArticlePage();
        } else if (document.body.classList.contains('section-active')) {
            closeSectionPage();
        } else if (document.body.classList.contains('about-active')) {
            closeAboutPage();
        } else if (state.currentMag && !(e.state && e.state.mag)) {
            // 从杂志页返回首页
            state.currentMag = null;
            document.documentElement.style.setProperty('--mag-color-base', '#8b0000');
            document.documentElement.style.setProperty('--mag-color-dark-base', '#8b0000');
            document.body.classList.remove('mag-active');
            renderHomeResume();
            window.scrollTo(0, 0);
        }
    });

    // 阅读进度
    window.addEventListener('scroll', updateReadingProgress, { passive: true });
    if (window.ResizeObserver) {
        new ResizeObserver(updateReadingProgress).observe(articleElement('articleBody'));
    }

    // 窗口尺寸变化时更新 sticky 偏移量
    window.addEventListener('resize', () => {
        clearTimeout(window._resizeTimer);
        window._resizeTimer = setTimeout(() => { updateStickyOffsets(); updateReadingProgress(); }, 150);
    });

    // 加载首页计数
    loadHomeCounts();

    // 注册 Service Worker（离线阅读）
    registerServiceWorker();

    // URL 路由
    const route = parseHash();
    if (route.page === 'speeches') {
        enterSpeechLibrary(false).then(() => { if (route.about) showAboutPage(); });
    } else if (route.page === 'magazine' && MAGAZINES[route.mag]) {
        enterMagazine(route.mag);
        if (route.about) {
            setTimeout(() => showAboutPage(), 500);
        } else if (route.article != null) {
            // route.article 是数字索引，需要转换为 URL 后调用 showArticle
            setTimeout(() => {
                const ms = state.magCache[route.mag];
                if (ms && ms.meta[route.article]) {
                    showArticle(encodeURIComponent(ms.meta[route.article].u));
                }
            }, 600);
        } else if (route.section) {
            setTimeout(() => showSectionPage(route.section), 500);
        }
    } else if (route.page === 'about') {
        setTimeout(() => showAboutPage(), 300);
    }
}

// 暴露给密码门模块：登录通过后再启动主应用
window.__app_init__ = init;

/* ===== 访问密码门（必须在 init 前通过） ===== */
(function() {
    'use strict';

    var STORAGE_KEY = 'djyj_gate_ok';
    var STORAGE_TS = 'djyj_gate_ts';
    var PASSWORD = '5255';
    // 默认 12 小时有效期；设为 0 表示关闭会话过期
    var TTL_MS = 12 * 60 * 60 * 1000;

    function isAuthed() {
        try {
            var ok = localStorage.getItem(STORAGE_KEY) === '1';
            if (!ok) return false;
            if (TTL_MS <= 0) return true;
            var ts = parseInt(localStorage.getItem(STORAGE_TS) || '0', 10);
            if (!ts) return false;
            return (Date.now() - ts) < TTL_MS;
        } catch (e) {
            return false;
        }
    }

    function setAuthed() {
        try {
            localStorage.setItem(STORAGE_KEY, '1');
            localStorage.setItem(STORAGE_TS, String(Date.now()));
        } catch (e) {}
    }

    function openGate() {
        var gate = document.getElementById('gate');
        if (gate) gate.classList.remove('gate--hidden');
        setTimeout(function() {
            var input = document.getElementById('gateInput');
            if (input) input.focus();
        }, 200);
        // 锁定背景滚动
        document.body.classList.add('gate-active');
    }

    function closeGate() {
        var gate = document.getElementById('gate');
        if (gate) gate.classList.add('gate--hidden');
        document.body.classList.remove('gate-active');
    }

    function shake(el) {
        if (!el) return;
        el.classList.remove('gate-shake');
        // 强制 reflow 触发动画
        void el.offsetWidth;
        el.classList.add('gate-shake');
    }

    function showHint(text, ok) {
        var hint = document.getElementById('gateHint');
        if (!hint) return;
        hint.textContent = text;
        hint.className = 'gate-hint' + (ok ? ' gate-hint--ok' : ' gate-hint--err');
    }

    function bind() {
        var form = document.getElementById('gateForm');
        var input = document.getElementById('gateInput');
        var toggle = document.getElementById('gateToggle');
        var wrap = document.getElementById('gateInputWrap');
        if (!form || !input) return;

        // 切换显示/隐藏密码
        if (toggle) {
            toggle.addEventListener('click', function() {
                if (input.type === 'password') {
                    input.type = 'text';
                    toggle.setAttribute('aria-label', '隐藏密码');
                    toggle.title = '隐藏密码';
                } else {
                    input.type = 'password';
                    toggle.setAttribute('aria-label', '显示密码');
                    toggle.title = '显示密码';
                }
                input.focus();
            });
        }

        // 输入时清空错误提示
        input.addEventListener('input', function() {
            if (input.classList.contains('gate-input--err')) {
                input.classList.remove('gate-input--err');
                showHint('', false);
            }
        });

        // 提交验证
        form.addEventListener('submit', function(e) {
            e.preventDefault();
            var val = input.value;
            if (val === PASSWORD) {
                setAuthed();
                input.classList.remove('gate-input--err');
                showHint('验证成功，正在进入...', true);
                setTimeout(closeGate, 300);
            } else {
                input.classList.add('gate-input--err');
                shake(wrap);
                showHint('密码错误，请重试', false);
                input.select();
            }
        });
    }

    function init() {
        if (isAuthed()) {
            // 已登录：直接隐藏
            var gate = document.getElementById('gate');
            if (gate) gate.classList.add('gate--hidden');
            document.body.classList.remove('gate-active');
            return;
        }
        bind();
        openGate();
    }

    // 把 init() 调用包在密码门之后
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() {
            init();
            // 触发真正的应用 init
            if (typeof window.__app_init__ === 'function') window.__app_init__();
        });
    } else {
        init();
        if (typeof window.__app_init__ === 'function') window.__app_init__();
    }
})();
