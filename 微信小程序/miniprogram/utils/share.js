// 固定卡片不使用当前页面截图，避免带出继续阅读或个人笔记。
function homeCard() {
  return { title: '读报刊，查往期，记想法', path: '/pages/index/index', imageUrl: '/assets/share/home.jpg' };
}

module.exports = { homeCard };
