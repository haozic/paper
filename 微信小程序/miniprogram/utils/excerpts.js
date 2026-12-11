const KEY = 'reader_excerpts';
function all() {
  const value = wx.getStorageSync(KEY);
  return Array.isArray(value) ? value.filter(item => item && item.id && item.url && item.text) : [];
}
function write(items) {
  try { wx.setStorageSync(KEY, items); return true; }
  catch (err) { wx.showToast({ title: '本机保存失败，请重试', icon: 'none' }); return false; }
}
function visible(block) {
  if (!block || block.image || /class="md-(?:sub)?heading"|font-size:\.85em|<img\b/.test(block.html)) return '';
  return block.html.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
}
function locate(item, blocks) {
  if (item.segments && item.segments.length) item = item.segments[0];
  const matches = blocks.map((block,i) => visible(block) === (item.paragraphText || item.text) ? i : -1).filter(i => i >= 0);
  if (matches.length === 1) return matches[0];
  const contextual = matches.filter(i => visible(blocks[i-1]) === item.before && visible(blocks[i+1]) === item.after);
  return contextual.length === 1 ? contextual[0] : -1;
}
function underline(html, clips) {
  let offset = 0;
  return html.replace(/<[^>]*>|&(?:amp|lt|gt|quot);|[^<&]+|[<&]/g, token => {
    if (token.startsWith('<') && token.endsWith('>')) return token;
    const entity = /^&(?:amp|lt|gt|quot);$/.test(token);
    const start = offset;
    offset += entity ? 1 : token.length;
    const cuts = [start, offset];
    for (const clip of clips) {
      for (const edge of [clip.start, clip.start + clip.text.length]) if (edge > start && edge < offset) cuts.push(edge);
    }
    cuts.sort((a,b) => a-b);
    return cuts.slice(1).map((end,i) => {
      const from = cuts[i];
      const part = entity ? token : token.slice(from-start,end-start);
      const mark = clips.find(c => from >= c.start && from < c.start + c.text.length);
      if (!mark) return part;
      const line = mark.note ? 'dotted' : 'solid';
      return '<span style="border-bottom:1px ' + line + ' #70a58b">' + part + '</span>';
    }).join('');
  });
}
function interactiveParagraph(block, notes) {
  const match = /^<p style="([^"]*)">([\s\S]*)<\/p>$/.exec(block.html);
  if (!match || /<(?!\/?(?:strong|em)>)/.test(match[2])) return null;
  const runs = [];
  let offset = 0, bold = false, italic = false;
  for (const token of match[2].split(/(<\/?(?:strong|em)>)/)) {
    if (token.startsWith('<')) {
      if (token.includes('strong')) bold = token === '<strong>';
      else italic = token === '<em>';
      continue;
    }
    const text = token.replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
    const end = offset + text.length;
    const cuts = new Set([offset,end]);
    for (const c of notes) {
      if (!c.paragraphText) continue;
      for (const edge of [c.start,c.start+c.text.length]) if (edge > offset && edge < end) cuts.add(edge);
    }
    const points = Array.from(cuts).sort((a,b) => a-b);
    for (let i=1; i<points.length; i++) {
      const from = points[i-1];
      const marks = notes.filter(c => !c.paragraphText || (from >= c.start && from < c.start+c.text.length));
      let style = (bold ? 'font-weight:bold;' : '') + (italic ? 'font-style:italic;' : '');
      if (marks.length) style += 'border-bottom:1px ' + (marks.some(c=>c.note) ? 'dotted' : 'solid') + ' #70a58b;';
      runs.push({offset:from,text:text.slice(from-offset,points[i]-offset),style,ids:marks.map(c=>c.id)});
    }
    offset = end;
  }
  return {style:match[1],runs};
}

function selectionBlocks(blocks) {
  const paragraphs = {};
  const chars = [];
  const positions = [];
  blocks.forEach((block,index) => {
    const text = visible(block);
    if (!text) return;
    const paragraph = interactiveParagraph(block, []);
    const fallback = /^<(?:p|div)\b[^>]*style=["']([^"']*)["']/.exec(block.html);
    let offset = 0;
    const glyphs = Array.from(text).map(value => {
      const id = chars.length;
      const run = paragraph && paragraph.runs.find(r => offset >= r.offset && offset < r.offset+r.text.length);
      positions.push({index,offset});
      chars.push(value);
      offset += value.length;
      return {value,id,style:run ? run.style : ''};
    });
    paragraphs['p'+block.id] = {style:paragraph ? paragraph.style : fallback ? fallback[1] : '',glyphs};
  });
  return {paragraphs,chars,positions};
}
function selectedSegments(selection, blocks) {
  if (!selection.positions) {
    const text = selection.chars.slice(selection.start,selection.end+1).join('');
    return [{index:selection.index, start:selection.chars.slice(0,selection.start).join('').length,
      paragraphText:selection.chars.join(''),text}];
  }
  const pieces = [];
  for (let n=selection.start; n<=selection.end; n++) {
    const position = selection.positions[n];
    let piece = pieces[pieces.length-1];
    if (!piece || piece.index !== position.index) {
      piece = {index:position.index,start:position.offset,paragraphText:visible(blocks[position.index]),text:''};
      pieces.push(piece);
    }
    piece.text += selection.chars[n];
  }
  return pieces;
}

function citation(item) { return [item.a, '《' + item.magName + '》', item.y + ' 年第 ' + item.i + ' 期', item.t].filter(Boolean).join(' · '); }
function open(item) {
  getApp().globalData.pendingExcerpt = item;
  wx.navigateTo({ url: '/pages/article/article?mag=' + item.mag + '&url=' + encodeURIComponent(item.url) + '&excerpt=' + item.id });
}
module.exports = { all, write, visible, locate, selectionBlocks, selectedSegments, underline, interactiveParagraph, citation, open };
