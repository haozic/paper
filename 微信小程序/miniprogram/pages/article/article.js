const fonts = require('../../utils/reading-fonts.js');
const clips = require('../../utils/excerpts.js');
const layout = require('../../utils/selection-layout.js');
const { articleId } = require('../../utils/article-id.js');
const { isDark, syncWindow } = require('../../utils/theme.js');
const net = require('../../utils/net.js');
const store = require('../../utils/store.js');
const render = require('../../utils/render.js');
const related = require('../../utils/related.js');
const { MAGAZINES } = require('../../utils/config.js');
const { issueLabel } = require('../../utils/format.js');
const nav = require('../../utils/nav.js');

/** 纸张配色，与网站 assets/js/app.js 的 PAPER_PRESETS 一致。深色模式下不生效。 */
const PAPER_PRESETS = {
  default: { bg: '#f3f0e8', text: '#2b2b28', text2: '#5c5d59', border: '#deddd5', panel:'rgba(248,246,239,.95)', track:'#e8e4da', surface:'#fffdf7' },
  warm: { bg: '#f3ecd7', text: '#3b3429', text2: '#756b58', border: '#ded3b6', panel:'rgba(248,241,221,.95)', track:'#e8dec4', surface:'#fff9e9' },
  white: { bg: '#ffffff', text: '#2b2726', text2: '#66605e', border: '#e9e9e9', panel:'rgba(255,255,255,.94)', track:'#ededf0', surface:'#ffffff' },
};

/** 页宽档位：小程序里正文栏宽度受屏幕限制，页宽实际体现为左右留白。
 *  留白取网页 assets/css/site.css 的 --article-gutter：窄 40px / 标准 18px / 宽 6px。 */
const WIDTHS = [
  { name: '窄', v: -1, pad: '40px' },
  { name: '标准', v: 0, pad: '18px' },
  { name: '宽', v: 1, pad: '6px' },
];

/**
 * 两位序号，与网页本期目录里的「01、02…」一致。
 * @param {number} n 序号
 * @returns {string}
 */
function twoDigits(n) {
  return n < 10 ? '0' + n : String(n);
}

const FONT_OPTIONS = [
  { v: 16, name: '小' }, { v: 18, name: '标准' }, { v: 20, name: '大' },
  { v: 24, name: '加大' }, { v: 28, name: '特大' },
];
const SPACING_OPTIONS = [
  { v: 1.6, name: '紧凑' }, { v: 1.8, name: '标准' }, { v: 2.05, name: '宽松' },
];

function withSavedOption(options, value) {
  if (options.some((option) => option.v === value)) return options;
  return options.concat({ v: value, name: '自定' }).sort((a, b) => a.v - b.v);
}

function articleShare(data) {
  const {article, mag, url} = data;
  if (!url || !Object.prototype.hasOwnProperty.call(MAGAZINES, mag)) return null;
  return {
    title: article && article.t,
    imageUrl: (mag === 'studytimes' ? 'https://paper.zhouhao.cn/data/studytimes/cover.jpg' : '/assets/share/' + mag + '.jpg'),
    query: 'mag=' + mag + '&url=' + encodeURIComponent(url),
  };
}

