// 固定卡片不使用当前页面截图，避免带出继续阅读或个人笔记。
function homeCard() {
  return { title: '知更助手', path: '/pages/index/index', imageUrl: '/assets/share/home.jpg' };
}

module.exports = { homeCard };
