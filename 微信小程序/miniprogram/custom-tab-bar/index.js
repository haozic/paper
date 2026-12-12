Component({
  properties:{settingsRoot:Boolean,night:Boolean},
  data: {
    selected: 0,
    hidden: true,
    dark: false,
    items: [
      { url: '/pages/index/index', label: '首页', icon: 'home' },
      { url: '/pages/favorites/favorites', label: '收藏', icon: 'bookmark' },
      {url:'/pages/settings/settings', label:'设置', icon:'gear'},
    ],
  },
  methods: {
    search(){const pages=getCurrentPages(),page=pages[pages.length-1];wx.navigateTo({url:'/pages/search/search'+(page.route==='pages/catalog/catalog'?'?mag='+page.data.mag:'')});},
    onSelect(e) {
      const index = Number(e.currentTarget.dataset.index);
      const item = this.data.items[index];
      const pages=getCurrentPages(), page=pages[pages.length-1];
      if (!item || '/'+page.route===item.url) return;
      if(index===2) return wx.navigateTo({url:item.url});
      wx.switchTab({ url: item.url });
    },
  },
});
