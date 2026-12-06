export const topic = {
  id: 'fixture-topic', title: '学习时应该先看全局还是先动手？', category: '求学深造',
  heat: '演示数据', hook: '这是用于接口联调的虚构样例。', intro: '下面是两种学习方式的示例，不是真实知乎讨论。',
  answerCount: 0, suggestions: ['如何选择学习方式？'],
  stances: [
    { id: 'overview', label: '先看全局', claim: '先了解整体结构。', evidence: '演示观点，无事实断言。', share: 50,
      sources: [{ id: 's-overview', author: '演示作者', votes: 0, excerpt: '仅供演示', url: 'https://www.zhihu.com/search?type=content&q=%E5%AD%A6%E4%B9%A0' }] },
    { id: 'practice', label: '先动手', claim: '先试着解决问题。', evidence: '演示观点，无事实断言。', share: 50,
      sources: [{ id: 's-practice', author: '演示作者', votes: 0, excerpt: '仅供演示', url: 'https://www.zhihu.com/search?type=content&q=%E5%AE%9E%E8%B7%B5' }] },
  ],
}
