// 收藏和设置既支持独立入口，也可以嵌入主页面，复用相同的数据与事件。
module.exports = function registerPanel(options) {
  const {data, onLoad, onResize, onUnload, ...methods} = options;
  Component({
    options:{styleIsolation:'apply-shared'},
    properties:{active:Boolean, night:Boolean},
    data,
    observers:{
      editor(value) { if (this.embedded) this.triggerEvent('editorlock',!!value); },
      active(visible) { if (visible && this.panelReady) this.onShow(); },
      night(dark) { this.setData({themeClass:dark ? 'theme-dark' : ''}); },
    },
    lifetimes:{
      attached() {
        this.embedded = true;
        if (onLoad) onLoad.call(this);
        this.panelReady = true;
        if (this.properties.active) this.onShow();
      },
      detached() { if (onUnload) onUnload.call(this); },
    },
    pageLifetimes:{resize:onResize},
    methods,
  });
};
