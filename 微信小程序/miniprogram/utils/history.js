const PREFIX = "reading-history-v2-";
const INDEX = "reading-history-months";
const IDLE_MS = 120000;
const MAX_MONTHS = 12;
const cache = {};
const dirty = new Set();

function day(time) {
  const date = new Date(time);
  return (
    date.getFullYear() +
    "-" +
    String(date.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(date.getDate()).padStart(2, "0")
  );
}

function months() {
  try {
    return wx.getStorageSync(INDEX) || [];
  } catch (error) {
    return [];
  }
}

function monthData(month) {
  if (!cache[month]) {
    try {
      cache[month] = wx.getStorageSync(PREFIX + month) || {};
    } catch (error) {
      cache[month] = {};
    }
  }
  return cache[month];
}

function flush() {
  if (!dirty.size) return;
  const now = new Date();
  const cutoff = day(new Date(now.getFullYear(), now.getMonth() - MAX_MONTHS + 1, 1)).slice(0,7);
  const keys = Array.from(new Set(months().concat(Object.keys(cache)))).sort();
  while (keys.length && keys[0] < cutoff) {
    const oldest = keys.shift();
    try {
      wx.removeStorageSync(PREFIX + oldest);
    } catch (error) {}
    delete cache[oldest];
    dirty.delete(oldest);
  }
  for (const month of dirty) {
    try {
      wx.setStorageSync(PREFIX + month, cache[month]);
      dirty.delete(month);
    } catch (error) {
      // Storage pressure: reclaim the oldest retained month, then retry once.
      const oldest = keys[0];
      if (oldest && oldest !== month) {
        try {
          wx.removeStorageSync(PREFIX + oldest);
          delete cache[oldest];
          dirty.delete(oldest);
          keys.shift();
          wx.setStorageSync(PREFIX + month, cache[month]);
          dirty.delete(month);
        } catch (retryError) {}
      }
    }
  }
  try {
    wx.setStorageSync(INDEX, keys);
  } catch (error) {}
}

function record(session, time) {
  const date = day(time);
  const month = date.slice(0, 7);
  const data = monthData(month);
  data[date] = data[date] || {};
  dirty.add(month);
  return (
    data[date][session.key] ||
    (data[date][session.key] = {
      mag: session.mag,
      url: session.url,
      title: session.title,
      ms: 0,
      count: 0,
      last: time,
    })
  );
}

function accumulate(page) {
  const session = page._history;
  if (!session || !session.running) return;
  const now = Date.now();
  const end = Math.min(now, session.active + IDLE_MS);
  let start = session.last;
  while (start < end) {
    const midnight = new Date(start);
    midnight.setHours(24, 0, 0, 0);
    const stop = Math.min(end, midnight.getTime());
    const row = record(session, start);
    row.ms += stop - start;
    row.last = Math.min(stop, midnight.getTime() - 1);
    if (!row.count) row.count = 1;
    start = stop;
  }
  session.last = now;
}

function pause(page) {
  page._historyVisible = false;
  accumulate(page);
  const session = page._history;
  if (session) {
    session.running = false;
    clearInterval(session.timer);
  }
  flush();
}

function resume(page) {
  page._historyVisible = true;
  const session = page._history;
  if (!session || session.running) return;
  session.running = true;
  session.last = session.active = Date.now();
  if (!session.counted) {
    record(session, session.last).count++;
    session.counted = true;
    flush();
  }
  session.timer = setInterval(() => {
    accumulate(page);
    flush();
  }, 15000);
}

function touch(page) {
  const session = page._history;
  if (!session || !session.running) return;
  accumulate(page);
  session.active = Date.now();
}

function open(page, mag, article) {
  const visible = page._historyVisible === true;
  pause(page);
  const url = article && (article.u || article.url);
  if (!url) return;
  page._history = {
    mag,
    url,
    title: article.t || article.title || "未命名文章",
    key: mag + "|" + url,
    counted: false,
  };
  page._historyVisible = visible;
  if (visible) resume(page);
}

function read() {
  const data = {};
  Array.from(new Set(months().concat(Object.keys(cache)))).forEach((month) => {
    Object.assign(data, monthData(month));
  });
  return data;
}

module.exports = { open, pause, resume, touch, read, day };
