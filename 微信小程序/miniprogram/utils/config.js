/**
 * 小程序全局配置。
 *
 * 数据源与网站（https://paper.zhouhao.cn）共用同一套 JSON 文件，
 * 小程序不自带目录与正文数据，全部在线取，内容随网站每日自动更新同步。
 *
 * 收录《求是》《红旗文稿》《党建研究》和《学习时报》；网站的《旗帜》与习近平讲话库不纳入。
 */

/** 数据源域名。需在小程序后台「开发管理 → 开发设置 → 服务器域名」加入 request 合法域名。 */
const DATA_HOST = 'https://paper.zhouhao.cn';

/** 三刊配置。metaUrl / issuesBase 与网站 assets/js/app.js 的 MAGAZINES 保持一致。 */
const MAGAZINES = {
  studytimes: {key:'studytimes', name:'学习时报', fullName:'《学习时报》', source:'https://paper.studytimes.cn/cntheory/', desc:'中共中央党校（国家行政学院）报刊社'},
  qs: {
    key: 'qs',
    name: '求是',
    fullName: '《求是》',
    color: '#8b0000',
    desc: '中共中央委员会机关刊',
    metaUrl: 'data/qs/meta.json',
    issuesBase: 'data/qs/issues',
    source: 'https://www.qstheory.cn/qs/mulu.htm',
  },
  hqwg: {
    key: 'hqwg',
    name: '红旗文稿',
    fullName: '《红旗文稿》',
    color: '#8b0000',
    desc: '政治理论半月刊',
    metaUrl: 'data/hqwg/meta.json',
    issuesBase: 'data/hqwg/issues',
    source: 'https://www.qstheory.cn/hqwglist/mulu.htm',
  },
  djyj: {
    key: 'djyj',
    name: '党建研究',
    fullName: '《党建研究》',
    color: '#8b0000',
    desc: '党建理论与实践研究月刊',
    metaUrl: 'data/meta.json',
    issuesBase: 'data/issues',
    source: 'https://djyj.12371.cn/01',
  },
};

/** 展示顺序，与网站一致（qs → hqwg → djyj），不是字母序。 */
const MAGAZINE_ORDER = ['qs', 'hqwg', 'djyj'];
const SHELF_ORDER = MAGAZINE_ORDER.concat('studytimes');

/** 搜索结果每页条数。 */
const PAGE_SIZE = 20;

/** 正文搜索窗口：最新年份起几年（基准是该刊数据里的最新年份，不是本机时间）。 */
const BODY_YEAR_SPAN = 3;

/** 包内检索索引快照的版本，与构建脚本写入的值一致。 */
const MINI_INDEX_VERSION = '20261201a';

module.exports = {
  DATA_HOST,
  MAGAZINES,
  MAGAZINE_ORDER, SHELF_ORDER,
  PAGE_SIZE,
  BODY_YEAR_SPAN,
  MINI_INDEX_VERSION,
};
