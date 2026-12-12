/**
 * 正文渲染：把抓取下来的正文文本转成 rich-text 能吃的 HTML 片段。
 *
 * 数据里的正文以纯文本为主（段落用空行分隔），少量段落带 <div style="text-align:center">
 * 之类的块级标签，还混着 markdown 的 **粗体**、*斜体*、[链接](url)、![图](url)。
 * 这里做两件事：
 *
 *   1. 消毒：只保留白名单标签与白名单属性，其余一律转义，防止正文里的脚本被渲染；
 *   2. 排版：按段拆开，识别小标题与编号标题，套上网站同款样式。
 *
 * 规则与网站 assets/js/app.js 的 sanitizeHtmlTag / processInlineMarkdown / renderMarkdown 保持一致。
 */

const { escapeHtml } = require('./format.js');

/** 允许保留的标签。 */
const SAFE_TAG_NAMES = /^(div|span|p|br|strong|em|b|i|img|a|blockquote|ul|ol|li|table|tr|td|th|tbody|thead|hr|sub|sup|center|h[1-6]|figure|figcaption|font|u|s|del|ins|mark|small|big)$/i;

/** 允许保留的属性。 */
const SAFE_ATTRS = /^(style|class|src|alt|href|title|align|width|height|colspan|rowspan|target|rel|color|size|face|id)$/i;

function imageUrl(url) {
  return String(url || '').replace(/^http:\/\/(www\.)?qstheory\.cn\//i, 'https://$1qstheory.cn/');
}

/**
 * 过滤单个标签：不在白名单就整体转义。
 * @param {string} tag 原始标签文本
 * @returns {string}
 */
function sanitizeTag(tag) {
  const m = tag.match(/^<\/?([a-zA-Z0-9]+)/);
  if (!m) return escapeHtml(tag);
  const name = m[1].toLowerCase();
  if (!SAFE_TAG_NAMES.test(name)) return escapeHtml(tag);
  if (tag.startsWith('</')) return '</' + name + '>';
  let attrs = '';
  const attrRe = /\s([a-zA-Z-]+)\s*=\s*"([^"]*)"/g;
  let am;
  while ((am = attrRe.exec(tag)) !== null) {
    if (SAFE_ATTRS.test(am[1])) {
      const key = am[1].toLowerCase();
      if (name === 'img' && (key === 'width' || key === 'height' || key === 'style')) continue;
      attrs += ' ' + key + '="' + (name === 'img' && key === 'src' ? imageUrl(am[2]) : am[2]) + '"';
    }
  }
  if (name === 'img') attrs += ' style="display:block;max-width:100%;height:auto;margin:16px auto;border-radius:12px;"';
  const selfClose = tag.endsWith('/>') ? ' /' : '';
  return '<' + name + attrs + selfClose + '>';
}

/**
 * 处理行内 markdown：标签原样（过滤后）保留，文本先转义再还原 markdown 标记。
 * @param {string} text 一段文本
 * @returns {string} HTML 片段
 */
function processInline(text) {
  const parts = String(text == null ? '' : text).split(/(<[^>]+>)/g);
  let out = '';
  parts.forEach((part) => {
    if (part.startsWith('<') && part.endsWith('>')) {
      out += sanitizeTag(part);
      return;
    }
    let s = escapeHtml(part);
    // 图片要在链接之前处理
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
      return '<img src="' + imageUrl(url) + '" alt="' + alt + '" style="display:block;max-width:100%;height:auto;margin:16px auto;border-radius:12px;" />';
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => {
      return '<a href="' + url + '">' + txt + '</a>';
    });
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*(.+?)\*/g, '<em>$1</em>');
    out += s;
  });
  return out;
}

/**
 * 是否是中文编号标题（一、二、…… /（一）/ 第一章 / 第一部分）。
 * @param {string} text 段落文本
 * @returns {boolean}
 */
function isChineseHeading(text) {
  return /^[一二三四五六七八九十]{1,3}、/.test(text) ||
    /^[（(][一二三四五六七八九十]{1,3}[）)]/.test(text) ||
    /^第[一二三四五六七八九十百]{1,4}[章节部分条]/.test(text);
}

