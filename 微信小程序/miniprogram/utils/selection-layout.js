// 在一次排版中只建立一次行索引。坐标以测量时的视口为准，滚动仅改变偏移量。
function linesFor(rects) {
  const rows = [];
  rects.forEach((r, i) => {
    const row = rows[rows.length - 1];
    const mid = (r.top + r.bottom) / 2;
    if (!row || mid > row.bottom || mid < row.top) {
      rows.push({top:r.top, bottom:r.bottom, start:i, end:i});
    } else {
      row.end = i;
      row.top = Math.min(row.top, r.top);
      row.bottom = Math.max(row.bottom, r.bottom);
    }
  });
  return rows;
}

function nearest(rects, rows, x, y, previous) {
  if (!rows.length) return -1;
  let low = 0, high = rows.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (y > (rows[mid].bottom + rows[mid+1].top) / 2) low = mid + 1;
    else high = mid;
  }
  const row = rows[low];
  // 容忍手指轻颤，不因左右移动而跳到更长的相邻行。
  if (previous >= row.start && previous <= row.end) {
    const r = rects[previous];
    if (x >= r.left - 2 && x <= r.right + 2) return previous;
  }
  let best = row.start, distance = Infinity;
  for (let i = row.start; i <= row.end; i++) {
    const r = rects[i];
    const d = Math.max(r.left - x, 0, x - r.right);
    if (d < distance) { best = i; distance = d; }
  }
  return best;
}

module.exports = { linesFor, nearest };
