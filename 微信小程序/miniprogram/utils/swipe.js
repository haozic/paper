// 收藏列表共用的横向手势；纵向滑动交给微信页面。
module.exports = {
  swipeStart(e) {
    this.gesture = null;
    if (this.data.managing || e.touches.length !== 1) return;
    const { clientX, clientY } = e.touches[0];
    this.gesture = { key: e.currentTarget.dataset.key, x: clientX, y: clientY, axis: '' };
  },

  swipeMove(e) {
    const g = this.gesture;
    if (!g) return;
    if (e.touches.length !== 1) return this.swipeCancel();
    const dx = e.touches[0].clientX - g.x;
    const dy = e.touches[0].clientY - g.y;
    if (!g.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) {
      g.axis = Math.abs(dx) > Math.abs(dy) * 1.3 ? 'x' : 'y';
    }
    if (g.axis !== 'x') return;
    const start = this.data.swipeKey === g.key ? -74 : 0;
    const shift = Math.max(-74, Math.min(0, start + dx));
    this.setData({ dragKey: g.key, shift });
  },

  swipeEnd(e) {
    const g = this.gesture;
    if (!g) return;
    if (g.axis === 'x' && e.changedTouches.length) {
      const dx = e.changedTouches[0].clientX - g.x;
      const open = this.data.swipeKey === g.key ? dx < 25 : dx <= -30;
      this.setData({ swipeKey: open ? g.key : '', dragKey: '' });
      this.swipeTapUntil = Date.now() + 220;
    }
    this.gesture = null;
  },

  swipeCancel() {
    this.gesture = null;
    if (this.data.dragKey) this.setData({ dragKey: '' });
  },

  closeBeforeTap() {
    if (Date.now() < (this.swipeTapUntil || 0)) return true;
    if (!this.data.swipeKey) return false;
    this.setData({ swipeKey: '', dragKey: '' });
    return true;
  },
};