function cleanTitle(text) {
  return text.replace(/<[^>]*>/g, '').replace(/\*\*/g, '').replace(/[#※\s　]/g, '');
}

function paragraphs(body) {
  return String(body).replace(/\r\n?/g, '\n').split(/\n{2,}/);
}

// 与阅读页使用相同的段落编号，排除链接地址、样式和重复标题。
function findPassage(body, title, query) {
  const parts = paragraphs(body);
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  for (let id = 0; id < parts.length; id++) {
    const raw = parts[id].trim();
    if (!raw || (id === 0 && cleanTitle(raw) === cleanTitle(title))) continue;
    const text = raw.replace(/<[^>]*>/g, '').replace(/!?\[([^\]]*)\]\([^)]+\)/g, (link, label) => link[0] === '!' ? '' : label)
      .replace(/\*/g, '').replace(/^#{1,3}\s+/, '').replace(/\s+/g, ' ').trim();
    const pos = text.toLowerCase().indexOf(needle);
    if (pos < 0) continue;
    const end = pos + needle.length;
    return { id, before: (pos > 22 ? '…' : '') + text.slice(Math.max(0, pos - 22), pos),
      match: text.slice(pos, end), after: text.slice(end, end + 44) + (text.length > end + 44 ? '…' : '') };
  }
  return null;
}

/**
 * 把正文渲染成 rich-text 的 HTML。
 *
 * @param {string} body 正文文本
 * @param {object} opts {title, indent, headingColor}
 *   title：文章标题。来源页会把标题重复放进正文首段，这里按标题去掉重复的那段。
 *   indent：首行缩进（em），0 表示不缩进。
 * @returns {object} {html, plain, words}
 */
function renderBody(body, opts) {
  const o = opts || {};
  const indent = o.indent === undefined ? 2 : o.indent;
  const title = o.title || '';
  const headingColor = /^#[0-9a-f]{6}$/i.test(o.headingColor || '') ? o.headingColor : '#8b0000';
  // 缩进为 0 时不写 text-indent，输出更干净
  const indentStyle = indent ? 'text-indent:' + indent + 'em;' : '';
  const paragraphStyle = 'margin:0 0 ' + (indent ? '.67em' : '.9em') + ';text-align:justify;' + indentStyle;
  const centerStyle = 'text-align:center;text-indent:0;';
  const centeredBlock = /^<(div|p|center)\b([^>]*)>([\s\S]+)<\/\1>$/i;
  const headingStyle = 'margin:0 0 .5em;font-weight:700;color:' + headingColor + ';';
  const subheadingStyle = 'margin:1.1em 0 .5em;font-weight:700;';
  if (!body) return { blocks: [], html: '', plain: '', words: 0 };

  const blocks = [];

  let followsImage = false;
  paragraphs(body).forEach((p, index) => {
    // 部分旧稿的独立加粗行叠用了多层 **，只归一化整行成对的标记。
    const raw = p.trim().replace(/^(?:\*\*)+([^*\n]+?)(?:\*\*)+$/gm, '**$1**');
    if (!raw) return;

    if (index === 0 && title && cleanTitle(raw) === cleanTitle(title)) return;
    const text = raw.replace(/<[^>]*>/g, '').replace(/\*\*/g, '').trim();
    const unwrapped = raw.replace(/^<(div|p)\b[^>]*>([\s\S]*)<\/\1>$/i, '$2').trim()
      .replace(/^\*\*([\s\S]+)\*\*$/, '$1').trim();
    const image = unwrapped.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/i);
    if (image) {
      blocks.push({ id: index, image: imageUrl(image[2]), alt: image[1], html: processInline(unwrapped) });
      followsImage = true;
      return;
    }
    const caption = followsImage && text.length <= 400 &&
      /图为|图中|^(?:图[：:注片]|摄影[：:])|(?:供图|提供|制图|摄)[。）)]?$/.test(text);
    const wrapper = raw.match(centeredBlock);
    const centered = wrapper && (wrapper[1].toLowerCase() === 'center' ||
      /(?:text-align\s*:\s*center\b|\balign\s*=\s*["']?center\b)/i.test(wrapper[2]));
    const block = { id: index, html: caption
      ? '<p style="font-size:.85em;line-height:1.55;color:var(--paper-text-2);' +
        (centered ? centerStyle : 'text-align:left;') + 'margin:0 0 1em;">' + escapeHtml(text) + '</p>'
      : renderParagraph(raw, centered ? wrapper[3] : null) };
    blocks.push(block);
    followsImage = /!\[[^\]]*\]\(|<img\b/i.test(raw);
  });
  const plain = blocks.map((block) => block.html.replace(/<[^>]*>/g, '')).join('\n')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return { blocks, html: blocks.map((block) => block.html).join(''), plain, words: plain.replace(/\s+/g, '').length };

  function renderParagraph(raw, centeredText) {
    // markdown 图片段落是块级元素，不包 <p>
    if (raw.startsWith('![') || raw.startsWith('**![')) {
      return processInline(raw);
    }

    const sourceCentered = centeredText !== null;
    const styleForText = sourceCentered ? centerStyle : paragraphStyle;
    function heading(text, primary) {
      const marker = text.match(/^([一二三四五六七八九十百]+、|[（(][一二三四五六七八九十百]+[）)])/);
      const hanging = marker ? marker[0].length : 0;
      const inset = indent + hanging;
      let alignment = centerStyle;
      if (!sourceCentered) {
        alignment = 'text-align:left;' + indentStyle;
        if (!primary) {
          alignment = 'text-align:left;' + (inset ? 'padding-left:' + inset + 'em;' : '') +
            (hanging ? 'text-indent:-' + hanging + 'em;' : '');
        }
      }
      const style = (primary ? headingStyle : subheadingStyle) + 'font-size:1em;' + alignment;
      return '<p class="' + (primary ? 'md-heading' : 'md-subheading') + '" style="' + style + '">' + processInline(text) + '</p>';
    }

    const markdown = raw.match(/^(#{1,3})\s+([\s\S]+)$/);
    if (markdown) return heading(markdown[2], markdown[1].length < 3);

    if (sourceCentered) {
      // 只清除居中行两端的占位空格，保留署名内部的分隔。
      const inner = centeredText.trim().replace(/^(\*\*|<strong>|<b>)\s+|\s+(\*\*|<\/strong>|<\/b>)$/gi, '$1$2');
      const label = inner.replace(/^(?:\*\*|<strong>|<b>)([\s\S]+?)(?:\*\*|<\/strong>|<\/b>)$/i, '$1');
      const caption = /^(?:◎|图[：:片注]|[（(]?(?:19|20)\d{2}年)|(?:供图|摄|摄影|制图)[。）)]?$/.test(label);
      const byline = o.author && label.replace(/\s/g, '') === o.author.replace(/\s/g, '');
      if (!caption && !byline && !/[<>]/.test(label) && (label !== inner || isChineseHeading(label))) raw = label !== inner ? '**' + label + '**' : label;
      else return '<p style="' + centerStyle + '">' + processInline(inner) + '</p>';
    }

    // 块级 HTML 段落直接输出
    if (raw.startsWith('<div') || raw.startsWith('<img') || raw.startsWith('<table') ||
        raw.startsWith('<figure') || raw.startsWith('<a ')) {
      return processInline(raw);
    }

    const processed = processInline(raw);
    const strongOnly = processed.startsWith('<strong>') && processed.endsWith('</strong>') &&
      processed.indexOf('<strong>') === processed.lastIndexOf('<strong>');

    const label = strongOnly ? raw.replace(/^(?:\*\*|<strong>)([\s\S]*)(?:\*\*|<\/strong>)$/, '$1') : raw;
    const summary = /^([一二三四五六七八九十]+是)/.test(label);
    if (strongOnly || isChineseHeading(label) || summary) {
      const lead = label.match(/^(.{2,60}?[。！？：:])([\s\S]+)$/);
      if (lead && !(sourceCentered && label.length <= 70 && !/[。！？]/.test(label))) return '<p style="' + styleForText + '"><strong>' + processInline(lead[1]) +
        '</strong>' + processInline(lead[2]) + '</p>';
      if (label.length <= 70 && (!summary || strongOnly)) {
        const secondary = /^[（(]|^【|[。！？]$/.test(label);
        return heading(label, !secondary);
      }
      return '<p style="' + styleForText + '">' + processInline(label) + '</p>';
    }

    return '<p style="' + styleForText + '">' + processed + '</p>';
  }
}

/**
 * 取正文摘要：去掉标记后的前若干字。
 * @param {string} body 正文文本
 * @param {number} max 字数
 * @returns {string}
 */
function snippet(body, max) {
  if (!body) return '';
  const plain = String(body)
    .replace(/<[^>]*>/g, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const n = max || 90;
  return plain.length > n ? plain.slice(0, n) + '…' : plain;
}

// 在已消毒的 HTML 文本节点间查找，保留内联格式，不匹配属性或地址。
function indexMatches(blocks, keyword) {
  const hits = [];
  if (!keyword) return hits;
  const needle = keyword.trim().replace(/\s+/g, ' ');
  if (!needle) return hits;
  const literal = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(literal, 'gi');
  const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };
  blocks.forEach((block, blockIndex) => {
    const encoded = block.html.replace(/<[^>]*>/g, '');
    const boundaries = [0];
    let visible = '';
    encoded.replace(/&(?:amp|lt|gt|quot);|\s+|[\s\S]/g, (part, offset) => {
      visible += entities[part] || (/^\s/.test(part) ? ' ' : part);
      boundaries.push(offset + part.length);
      return part;
    });
    let match;
    while ((match = pattern.exec(visible)) !== null) {
      hits.push({ blockIndex, start: boundaries[match.index], end: boundaries[pattern.lastIndex] });
    }
  });
  return hits;
}

function markMatch(html, hit) {
  let offset = 0;
  let marked = '';
  let prefix = '';
  for (const token of html.split(/(<[^>]*>)/g)) {
    if (token.startsWith('<')) {
      marked += token;
      if (offset < hit.end || token.startsWith('</')) prefix += token;
      continue;
    }
    const from = Math.max(0, hit.start - offset);
    const to = Math.min(token.length, hit.end - offset);
    if (from < to) {
      marked += token.slice(0, from) + '<span style="background-color:#ffd86b;color:#342800;">' +
        token.slice(from, to) + '</span>' + token.slice(to);
    } else marked += token;
    prefix += token.slice(0, Math.max(0, to));
    offset += token.length;
  }
  return { marked, prefix };
}

module.exports = {
  SAFE_TAG_NAMES,
  SAFE_ATTRS,
  sanitizeTag,
  processInline,
  isChineseHeading,
  renderBody,
  findPassage,
  indexMatches,
  markMatch,
  snippet,
};
