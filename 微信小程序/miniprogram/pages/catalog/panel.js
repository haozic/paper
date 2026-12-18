const nav = require('../../utils/nav.js');
const {MAGAZINES} = require('../../utils/config.js');
const {data,onResize,onUnload,...methods} = require('./options.js')();
Component({
  options:{styleIsolation:'apply-shared'},
  properties:{journal:String,night:Boolean},
  data,
  observers:{
    journal(mag) { if (this.embedded) this.showMagazine(mag); },
    night(dark) { this.setData({themeClass:dark ? 'theme-dark' : ''}); },
  },
  lifetimes:{
    attached() {
      this.embedded = true;
      this.setData(nav.metrics());
      onResize.call(this);
      this.showMagazine(this.properties.journal);
    },
    detached() { onUnload.call(this); },
  },
  pageLifetimes:{resize:onResize},
  methods:{
    ...methods,
    showMagazine(mag) {
      if (!MAGAZINES[mag] || this.loadedMag === mag) return;
      this.loadedMag = mag;
      this.setData({mag,magName:MAGAZINES[mag].name});
      this.scrollCatalogTo(0);
      this.loadCatalog(mag);
    },
    recordScroll(e) { this.scrollPosition=e.detail.scrollTop; this.autoExpand(e.detail.scrollTop); },
    scrollCatalogTo(top) {
      this.setData({scrollTop:this.scrollPosition || 0},()=>this.setData({scrollTop:top}));
    },
    async refreshList() {
      if (this.data.refreshing) return;
      this.setData({refreshing:true});
      try { await this.loadCatalog(this.data.mag,true); }
      finally { this.setData({refreshing:false}); }
    },
  },
});
