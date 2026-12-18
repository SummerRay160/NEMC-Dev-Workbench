/** 开发文档页的界面文本（简体中文，源语言）。 */
export default {
  find: {
    placeholder: '在本页中查找',
    position: '{n} / {total}',
    none: '无结果',
    previous: '上一个 (Shift+Enter)',
    next: '下一个 (Enter)',
    close: '关闭 (Esc)'
  },
  sections: { mcguide: '开发指南', mcdocs: 'API 文档', mconline: '教学课程' },
  filter: '按标题筛选',
  searchIn: '在“{section}”下搜索',
  search: '搜索',
  fullText: {
    option: '搜索全文：{keyword}',
    title: '全文搜索：“{keyword}”',
    help: '经官网的搜索接口查找正文：不区分大小写，按整体匹配 (空格也算在内)。点击片段打开这一页，并用页内查找定位到这一处',
    summary: '{section} · {count} 页',
    count: '{n} 处',
    official: '在官网查看',
    close: '关闭搜索结果',
    failed: '全文搜索失败',
    empty: '没有找到包含“{keyword}”的内容',
    emptyHint: '换一个关键词，或切换到其他部分再搜索',
    truncated: '只列出前 {shown} 页，其余可在官网查看'
  },
  toc: '本页目录',
  source: '内容来自我的世界开发者官网，动态访问',
  openInBrowser: '在浏览器中打开',
  stale: '网络不可用，显示缓存内容',
  updated: '官网文档已更新',
  failed: '文档读取失败',
  retry: '重试',
  emptyPage: '这一页在官网上没有正文',
  favorites: {
    title: '收藏 {count}',
    empty: '暂无收藏。打开文档并点“收藏本页”后出现收藏页签',
    add: '收藏本页',
    remove: '已收藏'
  },
  welcome: {
    title: '点击左侧栏章节查看文档',
    description: '{section}，共 {count} 篇',
    tipFilter: '左侧目录可按标题筛选，分组可以折叠',
    tipSearch: '右上角搜索：下拉列出匹配的页面与小节标题，回车搜索全文',
    tipFavorite: '常看文档可用“收藏本页”，从顶部的“收藏”快速打开',
    favorites: '本部分的收藏'
  }
}
