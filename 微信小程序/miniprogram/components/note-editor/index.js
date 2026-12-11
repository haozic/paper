Component({
  properties: { quote:String, initial:String, dark:Boolean },
  data: { draft:'', keyboard:0 },
  lifetimes: { attached() { this.setData({draft:this.properties.initial || ''}); } },
  methods: {
    input(e) { this.setData({draft:e.detail.value}); },
    resize(e) { this.setData({keyboard:Math.max(0,e.detail.height || 0)}); },
    cancel() { this.triggerEvent('cancel'); },
    save() { const value=this.data.draft.trim(); if (value) this.triggerEvent('save',{value}); },
    noop() {},
  },
});
