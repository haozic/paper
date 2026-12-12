Component({
  properties: { fontStyle:String, quote:String, initial:String, dark:Boolean },
  data: { draft:'', keyboard:0, canSave:false },
  lifetimes: { attached() { const draft=this.properties.initial || ''; this.setData({draft,canSave:!!draft.trim()}); } },
  methods: {
    input(e) { this.setData({draft:e.detail.value,canSave:!!e.detail.value.trim()}); },
    resize(e) { this.setData({keyboard:Math.max(0,e.detail.height || 0)}); },
    cancel() {
      if (this.data.draft === (this.properties.initial || '')) return this.triggerEvent('cancel');
      wx.showModal({title:'放弃未保存的想法？',confirmText:'放弃',cancelText:'继续编辑',success:res => {
        if (res.confirm) this.triggerEvent('cancel');
      }});
    },
    save() { const value=this.data.draft.trim(); if (value) this.triggerEvent('save',{value}); },
    noop() {},
  },
});
