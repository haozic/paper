Component({
  data: {
    selected: 0,
    hidden: true,
    dark: false,
    items: [
      { url: '/pages/index/index', label: '书架', icon: 'book' },
      { url: '/pages/favorites/favorites', label: '收藏', icon: 'bookmark' },
      {url:'/pages/settings/settings', label:'设置', icon:'gear'},
    ],
  },
  pageLifetimes: { hide() { this.setData({slide:false}); } },
  methods: {
    search(){const pages=getCurrentPages(),page=pages[pages.length-1];wx.navigateTo({url:'/pages/search/search'+(page.route==='pages/catalog/catalog'?'?mag='+page.data.mag:'')});},
    onSelect(e) {
      const index = Number(e.currentTarget.dataset.index);
      const item = this.data.items[index];
      const pages=getCurrentPages(), page=pages[pages.length-1];
      if (!item || '/'+page.route===item.url) return;
      require('../utils/tabbar.js').switchMain(this.data.selected,index,item.url);
    },
  },
});