Page({
  data: {
    themeClass: require('../../utils/theme.js').initialClass(),
    paperBackground:PAPER_PRESETS.default.bg,
    navTop: 24,
    mag: 'qs',
    magName: '求是',
    url: '',
    sourceUrl: '',
    article: {},
    issueLabel: '',
    metaText: '',
    words: 0,
    blocks: [],
    failedImages: {},
    findText: '', hitCount: 0, hitNumber: 0, hitBlock: -1, hitPrefix: '',
    fontOptions:fonts.options, fontFace:'default', fontLabel:'系统默认', fontStyle:'', fontLoading:'', showFonts:false,
    bodyStyle: '',
    rootStyle: '',
    loading: true,
    showLoadingHint: false,
    error: '',
    stale: false,
    nativeSelection:false, selectionMode: 'annotation', selection: null, selectionActions: ['复制','划线','写想法'],
    progress: 0,
    showBackTop: false,
    resume: null,
    faved: false,
    prevUrl: '',
    prevTitle: '',
    nextUrl: '',
    nextTitle: '',
    related: [],
    issueArticles: [],
    showToc: false,
    panelTab:'issue', viewedNotes:[],
    showSettings: false,
    // 阅读设置：选项与取值对齐网页 index.html 的阅读设置面板
    fontSize: 18,
    fontSizes: FONT_OPTIONS,
    lineHeight: 1.8,
    lineHeights: SPACING_OPTIONS,
    width: 0,
    widths: WIDTHS,
    indent: 2,
    indents: [{ name: '缩进', v: 2 }, { name: '不缩进', v: 0 }],
    paper: 'default',
    papers: [{ name: '纸白', v: 'default', color: PAPER_PRESETS.default.bg }, { name: '米黄', v: 'warm', color: PAPER_PRESETS.warm.bg }, { name: '纯白', v: 'white', color: PAPER_PRESETS.white.bg }],
    theme: 'auto',
    themes: [{ name: '白天', v: 'light' }, { name: '夜晚', v: 'dark' }, { name: '跟随系统', v: 'auto' }],
  },

  onLoad(query) {
    this.setData({nativeSelection:!!(wx.canIUse && wx.canIUse('selection'))});
    if (wx.getStorageSync('reading-selection-mode') === 'system') this.setData({selectionMode:'system'});
    const mag = (query && query.mag) || 'qs';
    let url = (query && query.url) || '';
    try {
      if (!/^https?:\/\//i.test(url)) url = decodeURIComponent(url);
    } catch (e) { url = ''; }
    if (!url || !MAGAZINES[mag]) {
      this.setData({ mag: MAGAZINES[mag] ? mag : 'qs', loading: false, invalidLink: true, error: '文章链接无效' });
      return;
    }
    const pending = getApp().globalData.pendingExcerpt;
    if (query.excerpt) {
      this.targetExcerpt = pending && pending.id === query.excerpt ? pending : clips.all().find(x => x.id === query.excerpt);
      getApp().globalData.pendingExcerpt = null;
    }
    const pos = store.getReadPosition(url);
    this.savedPosition = pos;
    this.directEntry = !!this.targetExcerpt || query && (query.resume === '1' || /^\d+$/.test(query.paragraph));
    if (query && /^\d+$/.test(query.paragraph)) {
      if (query.find) {
        try { this.keyword = decodeURIComponent(query.find); } catch (e) { this.keyword = query.find; }
      }
      this.entryPosition = { anchor: { id: Number(query.paragraph), fraction: 0 } };
    } else if (query && query.resume === '1') {
      this.entryPosition = pos;
    }
    this.setData(Object.assign({ mag: mag, magName: MAGAZINES[mag] ? MAGAZINES[mag].name : mag, url: url, sourceUrl: url }, nav.metrics()));
    this.applySettings();
    this.loadArticle();
  },

  onReady() {
    this.measure();
  },

  onShow() {
    require('../../utils/history.js').resume(this);
    this.readerVisible = true;
    this.scheduleIssuePrefetch();
    const settings = store.getReadingSettings();
    const dark = isDark(settings.theme);
    if (this.data.theme !== settings.theme || this.data.paper !== settings.paper ||
        dark !== (this.data.themeClass === 'theme-dark')) this.applySettings();
    else syncWindow(dark,(PAPER_PRESETS[settings.paper] || PAPER_PRESETS.default).bg);
    const saved = fonts.find(settings.fontFace);
    if (saved.id !== this.data.fontFace && !this.data.fontLoading) this.requestFont(saved.id,false);
    if (this.cleanBlocks) this.refreshMarks();
  },

  onResize() {
    this.stopEdgeScroll();
    this.rememberLayoutAnchor();
    this.setData({...nav.metrics(), dragging:false}, () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (this.closed) return;
        this.measure();
        this.centerIssue();
        this.reflowSelection();
      }, 80);
    });
  },

  /**
   * 读本地阅读设置并套用到界面。
   */
  applySettings(active = true) {
    const s = store.getReadingSettings();
    const dark = isDark(s.theme);
    const preset = PAPER_PRESETS[s.paper] || PAPER_PRESETS.default;
    if (active) syncWindow(dark,preset.bg);
    // 纸张配色只在浅色模式下生效，深色模式由主题统一接管
    const rootStyle = dark ? '' : '--paper-bg:' + preset.bg + ';--paper-text:' + preset.text +
      ';--paper-text-2:' + preset.text2 + ';--paper-border:' + preset.border +
      ';--paper-panel:' + preset.panel + ';--bg-2:' + preset.track + ';--card:' + preset.surface +
      ';--glass:' + preset.panel + ';--glass-border:' + preset.border + ';--border:' + preset.border +
      ';--text-2:' + preset.text2 + ';--text:' + preset.text + ';--bg:' + preset.bg +
      ';background:' + preset.bg + ';color:' + preset.text + ';';
    const appearanceChanged = dark !== (this.data.themeClass === 'theme-dark');
    const indentChanged = this.data.indent !== s.indent;
    const next = {
      fontSize: s.fontSize,
      lineHeight: s.lineHeight,
      lineHeights: withSavedOption(SPACING_OPTIONS, s.lineHeight),
      fontSizes: withSavedOption(FONT_OPTIONS, s.fontSize),
      width: s.width,
      indent: s.indent,
      paper: s.paper,
      theme: s.theme,
      themeClass: dark ? 'theme-dark' : '',
      rootStyle: rootStyle,
      paperBackground:preset.bg,
      bodyStyle: this.buildBodyStyle(s),
    };
    this.setData(next);
    // 字号、行距、背景只更新容器样式；重建 rich-text 会使正文重新排版并扰动滚动位置。
    if ((indentChanged || appearanceChanged) && this.data.blocks.length) this.renderBody(this.rawBody, this.data.article);
    else wx.nextTick(() => this.measure());
  },

  /**
   * 正文栏样式：字号、行距、页宽留白。
   * @param {object} s 阅读设置
   * @returns {string} 行内样式
   */
  buildBodyStyle(s) {
    const widthOpt = WIDTHS.filter((w) => w.v === s.width)[0] || WIDTHS[1];
    const paper = PAPER_PRESETS[s.paper] || PAPER_PRESETS.default;
    const color = isDark(s.theme) ? '#c6c2ba' : paper.text;
    return 'color:' + color + ';font-size:' + s.fontSize + 'px;line-height:' + s.lineHeight + ';padding-left:' +
      widthOpt.pad + ';padding-right:' + widthOpt.pad + ';--reader-size:' + s.fontSize + 'px;';
  },

  /**
   * 优先单篇直读，目录和相关阅读在正文之后加载。
   */
  scheduleIssuePrefetch() {
    clearTimeout(this.issuePrefetchTimer);
    const article = this.data.article;
    if (this.data.mag === 'studytimes' || !this.readerVisible || !article || !article.y || !article.i || !wx.getNetworkType) return;
    this.issuePrefetchTimer = setTimeout(() => wx.getNetworkType({
      success: result => {
        if (result.networkType === 'wifi' && this.readerVisible && this.data.url === article.u) {
          net.loadIssue(this.data.mag, article.y, article.i, true).catch(() => {});
        }
      },
    }), 2500);
  },

  async loadArticle() {
    const conf = MAGAZINES[this.data.mag];
    if (!conf) {
      this.setData({ loading: false, error: '未知刊物' });
      return;
    }
    clearTimeout(this.loadingHintTimer);
    this.setData({ loading: true, showLoadingHint: false, error: '' });
    this.loadingHintTimer = setTimeout(() => {
      if (this.data.loading) this.setData({ showLoadingHint: true });
    }, 650);
    try {
      const url = this.data.url;
      let body, article, stale, meta;
      try {
        const result = await net.readArticle(conf.key, url);
        if (!result.data.article || result.data.article.u !== url) throw new Error('文章编号不匹配');
        ({ body, article } = result.data);
        stale = result.stale;
        meta = result.neighbors;
      } catch (err) {
        if (conf.key === 'studytimes') throw err;
        // 兼容离线设备中已有的整期缓存及尚未部署单篇文件的数据源。
        const missing = err.status === 404 || err.status === 410;
        meta = net.cachedCatalog(conf.metaUrl);
        if (!meta) {
          const pack = await require('../../utils/packs.js').load(conf.key);
          meta = pack && pack.meta;
        }
        if (missing && (!meta || !meta.some(a => a.u === url))) meta = (await net.getJSON(conf.metaUrl, {maxAgeMs:300000})).data;
        if (!meta) throw err;
        article = meta.find(a => a.u === url);
        if (!article) {
          if (!missing) throw err;
          clearTimeout(this.loadingHintTimer);
          this.setData({ invalidLink: true, error: '目录里找不到这篇文章', loading: false });
          return;
        }
        body = '';
        if (article.h) {
          const path = conf.issuesBase + '/' + article.y + '-' + article.i + '.json';
          const issue = net.record(path) || (missing && await net.getJSON(path, {maxAgeMs:300000}));
          if (!issue || !issue.data[url]) throw err;
          body = issue.data[url];
          stale = issue.stale;
        }
      }
      this.setData({ article, issueLabel: issueLabel(article.y, article.i, this.data.mag), faved: store.isFavorite(url), stale: !!stale });
      require('../../utils/issue-state.js').visit(conf.key, article.y, article.i);
      this.retryOnReconnect = false;
      this.rawBody = body;
      clearTimeout(this.loadingHintTimer);
      this.renderBody(body, article);
      require('../../utils/history.js').open(this, this.data.mag, article);
      this.scheduleIssuePrefetch();
      wx.setNavigationBarTitle({ title: '阅读' });
      wx.nextTick(() => this.measure());

      // 恢复上次的阅读位置
      const saved = this.savedPosition;
      if (!this.directEntry && saved && saved.ratio > 0.02 && saved.ratio < 0.98) {
        this.setData({ resume: { percent: Math.round(saved.ratio * 100) } });
      }
      this.neighborsReady = this.loadNeighbors(conf, article, meta).catch(() => {});
    } catch (err) {
      this.retryOnReconnect = !!err.network;
      clearTimeout(this.loadingHintTimer);
      this.setData({ loading: false, showLoadingHint: false, error: (err && err.message) || '网络不可用，且本地没有缓存' });
    }
  },

  async loadNeighbors(conf, article, cached) {
      const packs = require('../../utils/packs.js');
      const pack = cached ? null : await packs.load(conf.key);
      const local = pack && packs.matches(conf.key, pack) ? pack.meta : net.cachedCatalog(conf.metaUrl);
      const meta = cached || (local && local.some(a => a.u === article.u) ? local : (await net.getJSON(conf.metaUrl, { maxAgeMs: 300000 })).data);
      const pos = meta.findIndex(a => a.u === article.u);
      if (pos < 0 || this.closed) return;
      // 阅读顺序：年降、期降，期内沿用官网目录顺序
      const ordered = meta.slice().sort((a, b) => (b.y - a.y) || (b.i - a.i));
      const orderPos = ordered.findIndex((a) => a && a.u === this.data.url);
      const prev = orderPos > 0 ? ordered[orderPos - 1] : null;
      const next = orderPos >= 0 && orderPos < ordered.length - 1 ? ordered[orderPos + 1] : null;

      const issueList = meta.filter((a) => a && a.y === article.y && a.i === article.i);

      const rel = related.findRelated(meta, pos, 3).map((r) => ({
        url: r.article.u,
        t: r.article.t,
        issueLabel: issueLabel(r.article.y, r.article.i, conf.key),
        section: r.article.s || '',
      }));

      this.setData({
        prevUrl: prev ? prev.u : '',
        prevTitle: prev ? prev.t : '没有了',
        issueEnded:orderPos >= 0 && (!next || next.i!==article.i || next.y!==article.y),
        nextUrl: next && next.i===article.i && next.y===article.y ? next.u : '',
        nextTitle: next ? next.t : '没有了',
        related: rel,
        issueArticles: issueList.map((a, i) => ({ url: a.u, t: a.t, n: twoDigits(i + 1) })),
      }, () => this.centerIssue());
  },

  /**
   * 渲染正文。
   * @param {string} body 正文文本
   * @param {object} article 文章条目
   */
  renderBody(body, article) {
    const s = store.getReadingSettings();
    const out = render.renderBody(body, {
      title: article.t,
      author: article.a,
      indent: s.indent,
      headingColor: isDark(s.theme) ? '#e59890' : '#8b0000',
    });
    this.settledImages = this.settledImages || new Set();
    this.pendingImages = new Set(out.blocks.filter((b) => b.image && !this.settledImages.has(b.image)).map((b) => b.image));
    this.cleanBlocks = out.blocks;
    this.refreshMarks();
    if (this.targetExcerpt) {
      const index = clips.locate(this.targetExcerpt, out.blocks);
      if (index >= 0) {
        const id = out.blocks[index].id;
        this.entryPosition = { anchor: { id, fraction: 0 } };
        this.setData({ flashId: id });
        this.flashTimer = setTimeout(() => this.setData({ flashId: -1 }), 2500);
      } else wx.showToast({ title: '原文已调整', icon: 'none' });
      this.targetExcerpt = null;
    }
    this.hits = render.indexMatches(out.blocks, this.keyword);
    const words = out.words;
    const parts = [issueLabel(article.y, article.i, this.data.mag)];
    if (article.s) parts.push(article.s);
    if (article.a) parts.push(article.a);
    if (!words && out.blocks.some((block) => block.image)) parts.push('图表');
    if (words) {
      parts.push('约 ' + words + ' 字');
      parts.push('约 ' + Math.max(1, Math.round(words / 400)) + ' 分钟');
    }
    this.setData({ blocks: out.blocks.map((b) => Object.assign({selectable: !!clips.visible(b)}, b)), hitCount: this.hits.length, findText: this.keyword || '', words: words, metaText: parts.join(' ｜ '), loading: false, showLoadingHint: false });
    wx.nextTick(() => this.measure());
    (this.layoutTimers || []).forEach(clearTimeout);
    if (this.hits.length) this.selectHit(Math.min(this.hits.length - 1, Math.max(0, this.data.hitNumber - 1)));
    // 含图片的正文分阶段校准；手动触屏后只更新尺寸，不抢回滚动位置。
    this.layoutTimers = /<img\b/i.test(out.html) ? [450, 1800, 4500].map((delay) =>
      setTimeout(() => this.measure(), delay)) : [];
  },

  selectHit(index) {
    const hit = this.hits[index];
    if (!hit) return;
    const block = this.cleanBlocks[hit.blockIndex];
    const markup = render.markMatch(block.html, hit);
    const patch = { hitBlock: block.id, hitPrefix: markup.prefix, hitNumber: index + 1 };
    const previous = this.hits[this.data.hitNumber - 1];
    if (previous && previous.blockIndex !== hit.blockIndex) {
      patch['blocks[' + previous.blockIndex + '].html'] = this.cleanBlocks[previous.blockIndex].html;
    }
    patch['blocks[' + hit.blockIndex + '].html'] = markup.marked;
    this.entryPosition = { anchor: { id: block.id, fraction: 0 }, searchHit: true };
    this.setData(patch, () => this.measure());
  },

  stepHit(e) {
    this.selectHit(this.data.hitNumber - 1 + Number(e.currentTarget.dataset.step));
  },

  closeFind() {
    this.entryPosition = null;
    this.keyword = '';
    this.hits = [];
    this.setData({ blocks: this.cleanBlocks.map((b) => Object.assign({selectable: !!clips.visible(b)}, b)), hitCount: 0, hitNumber: 0, hitBlock: -1, hitPrefix: '' });
  },

  /** 以正文末尾为阅读终点；相关阅读不计入文章进度。 */
  measure() {
    if (this.data.loading || !this.data.blocks.length) return;
    if (this._measuring) {
      this.measureAgain = true;
      return;
    }
    this._measuring = true;
    const that = this;
    wx.createSelectorQuery()
      .select('.reading-end-marker').boundingClientRect()
      .selectViewport().scrollOffset()
      .selectAll('.reading-paragraph').boundingClientRect()
      .select('.hit-probe').boundingClientRect()
      .select('.reading-dock').boundingClientRect()
      .exec(function (result) {
        that._measuring = false;
        const marker = result && result[0];
        const viewport = result && result[1];
        if (!marker || !viewport) return;
        that.contentHeight = marker.bottom + viewport.scrollTop;
        that.paragraphs = (result[2] || []).map((rect) => ({
          id: Number(rect.id.slice(5)), top: rect.top + viewport.scrollTop, height: rect.height,
        }));
        that.readableHeight = result[4] && result[4].top > 0 ? result[4].top : wx.getSystemInfoSync().windowHeight;
        that.updateProgress(viewport.scrollTop);
        if (that.entryPosition && that.entryPosition.searchHit && result[3]) {
          const margin = that.data.fontSize * (that.data.lineHeight + (that.data.indent ? 0.67 : 0.9));
          const top = Math.max(0, result[3].bottom + viewport.scrollTop - margin - that.data.navTop - 24);
          if (Math.abs(top - viewport.scrollTop) > 2) wx.pageScrollTo({ scrollTop: top, duration: 0 });
        } else if (that.entryPosition) {
          that.scrollToPosition(that.entryPosition, viewport.scrollTop);
          if (that.entryPosition.once) that.entryPosition = null;
        }
        if (that.measureAgain) {
          that.measureAgain = false;
          that.measure();
        }
      });
  },

  onReaderTouch() {
    this.entryPosition = null;
  },

  scrollToPosition(position, currentTop) {
    const line = this.data.navTop + 16;
    const anchor = position.anchor;
    const rect = anchor && (this.paragraphs || []).find((p) => p.id === anchor.id);
    const total = Math.max(0, this.contentHeight - (this.readableHeight || wx.getSystemInfoSync().windowHeight));
    const top = rect ? rect.top - line + rect.height * anchor.fraction : total * (position.ratio || 0);
    if (Math.abs(top - currentTop) > 2) wx.pageScrollTo({ scrollTop: Math.max(0, Math.round(top)), duration: 0 });
  },

  recordActivity() { require('../../utils/history.js').touch(this); },
  onPageScroll(e) {
    require('../../utils/history.js').touch(this);
    const delta = e.scrollTop - (this.currentScrollTop || 0);
    this.currentScrollTop = e.scrollTop;
    if (delta && this.data.selection && this.data.selection.native && this.nativeAnchor) {
      const anchor = this.nativeAnchor;
      anchor.top -= delta;
      const viewport = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      this.setData({...this.menuPlacement(anchor.x, anchor.top, anchor.top + anchor.height),
        menuOffscreen:anchor.top < this.data.navTop || anchor.top > viewport.windowHeight});
    }
    if (delta && this.data.selection && this.selectionRects) {
      this.selectionShift = (this.selectionShift || 0) + delta;
      if (this.dragPoint) this.queueDrag();
      else this.positionSelectionMenu();
    }
    this.hasScrolled = true;
    if (!this.contentHeight) {
      this.measure();
      return;
    }
    this.updateProgress(e.scrollTop);
    if (this.data.progress >= 99 && !this.nearEndMeasured) {
      this.nearEndMeasured = true;
      this.measure();
    } else if (this.data.progress < 99) {
      this.nearEndMeasured = false;
    }
  },

  refreshMarks() {
    const marks = {};
    const ranges = {};
    this.notesByParagraph = {};
    const markedHtml = {};
    const interactive = {};
    for (const clip of clips.all().filter(x => x.url === this.data.url)) {
      for (const segment of clip.segments || [clip]) {
        const index = clips.locate(segment, this.cleanBlocks);
        if (index < 0) continue;
        const block = this.cleanBlocks[index];
        const key = 'p' + block.id;
        const range = {...clip,...segment};
        if (clip.kind !== '收藏' || !clip.paragraphText) (this.notesByParagraph[index] || (this.notesByParagraph[index] = [])).push(clip);
        if (!segment.paragraphText) marks[key] = clip.id;
        else if (clip.kind !== '收藏') (ranges[index] || (ranges[index] = [])).push(range);
      }
    }
    for (const index of Object.keys(ranges)) {
      const block = this.cleanBlocks[index];
      const key = 'p' + block.id;
      const paragraph = clips.interactiveParagraph(block, ranges[index]);
      if (paragraph) interactive[key] = paragraph;
      else markedHtml[key] = clips.underline(block.html, ranges[index]);
    }
    this.setData({ marks, markedHtml, interactive });
  },

  articleNotes() {
    // 跨段划线只展示一次，按文章中的首次出现位置排列。
    const entries = new Map();
    Object.keys(this.notesByParagraph || {}).map(Number).sort((a,b)=>a-b).forEach(i => {
      this.notesByParagraph[i].slice().sort((a,b)=>(a.start || 0)-(b.start || 0)).forEach(c => {
        if (!entries.has(c.id)) entries.set(c.id,c);
      });
    });
    // 选区的段落上下文只用于定位，不向视图层重复传输。
    return Array.from(entries.values(), ({id,text,note,magName,y,i,t,a}) => ({id,text,note:note || '',magName,y,i,t,a,canExpand:!!text && (text.length > 48 || /[\r\n]/.test(text))}));
  },
  viewMarks(e) {
    if (this.data.selection) return this.dismissSelection();
    const {index,ids} = e.currentTarget.dataset;
    const clicked = ((this.notesByParagraph || {})[index] || []).find(c => !Array.isArray(ids) || ids.includes(c.id));
    if (!clicked) return;
    const items = this.articleNotes();
    this.setData({showToc:true,showSettings:false,panelTab:'notes',viewedNotes:items,
      noteTarget:'note-entry-'+items.findIndex(c=>c.id===clicked.id),activeNoteId:clicked.id});
  },
  switchPanelTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab === this.data.panelTab) return;
    this.setData({panelTab:tab,issueTop:0,issueListHeight:0}, () => {
      if (tab === 'issue') this.centerIssue();
    });
  },
  expandQuote(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({expandedQuote:this.data.expandedQuote === id ? '' : id});
  },
  jumpToNote(e) {
    const id = e.currentTarget.dataset.id;
    const index = Object.keys(this.notesByParagraph || {}).find(i => this.notesByParagraph[i].some(c => c.id === id));
    const block = this.cleanBlocks && this.cleanBlocks[index];
    if (!block) return wx.showToast({title:'原文已调整',icon:'none'});
    clearTimeout(this.flashTimer);
    this.setData({showToc:false,flashId:block.id}, () => {
      wx.pageScrollTo({selector:'#para-'+block.id, offsetTop:-(this.data.navTop+24),duration:0});
      this.flashTimer = setTimeout(()=>this.setData({flashId:-1}),2500);
    });
  },
  markMenu(e) {
    const id = e.currentTarget.dataset.id;
    const clip = (this.data.viewedNotes || []).find(c => c.id === id);
    if (!clip) return;
    wx.showActionSheet({itemList:[clip.note ? '编辑想法' : '写想法', '复制并附出处', '删除划线与想法'],success:res => {
      if (!(this.data.viewedNotes || []).some(c => c.id === id)) return;
      const event = {currentTarget:{dataset:{id}}};
      if (res.tapIndex === 0) this.editMark(event);
      else if (res.tapIndex === 1) wx.setClipboardData({data:clip.text + '\n——' + clips.citation(clip)});
      else if (res.tapIndex === 2) this.deleteMark(event);
    }});
  },
  editMark(e) {
    const clip = this.data.viewedNotes.find(c => c.id === e.currentTarget.dataset.id);
    if (clip) this.setData({activeNoteId:clip.id,noteTarget:'note-entry-'+this.data.viewedNotes.indexOf(clip),
      editor:{id:clip.id,quote:clip.text,initial:clip.note || ''}});
  },
  deleteMark(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({title:'删除这条划线？',content:'附在划线上的想法也会移除。',confirmText:'删除',confirmColor:'#b54040',success:res => {
      if (res.confirm && clips.write(clips.all().filter(c => c.id !== id))) {
        const remaining = this.data.viewedNotes.filter(c => c.id !== id);
        const active = remaining.find(c => c.id === this.data.activeNoteId) || remaining[Math.min(this.data.viewedNotes.findIndex(c => c.id === id),remaining.length-1)];
        this.setData({viewedNotes:remaining, activeNoteId:active ? active.id : '',
          noteTarget:active ? 'note-entry-'+remaining.indexOf(active) : ''});
        this.refreshMarks();
      }
    }});
  },
  handleStart(e) {
    this.entryPosition = null;
    const s = this.data.selection;
    if (!s || !this.selectionRects) return;
    const first = e.currentTarget.dataset.edge === 'start';
    const rect = this.selectionRects[first ? s.start : s.end];
    const point = e.touches[0];
    if (!point || !rect || this.data.dragging) return;
    this.dragId = point.identifier;
    this.selectionAnchor = first ? s.end : s.start;
    this.selectionOrigin = first ? s.start : s.end;
    this.dragOffset = {x:point.clientX - (rect.left+rect.right)/2, y:point.clientY - (rect.top + rect.bottom)/2 + (this.selectionShift || 0)};
    this.setData({dragging:true});
  },
  finishDrag(e) {
    if (!this.data.dragging) return;
    const last = e && e.changedTouches && Array.from(e.changedTouches).find(t => t.identifier === this.dragId);
    if (e && e.type === 'touchend' && !last && e.touches && e.touches.length) return;
    if (last && e.type === 'touchend') this.extendToPoint(last);
    else if (this.dragPoint) this.extendToPoint(this.dragPoint);
    this.stopEdgeScroll();
    this.setData({dragging:false});
    this.positionSelectionMenu();
  },
  selectionTouchMove(e) {
    const point = Array.from(e.touches).find(t => t.identifier === this.dragId);
    if (!this.selectionRects || !point || !Number.isInteger(this.selectionOrigin)) return;
    if (this.data.dragging) {
      this.dragPoint = {clientX:point.clientX, clientY:point.clientY};
      this.queueDrag();
      this.edgeScroll();
    } else this.extendToPoint(point);
  },
  queueDrag() {
    if (this.dragTimer) return;
    this.dragTimer = setTimeout(() => {
      this.dragTimer = null;
      if (this.dragPoint) this.extendToPoint(this.dragPoint, true);
    }, 16);
  },
  edgeScroll() {
    if (this.edgeTimer || !this.dragPoint || !this.data.selection || !this.selectionRects.length) return;
    const height = this.selectionWindowHeight;
    const top = this.data.navTop || 0;
    const y = this.dragPoint.clientY;
    const depth = y < top+58 ? y-top-58 : Math.max(0,y-height+68);
    if (!depth) return;
    const first = this.selectionRects[0], last = this.selectionRects[this.selectionRects.length-1];
    const shift = this.selectionShift || 0;
    if ((depth < 0 && first.top-shift >= top+18) || (depth > 0 && last.bottom-shift <= height-18)) return;
    const current = this.currentScrollTop || 0;
    const next = Math.max(0,current + Math.sign(depth)*Math.min(14,Math.ceil(Math.abs(depth)/5)));
    if (next === current) return;
    wx.pageScrollTo({scrollTop:next,duration:0});
    this.edgeTimer = setTimeout(() => {
      this.edgeTimer = null;
      this.edgeScroll();
    },32);
  },
  stopEdgeScroll() {
    clearTimeout(this.dragTimer);
    this.dragTimer = null;
    this.dragOffset = null;
    this.selectionOrigin = null;
    this.dragId = null;
    clearTimeout(this.edgeTimer);
    this.edgeTimer = null;
    this.dragPoint = null;
  },
  extendToPoint(point, scrolled) {
    if (!this.selectionRects || !this.data.selection) return;
    const x = point.clientX - (this.dragOffset ? this.dragOffset.x : 0);
    const y = point.clientY - (this.dragOffset ? this.dragOffset.y : 0) + (this.selectionShift || 0);
    if (!this.selectionRows) this.selectionRows = layout.linesFor(this.selectionRects);
    const n = layout.nearest(this.selectionRects,this.selectionRows,x,y,this.selectionOrigin);
    if (n < 0) return;
    const start = Math.min(n,this.selectionAnchor), end = Math.max(n,this.selectionAnchor);
    this.selectionOrigin = n;
    const patch = {};
    if (start !== this.data.selection.start) patch['selection.start'] = start;
    if (end !== this.data.selection.end) patch['selection.end'] = end;
    if (!Object.keys(patch).length && !scrolled) return;
    const handles = this.selectionHandles(start,end);
    const old = this.data.handles || [];
    if (!Object.keys(patch).length && handles.every((h,i) => old[i] && h.x === old[i].x && h.y === old[i].y)) return;
    this.setData({...patch,handles});
  },
  selectionHandles(start,end) {
    const first = this.selectionRects[start], last = this.selectionRects[end];
    const shift = this.selectionShift || 0;
    return [{edge:'start',x:first.left,y:first.top-shift},{edge:'end',x:last.right,y:last.bottom-shift}];
  },
  dismissSelection() {
    this.stopEdgeScroll();
    if (this.data.selection && !this.data.editor) this.endSelection();
  },
  menuPlacement(x, firstTop, lastBottom) {
    const viewport = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const width = Math.min(232, viewport.windowWidth - 16);
    const left = Math.max(8, Math.min(x - width / 2, viewport.windowWidth - width - 8));
    const safeTop = (this.data.navTop || 0) + 6;
    const below = firstTop - 76 < safeTop;
    const top = below ? lastBottom + 36 : firstTop - 76;
    return { menuWidth:width, menuLeft:left, menuBelow:below,
      menuTop:Math.max(safeTop, Math.min(top,(viewport.windowHeight || 700) - 50)),
      menuTip:Math.max(13,Math.min(x-left,width-13)) };
  },
  positionSelectionMenu() {
    const s = this.data.selection;
    if (!s || !this.selectionRects) return;
    if (!this.selectionRects[s.start] || !this.selectionRects[s.end]) return;
    const shift = this.selectionShift || 0;
    const local = r => ({top:r.top-shift,bottom:r.bottom-shift,left:r.left,right:r.right});
    const first = local(this.selectionRects[s.start]), last = local(this.selectionRects[s.end]);
    const height = this.selectionWindowHeight || 700;
    const visible = rect => rect.bottom >= (this.data.navTop || 0) && rect.top <= height;
    const menuAnchor = visible(first) ? first : last;
    const menuEnd = visible(last) ? last : first;
    const anchor = menuAnchor.top - 76 < (this.data.navTop || 0) + 6 ? menuEnd : menuAnchor;
    const x = first.top === last.top ? (first.left + last.right)/2 : (anchor.left + anchor.right)/2;
    this.setData({...this.menuPlacement(x, menuAnchor.top, menuEnd.bottom), menuOffscreen:!visible(first) && !visible(last), handles:this.selectionHandles(s.start,s.end)});
  },
  nativeSelectionChanged(e) {
    if (this.data.selectionMode === 'system' || !this.data.nativeSelection) return;
    const d = e.detail || {};
    clearTimeout(this.nativeCollapse);
    if (d.isCollapsed || !d.selectedString) {
      this.nativeCollapse = setTimeout(() => {
        if (!this.data.editor && !this.choosingColor && this.data.selection && this.data.selection.native) this.endSelection();
      }, 180);
      return;
    }
    const first = this.cleanBlocks.findIndex(b => 'native-p-'+b.id === d.firstNodeId);
    const last = this.cleanBlocks.findIndex(b => 'native-p-'+b.id === d.lastNodeId);
    if (first < 0 || last < first || d.firstOffset == null || d.lastOffset == null) return this.endSelection();
    const chars = [], positions = [];
    for (let index = first; index <= last; index++) {
      const text = clips.visible(this.cleanBlocks[index]);
      let offset = index === first ? Number(d.firstOffset) : 0;
      const limit = index === last ? Number(d.lastOffset) : text.length;
      for (const char of text.slice(offset, limit)) {
        chars.push(char);
        positions.push({index, offset});
        offset += char.length;
      }
    }
    if (!chars.length || chars.join('').replace(/\s/g, '') !== d.selectedString.replace(/\s/g, '')) {
      return this.endSelection();
    }
    const start = 0, end = chars.length - 1;
    this.selectionModel = {chars, positions};
    this.selectionRects = null;
    const rect = d.firstRangeRect || {};
    const left = Number(rect.left || rect.x) || 16, top = Number(rect.top || rect.y) || 120;
    this.nativeAnchor = {x:left + (Number(rect.width) || 80) / 2, top, height:Number(rect.height) || 24};
    this.setData({...this.menuPlacement(left+(Number(rect.width)||80)/2,top,Number(rect.bottom)||top+(Number(rect.height)||24)),
      selection:{native:true,start,end,index:first},handles:[],dragging:false,menuOffscreen:false});
  },
  keepSelection() {},
  setSelectionMode(e) {
    this.endSelection();
    const selectionMode = e.currentTarget.dataset.mode;
    wx.setStorageSync('reading-selection-mode', selectionMode);
    this.setData({selectionMode});
  },
  beginSelection(e) {
    if (this.data.selectionMode === 'system' || this.data.nativeSelection) return;
    this.stopEdgeScroll();
    const index = Number(e.currentTarget.dataset.index);
    const text = clips.visible(this.cleanBlocks[index]);
    if (!text) return;
    const prepared = clips.selectionBlocks(this.cleanBlocks);
    this.selectionModel = {chars:prepared.chars,positions:prepared.positions};
    this.selectionRects = null;
    this.selectionRows = null;
    this.selectionShift = 0;
    const paragraph = prepared.paragraphs['p'+this.cleanBlocks[index].id];
    const start = paragraph.glyphs[0].id;
    const point = (e.touches || [])[0];
    const x = point ? point.clientX : 150;
    const y = point ? point.clientY : 160;
    const placement = this.menuPlacement(x, y - 12, y + 12);
    this.selectionWindowHeight = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).windowHeight;
    this.pendingPoint = point && {x,y};
    this.setData({ ...placement, menuOffscreen:!!point, handles:[], dragging:false, selection: { paragraphs:prepared.paragraphs, index, style:paragraph.style, glyphs:paragraph.glyphs, start, end:start } }, () => {
      if (point) this.measureSelection();
    });
  },
  reflowSelection() {
    if (!this.data.selection) return;
    clearTimeout(this.reflowTimer);
    this.reflowTimer = setTimeout(() => this.measureSelection(),80);
  },
  measureSelection() {
    const model = this.selectionModel;
    if (this.closed || !model || !this.data.selection) return;
    const token = this.selectionQuery = (this.selectionQuery || 0) + 1;
    this.selectionWindowHeight = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).windowHeight;
    wx.createSelectorQuery().in(this).selectAll('.select-char').boundingClientRect()
      .selectViewport().scrollOffset().exec(result => {
        if (this.closed || token !== this.selectionQuery || this.selectionModel !== model || !this.data.selection) return;
        const rects = result && result[0];
        if (!rects || !rects.length || rects.length !== model.chars.length) {
          this.setData({menuOffscreen:false});
          return;
        }
        this.selectionRects = rects;
        this.selectionRows = layout.linesFor(rects);
        this.selectionShift = result[1] ? (this.currentScrollTop || 0) - result[1].scrollTop : 0;
        const point = this.pendingPoint;
        this.pendingPoint = null;
        if (point) {
          const n = layout.nearest(rects,this.selectionRows,point.x,point.y);
          this.setData({'selection.start':n,'selection.end':n});
        }
        if (this.dragPoint) this.queueDrag();
        else this.positionSelectionMenu();
      });
  },
  adjustSelection(e) {
    const n = Number(e.currentTarget.dataset.n);
    const s = this.data.selection;
    if (!s) return;
    if (n < s.start || Math.abs(n - s.start) < Math.abs(n - s.end)) this.setData({ 'selection.start':n }, () => this.positionSelectionMenu());
    else this.setData({ 'selection.end':n }, () => this.positionSelectionMenu());
  },
  selectionAction(e) {
    const s = this.data.selection;
    if (!s) return;
    const action = e.currentTarget.dataset.action;
    const pieces = clips.selectedSegments({...this.selectionModel,...s}, this.cleanBlocks);
    const text = pieces.map(piece => piece.text).join('\n\n');
    if (action === '复制') wx.setClipboardData({data:text});
    if (action === '写想法') {
      const start = pieces[0].start;
      const block = this.cleanBlocks[pieces[0].index];
      const previous = clips.all().find(c => c.url === this.data.url && c.paragraph === block.id && c.start === start && c.text === text);
      this.setData({editor:{quote:text,initial:previous && previous.note || ''}});
    } else if (action === '划线') {
      this.choosingColor = true;
      wx.showActionSheet({itemList:['绿色','金色','蓝色','粉色'], complete:() => { this.choosingColor = false; }, success:r => {
        this.pendingMarkColor = ['#70a58b','#c49a39','#6195c8','#c77d98'][r.tapIndex];
        this.saveSelection(s, action, '');
      }});
    }
    else this.endSelection();
  },
  closeEditor() { this.setData({editor:null}); },
  submitThought(e) {
    const id = this.data.editor && this.data.editor.id;
    if (!id) return this.saveSelection(this.data.selection, '标注', e.detail.value);
    if (clips.write(clips.all().map(c => c.id === id ? {...c,note:e.detail.value,kind:'标注',noteAt:c.noteAt || (c.note && c.ts) || Date.now()} : c))) {
      this.setData({editor:null,viewedNotes:this.data.viewedNotes.map(c => c.id === id ? {...c,note:e.detail.value} : c)});
      this.refreshMarks();
    }
  },
  saveSelection(s, kind, note) {
    const pieces = clips.selectedSegments({...this.selectionModel,...s}, this.cleanBlocks);
    const {index,paragraphText,start} = pieces[0];
    const text = pieces.map(piece => piece.text).join('\n\n');
    const segments = pieces.map(piece => ({
      paragraph:this.cleanBlocks[piece.index].id,paragraphText:piece.paragraphText,text:piece.text,start:piece.start,
      before:clips.visible(this.cleanBlocks[piece.index-1]),after:clips.visible(this.cleanBlocks[piece.index+1])
    }));
    const a = this.data.article;
    const saved = clips.all();
    const old = saved.find(c => c.url === a.u && c.paragraph === this.cleanBlocks[index].id && c.paragraphText === paragraphText && c.start === start && c.text === text);
    const clip = { id:old ? old.id : 'q'+Date.now().toString(36)+'-'+index, paragraph:this.cleanBlocks[index].id,
      color:this.pendingMarkColor || old && old.color || '#70a58b',
      kind:old && kind === '收藏' ? old.kind : kind, note:note || old && old.note || '', paragraphText, text, start, segments,
      before:clips.visible(this.cleanBlocks[index-1]), after:clips.visible(this.cleanBlocks[index+1]),
      url:a.u, articleId:articleId(a.u), mag:this.data.mag, magName:this.data.magName, t:a.t, a:a.a, y:a.y, i:a.i, ts:Date.now() };
    this.pendingMarkColor = null;
    if (clip.note) clip.noteAt = (old && (old.noteAt || (old.note && old.ts))) || clip.ts;
    if (clips.write([clip].concat(saved.filter(c => c.id !== clip.id)))) {
      this.endSelection();
      this.refreshMarks();
      wx.showToast({title:kind === '标注' ? '已保存想法' : '已划线', icon:'none'});
    }
  },

  imageFailed(e) {
    const { id } = e.currentTarget.dataset;
    this.setData({ ['failedImages.p' + id]: true }, () => this.imageSettled(e));
  },

  retryImage(e) {
    const { id, src } = e.currentTarget.dataset;
    this.settledImages.delete(src);
    this.pendingImages.add(src);
    this.setData({ ['failedImages.p' + id]: false });
  },

  imageSettled(e) {
    const src = e.currentTarget.dataset.src;
    this.settledImages.add(src);
    this.pendingImages.delete(src);
    this.reflowSelection();
    this.measure();
  },

  updateProgress(scrollTop) {
    const win = this.readableHeight || wx.getSystemInfoSync().windowHeight;
    const total = this.contentHeight - win;
    if (!this.contentHeight) return;
    const reached = total <= 0 ? 1 : Math.max(0, Math.min(1, scrollTop / total));
    const ratio = this.pendingImages && this.pendingImages.size ? Math.min(0.99, reached) : reached;
    // 正文尚有内容时不提前显示 100%。
    const progress = ratio >= 1 ? 100 : Math.floor(ratio * 100);
    const showBackTop = scrollTop > 360;
    if (progress !== this.data.progress || showBackTop !== this.data.showBackTop) {
      this.setData({ progress: progress, showBackTop: showBackTop });
    }
    if (this.hasScrolled) {
      this.pendingRatio = ratio;
      if (!this.positionTimer) this.positionTimer = setTimeout(() => this.flushPosition(), 1500);
    }
  },

  flushPosition() {
    clearTimeout(this.positionTimer);
    this.positionTimer = null;
    if (this.pendingRatio == null || !this.data.article.t) return;
    const line = (this.currentScrollTop || 0) + this.data.navTop + 16;
    const rect = (this.paragraphs || []).find((p) => p.top <= line && line < p.top + p.height);
    const anchor = rect ? { id: rect.id, fraction: (line - rect.top) / rect.height } : null;
    store.saveReadPosition(this.data.url, this.pendingRatio, this.data.mag, this.data.article.t, anchor);
    this.pendingRatio = null;
  },

  onHide() {
    require('../../utils/history.js').pause(this);
    this.readerVisible = false;
    clearTimeout(this.issuePrefetchTimer);
    this.stopEdgeScroll();
    if (this.data.dragging) this.setData({dragging:false});
    this.flushPosition();
  },

  onNetworkChange(online) {
    const pages = getCurrentPages();
    if (online && this.retryOnReconnect && !this.data.loading && pages[pages.length-1] === this) {
      this.retryOnReconnect = false;
      this.loadArticle();
    }
  },

  onUnload() {
    clearTimeout(this.nativeCollapse);
    require('../../utils/history.js').pause(this);
    this.readerVisible = false;
    clearTimeout(this.issuePrefetchTimer);
    this.stopEdgeScroll();
    clearTimeout(this.resizeTimer);
    clearTimeout(this.reflowTimer);
    this.closed = true;
    clearTimeout(this.flashTimer);
    (this.layoutTimers || []).forEach(clearTimeout);
    clearTimeout(this.loadingHintTimer);
    this.flushPosition();
  },

  /* ===== 底部操作 ===== */

  goHome() {
    require('../../utils/tabbar.js').openMain(0);
  },

  goBack() {
    const pages = getCurrentPages();
    const previous = pages[pages.length - 2];
    if (!previous) return this.goCatalog();
    if (previous.prepareMain) {
      previous.prepareMain(previous.data.mainTab, () => wx.navigateBack());
    } else {
      wx.navigateBack();
    }
  },

  scrollToTop() {
    wx.pageScrollTo({ scrollTop: 0, duration: 280 });
  },

  goCatalog() {
    const pages = getCurrentPages();
    const previous = pages[pages.length - 2];
    if (previous && ((previous.route === 'pages/catalog/catalog' && previous.data.mag === this.data.mag) ||
        (previous.data.mainTab === 3 && previous.data.catalogMag === this.data.mag))) {
      wx.navigateBack();
      return;
    }
    const app = getApp();
    app.globalData.mag = this.data.mag;
    app.globalData.pendingMag = this.data.mag;
    wx.switchTab({ url: '/pages/catalog/catalog' });
  },

  toggleToc() {
    if (this.data.showToc) return this.closeSheets();
    this.setData({ showToc:true, showSettings:false, panelTab:'issue', viewedNotes:this.articleNotes(), noteTarget:'',activeNoteId:'',
      issueTop:0, issueListHeight:0 }, () => this.centerIssue());
  },

  centerIssue() {
    if (!this.data.showToc || !this.data.issueArticles.length || this.closed) return;
    const entries = this.data.issueArticles;
    const index = entries.findIndex(row => row.url === this.data.url);
    if (index < 0) return;
    const query = wx.createSelectorQuery().in(this);
    query.select('.reading-issue-list').boundingClientRect();
    query.selectAll('.reading-issue-item').boundingClientRect();
    query.exec(result => {
      if (!this.data.showToc || this.closed || !result || entries !== this.data.issueArticles) return;
      const [list, rows] = result;
      if (!list || !list.height || !rows || !rows[index]) return;
      const first = rows[0], last = rows[rows.length - 1], active = rows[index];
      const height = last.top + last.height - first.top;
      const center = active.top - first.top + (active.height - list.height) / 2;
      const limit = Math.max(0, height - list.height);
      this.setData({issueListHeight:Math.ceil(height), issueTop:Math.round(Math.min(limit, Math.max(0, center)))});
    });
  },

  toggleFonts() { this.setData({showFonts:!this.data.showFonts,fontOptions:fonts.inventory()}); },
  chooseFont(e) { return this.requestFont(e.currentTarget.dataset.id,true); },

  async requestFont(id, manual) {
    const token = this.fontRequest = (this.fontRequest || 0) + 1;
    this.deferredFont = null;
    this.setData({fontLoading:id});
    let font;
    try { font = await fonts.load(id); }
    catch (error) {
      if (this.closed || token !== this.fontRequest) return;
      this.setData({fontLoading:''});
      if (manual) wx.showToast({title:'字体加载失败，请重试',icon:'none'});
      return;
    }
    if (!this.closed) this.setData({fontOptions:fonts.inventory()});
    if (this.closed || token !== this.fontRequest) return;
    if (manual) store.saveReadingSettings({fontFace:font.id});
    if (this.data.selection) {
      this.deferredFont = font;
      this.setData({fontLoading:''});
      return;
    }
    this.applyFont(font);
  },

  rememberLayoutAnchor() {
    // 旋转、缩放和换字体时以段落内的位置为准，不复用旧版面的像素距离。
    const line = (this.currentScrollTop || 0) + this.data.navTop + 16;
    const rect = (this.paragraphs || []).find(p => p.height && p.top <= line && p.top + p.height > line);
    if (!this.entryPosition && rect && this.currentScrollTop > 0) {
      this.entryPosition = {once:true,anchor:{id:rect.id,fraction:(line-rect.top)/rect.height}};
    }
  },

  applyFont(font) {
    this.rememberLayoutAnchor();
    this.setData({fontFace:font.id,fontLabel:font.name,fontLoading:'',fontStyle:fonts.style(font)});
    wx.nextTick(() => { if (!this.closed) this.measure(); });
  },

  endSelection() {
    this.stopEdgeScroll();
    clearTimeout(this.reflowTimer);
    this.selectionModel = this.selectionRows = this.selectionRects = this.pendingPoint = null;
    this.setData({selection:null,editor:null,dragging:false,handles:[]});
    if (this.deferredFont) this.applyFont(this.deferredFont);
    this.deferredFont = null;
  },

  toggleSettings() {
    this.setData({ showFonts:false, showSettings: !this.data.showSettings, showToc: false });
  },

  closeSheets() {
    this.setData({ showToc: false, showSettings: false });
  },

  toggleFav() {
    const now = store.toggleFavorite({
      url: this.data.url,
      t: this.data.article.t,
      a: this.data.article.a,
      s: this.data.article.s,
      y: this.data.article.y,
      i: this.data.article.i,
      mag: this.data.mag,
    });
    if (now === null) return wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    this.setData({ faved: now });
    if (now) require('../../utils/favorite-tags.js').choose(this.data.url);
    wx.showToast({ title: now ? '已收藏' : '已取消', icon: 'none' });
  },

  copySource() {
    wx.setClipboardData({
      data: this.data.sourceUrl,
      success() {
        wx.showToast({ title: '链接已复制', icon: 'none' });
      },
    });
  },

  openPrev() {
    if (!this.data.prevUrl) return;
    wx.redirectTo({ url: '/pages/article/article?mag=' + this.data.mag + '&url=' + encodeURIComponent(this.data.prevUrl) });
  },

  openNext() {
    if (this.data.issueEnded) return this.goCatalog();
    if (!this.data.nextUrl) return;
    wx.redirectTo({ url: '/pages/article/article?mag=' + this.data.mag + '&url=' + encodeURIComponent(this.data.nextUrl) });
  },

  openArticle(e) {
    const url = e.currentTarget.dataset.url;
    if (!url || url === this.data.url) return;
    wx.redirectTo({ url: '/pages/article/article?mag=' + this.data.mag + '&url=' + encodeURIComponent(url) });
  },

  openArticleInIssue(e) {
    const url = e.currentTarget.dataset.url;
    this.setData({ showToc: false });
    if (!url || url === this.data.url) return;
    wx.redirectTo({ url: '/pages/article/article?mag=' + this.data.mag + '&url=' + encodeURIComponent(url) });
  },

  scrollToResume() {
    if (!this.savedPosition) return;
    this.entryPosition = this.savedPosition;
    this.setData({ resume: null });
    this.measure();
  },

  reload() {
    this.loadArticle();
  },

  /* ===== 阅读设置 ===== */

  setFontSize(e) {
    const v = parseInt(e.currentTarget.dataset.v, 10);
    store.saveReadingSettings({ fontSize: v });
    this.applySettings();
  },

  setLineHeight(e) {
    const v = parseFloat(e.currentTarget.dataset.v);
    store.saveReadingSettings({ lineHeight: v });
    this.applySettings();
  },

  setWidth(e) {
    const v = parseInt(e.currentTarget.dataset.v, 10);
    store.saveReadingSettings({ width: v });
    this.applySettings();
  },

  setIndent(e) {
    const v = parseInt(e.currentTarget.dataset.v, 10);
    store.saveReadingSettings({ indent: v });
    this.applySettings();
  },

  setPaper(e) {
    const v = e.currentTarget.dataset.v;
    store.saveReadingSettings({ paper: v });
    this.applySettings();
  },

  setTheme(e) {
    const v = e.currentTarget.dataset.v;
    const app = getApp();
    if (app && app.setTheme) return app.setTheme(v);
    store.saveReadingSettings({theme:v});
    this.applySettings();
  },

  onShareAppMessage() {
    if (this.data.selection && this.selectionModel) {
      const text = clips.selectedSegments({...this.selectionModel,...this.data.selection}, this.cleanBlocks).map(p => p.text).join(' ');
      const card = articleShare(this.data);
      return {title:text.slice(0,100), imageUrl:card.imageUrl, path:'/pages/article/article?' + card.query};
    }
    const card = articleShare(this.data);
    if (!card || !card.title) return require('../../utils/share.js').homeCard();
    return {title:card.title, imageUrl:card.imageUrl, path:'/pages/article/article?' + card.query};
  },

  onShareTimeline() {
    return articleShare(this.data) || {};
  },
});
