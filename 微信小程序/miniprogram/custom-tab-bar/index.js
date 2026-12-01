Component({
  data: {
    selected: 0,
    hidden: true,
    dark: false,
    items: [
      { url: '/pages/index/index', label: '首页', icon: 'home' },
      { url: '/pages/catalog/catalog', label: '目录', icon: 'list' },
      { url: '/pages/favorites/favorites', label: '收藏', icon: 'bookmark' },
      { url: '/pages/about/about', label: '关于', icon: 'info' },
    ],
  },
  methods: {
    onSelect(e) {
      const index = Number(e.currentTarget.dataset.index);
      const item = this.data.items[index];
      if (!item || index === this.data.selected) return;
      wx.switchTab({ url: item.url });
    },
  },
});
