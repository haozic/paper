/**
 * 格式化工具：期号中文数字、字节数、字数、日期。
 */

/** 1~24 期对应的中文数字。 */
const CN = [
  '一', '二', '三', '四', '五', '六', '七', '八', '九', '十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '二十一', '二十二', '二十三', '二十四',
];

/**
 * 期号转中文。超过 24 期或非数字时原样返回。
 * @param {number|string} issue 期号
 * @returns {string}
 */
function cnIssue(issue) {
  const n = parseInt(issue, 10);
  if (!isNaN(n) && n >= 1 && n <= 24) return CN[n - 1];
  return String(issue);
}

/**
 * 期次标签，如「2026年第23期」。
 * @param {number} year 年
 * @param {number} issue 期
 * @returns {string}
 */
function issueLabel(year, issue, mag) {
  if (mag === 'studytimes') return year + '年' + Math.floor(issue / 100) + '月' + (issue % 100) + '日';
  return year + '年第' + cnIssue(issue) + '期';
}

/**
 * 字节数转可读文本，如「1.2 MB」。
 * @param {number} n 字节数
 * @returns {string}
 */
function formatBytes(n) {
  if (!n || n < 0) return '0 B';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

/**
 * 估算中文正文的字数（按字符计，忽略空白）。
 * @param {string} text 正文
 * @returns {number}
 */
function countWords(text) {
  if (!text) return 0;
  const plain = String(text).replace(/<[^>]*>/g, '').replace(/\s+/g, '');
  return plain.length;
}

/**
 * 相对时间，如「3 天前」。
 * @param {number} ts 毫秒时间戳
 * @returns {string}
 */
function fromNow(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
  if (diff < 86400 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
  if (diff < 30 * 86400 * 1000) return Math.floor(diff / 86400000) + ' 天前';
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

/**
 * 补零。
 * @param {number} n 数字
 * @returns {string}
 */
function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

/**
 * 截断文本并补省略号。
 * @param {string} text 原文
 * @param {number} max 最大长度
 * @returns {string}
 */
function ellipsis(text, max) {
  const s = String(text == null ? '' : text);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/**
 * HTML 实体转义，用于把纯文本安全地塞进 HTML 字符串。
 * @param {string} text 原文
 * @returns {string}
 */
function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = {
  CN,
  cnIssue,
  issueLabel,
  formatBytes,
  countWords,
  fromNow,
  pad,
  ellipsis,
  escapeHtml,
};
