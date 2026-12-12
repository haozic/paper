/* Shared reading tools. Notes are private to the current browser profile. */
const ReaderTools = (() => {
    'use strict';
    const key = 'reader-notes-v1';
    const fonts = { system: '系统默认', serif: '思源宋体', kai: '霞鹜文楷' };
    const pages = new Map();
    let active, pending, choice, hitBar, dialog, dirty, timer, query = '';
    const el = (tag, cls = '', label) => {
        const node = document.createElement(tag);
        node.className = cls;
        if (label != null) node.textContent = label;
        return node;
    };
    function button(label, action, cls) {
        const b = el('button', cls, label);
        b.type = 'button';
        b.onclick = action;
        return b;
    }
    function notify(message) {
        const toast = document.querySelector('.read-message') || el('div', 'read-message');
        toast.setAttribute('role', 'status');
        document.body.append(toast);
        toast.textContent = message;
        clearTimeout(timer);
        timer = setTimeout(() => toast.remove(), 2600);
    }
    function issue(mag, count, node) {
        const id = 'seen-issues-' + mag;
        const old = localStorage.getItem(id);
        const title = node.closest('.mag-info')?.querySelector('h2');
        if (!title) return;
        title.dataset.issues = count;
        if (!old || location.hash.startsWith('#m=' + mag)) localStorage.setItem(id, count);
        else if (count > Number(old)) title.classList.add('has-new');
    }
    function seen(mag) {
        const title = document.getElementById(mag + 'Issues')?.closest('.mag-info')?.querySelector('h2');
        if (title?.dataset.issues) {
            localStorage.setItem('seen-issues-' + mag, title.dataset.issues);
            title.classList.remove('has-new');
        }
    }
    function center(menu, current) {
        if (!current) return;
        const pad = Math.max(0, (menu.clientHeight - current.offsetHeight) / 2);
        current.parentElement.style.paddingBlock = pad + 'px';
        menu.scrollTop += current.getBoundingClientRect().top - menu.getBoundingClientRect().top - pad;
    }
    function font(name) {
        const root = document.documentElement;
        root.dataset.readerFont = Object.hasOwn(fonts, name) ? name : 'system';
        document.querySelectorAll('.reader-font').forEach(s => s.value = root.dataset.readerFont);
        if (root.dataset.readerFont === 'system') return;
        document.fonts.load('20px Reader-' + name).catch(() => {
            if (root.dataset.readerFont === name) {
                font('system');
                notify('字体未能加载，已使用系统默认字体');
            }
        });
    }
    function setup(page) {
        const heading = page.querySelector('.asp-title');
        const select = el('select', 'reader-font');
        select.setAttribute('aria-label', '阅读字体');
        for (const [value, name] of Object.entries(fonts)) select.add(new Option(name, value));
        select.onchange = () => {
            localStorage.setItem('reader-font', select.value);
            font(select.value);
        };
        heading.append(button('笔记', () => {
            if (active && active.body.getClientRects().length) {
                page.querySelector('.asp-close-btn')?.click();
                showList();
            }
            else notify('正文尚未加载');
        }, 'reader-notes'), select);
    }
    function read() {
        try {
            const items = JSON.parse(localStorage.getItem(key) || '[]');
            if (Array.isArray(items)) return items;
        } catch (_) { /* Preserve unreadable data. */ }
        notify('笔记读取失败，原数据已保留');
        return null;
    }
    function save(note, remove = false) {
        const all = read();
        if (!all) return false;
        const rows = all.filter(n => n.id !== note.id);
        if (!remove) rows.unshift(note);
        try { localStorage.setItem(key, JSON.stringify(rows)); }
        catch (_) { alert('保存失败，请检查浏览器存储空间'); return false; }
        pages.forEach(refresh => refresh());
        if (active) paint();
        return true;
    }
    // Offsets refer to plain text. A unique quote can survive a corrected paragraph.
    function locate(note, text) {
        if (note.start >= 0 && text.startsWith(note.quote, note.start)) return note.start;
        const pos = text.indexOf(note.quote);
        return pos >= 0 && text.indexOf(note.quote, pos + 1) < 0 ? pos : -1;
    }
    function paint() {
        const { body, info, text, hits } = active;
        body.querySelectorAll('.reader-fragment').forEach(span => span.replaceWith(...span.childNodes));
        body.normalize();
        const notes = (read() || []).filter(n => n.mag === info.mag && n.url === info.url)
            .map(n => ({ ...n, start: locate(n, text) })).sort((a, b) => a.start - b.start);
        active.notes = notes;
        const ranges = notes.filter(n => n.start >= 0)
            .map(n => ({ start: n.start, end: n.start + n.quote.length, note: n.id }))
            .concat(hits).sort((a, b) => a.start - b.start);
        if (!ranges.length) return;
        // Split only text nodes so emphasis, links and paragraph indentation survive.
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        let offset = 0, cursor = 0;
        for (const node of nodes) {
            const from = offset;
            offset += node.length;
            while (cursor < ranges.length && ranges[cursor].end <= from) cursor++;
            const inside = [], boundaries = new Set([from, offset]);
            for (let j = cursor; j < ranges.length && ranges[j].start < offset; j++) {
                const r = ranges[j];
                if (r.end <= from) continue;
                inside.push(r);
                boundaries.add(Math.max(from, r.start));
                boundaries.add(Math.min(offset, r.end));
            }
            if (!inside.length) continue;
            const cuts = [...boundaries].sort((a, b) => a - b);
            const fragment = document.createDocumentFragment();
            for (let i = 1; i < cuts.length; i++) {
                const start = cuts[i - 1];
                const part = text.slice(start, cuts[i]);
                const span = el('span', 'reader-fragment', part);
                for (const r of inside) {
                    if (start < r.start || start >= r.end) continue;
                    if (r.note) span.dataset.note = r.note;
                    if (r.hit != null) span.dataset.hit = r.hit;
                }
                fragment.append(span.attributes.length > 1 ? span : part);
            }
            node.replaceWith(fragment);
        }
        if (active.index >= 0) highlight(false);
    }
    function jump(note) {
        const span = [...active.body.querySelectorAll('[data-note]')].find(s => s.dataset.note === note.id);
        if (!span) return notify('原文有变动，未能准确定位摘录');
        span.scrollIntoView({ block: 'center', behavior: 'instant' });
        span.animate([{ backgroundColor: '#e6aa4166' }, { backgroundColor: 'transparent' }], 1600);
    }
    function highlight(scroll = true) {
        const { body, index, hits } = active;
        body.querySelectorAll('.current-hit').forEach(s => s.classList.remove('current-hit'));
        const found = body.querySelectorAll('[data-hit="' + index + '"]');
        found.forEach(s => s.classList.add('current-hit'));
        if (scroll) found[0]?.scrollIntoView({ block: 'center' });
        hitBar.firstChild.textContent = (index + 1) + ' / ' + hits.length;
    }
    function showHits() {
        const ctx = active;
        const move = delta => {
            ctx.index = (ctx.index + delta + ctx.hits.length) % ctx.hits.length;
            highlight();
        };
        hitBar = el('div', 'read-pop hit-bar');
        const status = el('span');
        status.setAttribute('aria-live', 'polite');
        hitBar.append(status, button('上一处', () => move(-1)), button('下一处', () => move(1)),
            button('关闭', () => {
                hitBar.remove();
                ctx.hits = [];
                ctx.index = -1;
                paint();
            }));
        ctx.body.closest('.article-page').append(hitBar);
        move(1);
    }
    function reset() {
        choice?.remove();
        hitBar?.remove();
        dialog?.close();
        active = null;
    }
    function attach(body, info) {
        reset();
        const text = body.textContent;
        const hits = [];
        if (query) {
            const pattern = new RegExp(query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'gi');
            for (const m of text.matchAll(pattern))
                hits.push({ start: m.index, end: m.index + m[0].length, hit: hits.length });
        }
        query = '';
        active = { body, info, text, hits, index: -1 };
        font(localStorage.getItem('reader-font'));
        body.querySelectorAll('img').forEach(img => {
            let block = img;
            while (block.parentElement && block.parentElement !== body) block = block.parentElement;
            const caption = block.nextElementSibling;
            const label = caption?.textContent.trim();
            if (label && label.length <= 400 && /图为|图中|^(?:图[：:注片]|摄影[：:])|(?:供图|提供|制图|摄)[。）)]?$/.test(label))
                caption.classList.add('reader-caption');
        });
        paint();
        const note = pending;
        pending = null;
        if (note?.url === info.url || hits.length) {
            document.getElementById('articleContinue').hidden = true;
            if (note?.url === info.url) jump(note);
            else showHits();
        }
    }
    function selection() {
        choice?.remove();
        const sel = window.getSelection();
        if (!active || !sel?.rangeCount || sel.isCollapsed || dialog?.open) return;
        const range = sel.getRangeAt(0);
        const { body, text, info, notes } = active;
        if (!body.contains(range.commonAncestorContainer)) return;
        const before = range.cloneRange();
        before.selectNodeContents(body);
        before.setEnd(range.startContainer, range.startOffset);
        const raw = range.toString();
        const quote = raw.trim();
        if (!quote) return;
        const start = before.toString().length + raw.length - raw.trimStart().length;
        if (!text.startsWith(quote, start)) return;
        const overlap = notes.find(n => n.start >= 0 && n.start < start + quote.length && start < n.start + n.quote.length);
        const excerpt = sel.toString().trim().replace(/\n{2,}/g, '\n') || quote;
        const note = { ...info, quote, excerpt, start, thought: '', date: Date.now(), id: crypto.randomUUID() };
        const act = write => {
            sel.removeAllRanges();
            choice.remove();
            if (write) edit(note);
            else if (save(note)) notify('已划线');
        };
        choice = el('div', 'read-pop select-pop');
        choice.onpointerdown = e => e.preventDefault();
        if (overlap) choice.append(button('查看笔记', () => { sel.removeAllRanges(); showList(overlap.id); }));
        else choice.append(button('划线', () => act(false)), button('写想法', () => act(true)));
        body.closest('.article-page').append(choice);
        const box = range.getBoundingClientRect();
        if (box.bottom < 0 || box.top > innerHeight) { choice.hidden = true; return; }
        const half = choice.offsetWidth / 2;
        const x = Math.max(half + 8, Math.min(innerWidth - half - 8, box.left + box.width / 2));
        const y = box.top > 110 ? box.top - 59 : Math.min(innerHeight - 144, box.bottom + 18);
        choice.style.left = x + 'px';
        choice.style.top = Math.max(10, y) + 'px';
    }

    function dismiss() {
        if (!dirty || confirm('放弃尚未保存的想法？')) dialog.close();
    }
    function sheet(page, title) {
        dirty = false;
        if (!dialog) {
            dialog = el('dialog', 'note-sheet');
            dialog.oncancel = e => { e.preventDefault(); dismiss(); };
            dialog.onclick = e => {
                if (e.target !== dialog) return;
                const r = dialog.getBoundingClientRect();
                if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) dismiss();
            };
        }
        if (dialog.parentNode !== page) page.append(dialog);
        const header = el('header');
        header.append(el('strong', '', title), button('关闭', dismiss));
        const content = el('div', 'sheet-scroll');
        dialog.setAttribute('aria-label', title);
        dialog.replaceChildren(header, content);
        if (!dialog.open) dialog.showModal();
        return content;
    }
    function edit(note, fromList = false) {
        const page = fromList || !active?.body.getClientRects().length ? document.body : active.body.closest('.article-page');
        const content = sheet(page, note.thought ? '编辑想法' : '写想法');
        const input = el('textarea');
        input.value = note.thought;
        input.placeholder = '写下你的想法…';
        input.setAttribute('aria-label', '我的想法');
        const done = button('保存', () => {
            const thought = input.value.trim();
            if (!thought || !save({ ...note, thought })) return;
            dirty = false;
            if (fromList) dialog.close();
            else showList(note.id);
        }, 'save-thought');
        input.oninput = () => {
            dirty = input.value !== note.thought;
            done.disabled = !input.value.trim();
        };
        input.oninput();
        content.append(el('blockquote', 'edit-quote', note.excerpt || note.quote), input, done);
        input.focus();
    }
    function card(note, open, inBook) {
        const card = el('article', 'thought-card');
        const date = new Date(note.date);
        const head = el('header');
        const actions = el('div', 'note-actions');
        actions.hidden = true;
        const more = button('•••', () => {
            const opening = actions.hidden;
            closeActions();
            actions.hidden = !opening;
            more.setAttribute('aria-expanded', String(opening));
            if (opening) actions.scrollIntoView({block:'nearest'});
        }, 'note-more');
        more.setAttribute('aria-label', '笔记操作');
        more.setAttribute('aria-expanded', 'false');
        head.append(el('time', '', date.toLocaleDateString('zh-CN', {year:'numeric', month:'long', day:'numeric'})), more);
        actions.append(button(note.thought ? '编辑想法' : '写想法', () => edit(note, inBook)));
        if (note.thought) actions.append(button('仅删想法', () => {
            if (!confirm('删除想法并保留原文划线？')) return;
            if (save({...note, thought:''}) && !inBook) showList(note.id);
        }));
        actions.append(button('删除划线', () => {
            if (!confirm(note.thought ? '删除这条划线及想法？' : '删除这条划线？')) return;
            if (save(note, true) && !inBook) showList();
        }, 'remove-note'));
        card.append(head, actions);
        if (note.thought) card.append(button(note.thought, open, 'thought-text'));
        const citation = el('div', 'note-citation');
        const quote = button(note.excerpt || note.quote, open, 'note-quote');
        citation.append(quote);
        if (inBook) citation.append(button(note.title + ' · ' + note.source, open, 'note-source'));
        card.append(citation);
        requestAnimationFrame(() => {
            if (!quote.isConnected || quote.scrollHeight <= quote.clientHeight + 1) return;
            const toggle = button('⌄', () => {
                const expanded = quote.classList.toggle('expanded');
                toggle.setAttribute('aria-expanded', String(expanded));
                toggle.setAttribute('aria-label', expanded ? '收起摘录' : '展开摘录');
            }, 'quote-toggle');
            toggle.setAttribute('aria-label', '展开摘录');
            toggle.setAttribute('aria-expanded', 'false');
            citation.append(toggle);
        });
        return card;
    }
    function closeActions() {
        document.querySelectorAll('.note-actions:not([hidden])').forEach(a => {
            a.hidden = true;
            a.parentElement.querySelector('.note-more').setAttribute('aria-expanded', 'false');
        });
    }
    function showList(id) {
        choice?.remove();
        const content = sheet(active.body.closest('.article-page'), '本篇笔记 · ' + active.notes.length);
        if (!active.notes.length) content.append(el('p', 'note-empty', '选中正文或小标题，划线或写想法'));
        for (const note of active.notes) {
            const row = card(note, () => { dialog.close(); jump(note); }, false);
            content.append(row);
            if (note.id === id) {
                row.classList.add('current-note');
                requestAnimationFrame(() => {
                    content.scrollTop = row.offsetTop - content.offsetTop - Math.max(0, (content.clientHeight - row.offsetHeight) / 2);
                });
            }
        }
    }
    function book(host, favorites, open) {
        if (pages.has(host)) return pages.get(host)();
        const speech = host.id === 'speechBook';
        const bar = el('div', 'book-bar');
        const tabs = el('div', 'book-tabs');
        const input = el('input');
        input.type = 'search';
        input.placeholder = '搜索收藏';
        input.setAttribute('aria-label', '搜索收藏');
        const list = el('div', 'thought-list');
        let mode = 0, selectedUrl = '';
        function filter() {
            const term = input.value.trim().toLowerCase();
            const rows = favorites.querySelectorAll('.saved-row');
            let count = 0;
            for (const row of rows) {
                row.hidden = !row.textContent.toLowerCase().includes(term);
                if (!row.hidden) count++;
            }
            if (!mode) {
                list.replaceChildren();
                if (rows.length && !count) list.append(el('p', 'note-empty', '没有匹配的文章'));
                return;
            }
            const matches = (read() || []).filter(n => (n.mag === 'speeches') === speech &&
                (!selectedUrl || n.url === selectedUrl) && (mode === 2 || n.thought) && [n.title,n.source,n.thought,n.quote].some(t => t.toLowerCase().includes(term)));
            list.replaceChildren(...matches.map(n => card(n, () => { pending = n; open(n); }, true)));
            if (selectedUrl) list.prepend(button('查看全部想法', () => { selectedUrl = ''; render(); }, 'all-thoughts'));
            if (!matches.length) list.append(el('p', 'note-empty', term ? '没有匹配的笔记' : mode === 1 ? '还没有写下想法' : '还没有划线'));
        }
        function render() {
            [...tabs.children].forEach((b,i) => b.setAttribute('aria-pressed', String(mode === i)));
            const totals = new Map();
            for (const n of read() || []) if (n.thought) totals.set(n.url, (totals.get(n.url) || 0) + 1);
            for (const row of favorites.querySelectorAll('.saved-row')) {
                const url = row.dataset.article;
                row.querySelector('.thought-count')?.remove();
                if (totals.has(url)) row.append(button(totals.get(url) + ' 条想法', () =>
                    favorites.dispatchEvent(new CustomEvent('thoughts', {detail:url})), 'thought-count'));
            }
            favorites.hidden = mode !== 0;
            input.placeholder = ['搜索收藏文章','搜索想法和出处','搜索划线和出处'][mode];
            filter();
        }
        ['文章','想法','划线'].forEach((name,i) => tabs.append(button(name, () => {
            selectedUrl = '';
            mode = i;
            render();
            window.scrollTo(0,0);
        })));
        favorites.addEventListener('thoughts', e => {
            selectedUrl = e.detail;
            mode = 1;
            input.value = '';
            render();
            window.scrollTo(0,0);
        });
        input.oninput = filter;
        bar.append(tabs, input);
        host.append(bar, list);
        pages.set(host, render);
        new MutationObserver(render).observe(favorites, {childList:true});
        render();
    }
    function savedRow(row, url, open, remove) {
        const face = row.querySelector('.result-card-main');
        const star = row.querySelector('.rc-fav-btn');
        const action = button('取消收藏', remove, 'swipe-remove');
        action.tabIndex = -1;
        row.append(action);
        star.onclick = remove;
        face.onclick = () => {
            if (row.classList.contains('revealed')) row.classList.remove('revealed');
            else open();
        };
        let origin;
        row.ontouchstart = e => {
            origin = e.touches.length === 1 ? e.touches[0] : null;
            document.querySelectorAll('.saved-row.revealed').forEach(r => {
                if (r !== row) r.classList.remove('revealed');
            });
        };
        row.ontouchend = e => {
            if (!origin) return;
            const dx = e.changedTouches[0].clientX - origin.clientX;
            const dy = e.changedTouches[0].clientY - origin.clientY;
            if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.5)
                row.classList.toggle('revealed', dx < 0);
        };
        row.dataset.article = url;
    }
    document.addEventListener('click', e => {
        if (!e.target.closest('.note-more')) closeActions();
        if (e.target.closest('#searchResults .result-card-main, #globalSearchResults .result-card-main')) {
            const global = e.target.closest('#globalSearchResults');
            query = document.getElementById(global ? 'globalSearchInput' : 'searchInput').value.trim();
        } else if (!e.target.closest('.select-pop')) query = '';
        const span = e.target.closest('.reader-fragment[data-note]');
        if (span && active?.body.contains(span) && getSelection().isCollapsed) {
            e.preventDefault();
            showList(span.dataset.note);
        }
    }, true);
    let frame;
    function scheduleSelection() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(selection);
    }
    document.addEventListener('selectionchange', scheduleSelection);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && document.querySelector('.note-actions:not([hidden])')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            closeActions();
        }
    }, true);
    window.addEventListener('scroll', () => {
        if (choice?.isConnected) scheduleSelection();
    }, {passive:true});
    window.addEventListener('storage', e => {
        if (e.key === key) {
            if (active) paint();
            pages.forEach(refresh => refresh());
        }
    });
    setup(document.getElementById('articlePage'));
    return { setup, attach, reset, issue, seen, center, book, savedRow };
})();
