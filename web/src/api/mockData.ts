import type { Topic } from '../types'

const zhihuSearch = (q: string) => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(q)}`

export const INTERESTS = [
  '职场成长',
  '科技 AI',
  '求学深造',
  '社会观察',
  '湾区生活',
  '心理健康',
  '财经理财',
  '文化历史',
]

export const TOPICS: Topic[] = [
  {
    id: 't-ai-cs',
    title: 'AI 都能写代码了，现在读计算机专业还值得吗？',
    category: '科技 AI',
    heat: '1286 万热度',
    hook: '技术变化很快，专业学习和职业选择可以怎样一起考虑？',
    intro:
      '大模型编码能力快速提升，部分公司缩减初级岗位招聘，让很多准大学生和转专业的同学开始犹豫。争议的核心不是“程序员会不会消失”，而是“入门门槛和成长路径会怎么变”。',
    answerCount: 2140,
    suggestions: ['初级岗位真的在减少吗？', '非科班现在转码还来得及吗？', '读 CS 应该重点学什么？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '依然值得',
        claim: 'AI 抬高了工程师的上限，懂底层原理的人反而更稀缺。',
        evidence: '多位一线工程师提到，AI 生成的代码需要有人审查、调试和设计架构，这些能力依赖系统性的计算机训练。',
        share: 46,
        sources: [
          { id: 's1', author: '后端老兵', votes: 18234, excerpt: '会写代码从来不是门槛，知道代码为什么错才是。AI 让这件事更重要了。', url: zhihuSearch('AI 读计算机 值得') },
          { id: 's2', author: '在读博士 Lin', votes: 9120, excerpt: '我们实验室用 AI 后产出翻倍，但出问题时能定位的永远是基础最扎实的人。', url: zhihuSearch('AI 计算机专业 前景') },
        ],
      },
      {
        id: 'b',
        axis: 'mixed',
        label: '要看人',
        claim: '只为高薪而来的人会更难，真正感兴趣的人机会更多。',
        evidence: '招聘方回答普遍提到初级岗位筛选更严，但对有项目经验、能用 AI 提效的候选人需求在上升。',
        share: 38,
        sources: [
          { id: 's3', author: 'HR 小周', votes: 7655, excerpt: '今年校招简历量涨了，门槛也涨了。我们更看重做过完整项目的人。', url: zhihuSearch('校招 计算机 门槛') },
        ],
      },
      {
        id: 'c',
        axis: 'against',
        label: '不建议盲选',
        claim: '行业周期叠加 AI 替代，跟风报考的风险被低估了。',
        evidence: '部分回答引用近两年就业报告，指出部分方向的初级岗位需求下降，竞争集中在头部。',
        share: 16,
        sources: [
          { id: 's4', author: '数据观察者', votes: 4310, excerpt: '不是说不能学，而是别把它当成稳赚不赔的选择。', url: zhihuSearch('计算机 就业 报告') },
        ],
      },
    ],
  },
  {
    id: 't-first-job',
    title: '应届生第一份工作，选大厂还是创业公司？',
    category: '职场成长',
    heat: '842 万热度',
    hook: '高赞回答几乎分成了两派，还有一派说“都不重要”。',
    intro:
      '每年秋招都会重新热一次。大厂代表体系化训练和简历背书，创业公司代表更大的责任和成长速度。今年不少回答开始强调第三个变量：直属领导和团队。',
    answerCount: 1532,
    suggestions: ['大厂螺丝钉会影响成长吗？', '怎么判断创业公司靠不靠谱？', '面试时怎么了解团队？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '先去大厂',
        claim: '第一份工作建立职业习惯，大厂的规范和背书性价比最高。',
        evidence: '回答者多提到代码规范、流程意识、导师机制，以及之后跳槽时简历筛选的优势。',
        share: 41,
        sources: [
          { id: 's5', author: '十年产品人', votes: 12011, excerpt: '大厂教会你的不是技能，而是“事情应该怎么被做好”的标准。', url: zhihuSearch('应届生 大厂 创业公司') },
        ],
      },
      {
        id: 'b',
        axis: 'for',
        label: '去创业公司',
        claim: '责任更大、离业务更近，早期成长速度更快。',
        evidence: '有创业公司经历的回答者强调一个人负责完整模块的经历，在后续求职中非常有说服力。',
        share: 27,
        sources: [
          { id: 's6', author: '连续创业者', votes: 6420, excerpt: '在小团队，你一年能经历大厂三年才轮得到的问题。', url: zhihuSearch('创业公司 第一份工作 成长') },
        ],
      },
      {
        id: 'c',
        axis: 'mixed',
        label: '看团队',
        claim: '公司大小是次要的，直属领导和团队氛围决定你的第一年。',
        evidence: '多个高赞回答用亲身经历说明：同一家公司不同团队的体验差异，比大厂和创业公司之间更大。',
        share: 32,
        sources: [
          { id: 's7', author: '职场观察员', votes: 8902, excerpt: '选工作就是选老板。面试时多问问团队的人，比看公司名字有用。', url: zhihuSearch('第一份工作 看团队 领导') },
        ],
      },
    ],
  },
  {
    id: 't-hk-master',
    title: '花几十万读香港一年制硕士，到底值不值？',
    category: '求学深造',
    heat: '615 万热度',
    hook: '读过的人和没读过的人，答案差别很大。',
    intro:
      '港硕申请人数连年上涨，一年制、离家近、可留港工作是主要吸引力。争议点集中在学习深度、学历认可度和投入产出比。',
    answerCount: 986,
    suggestions: ['港硕回内地求职认可度如何？', '留港工作现实吗？', '一年制能学到东西吗？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '值得',
        claim: '时间成本低、国际化环境和留港机会是实打实的收益。',
        evidence: '多位毕业生提到通过 IANG 签证留港工作，薪资回报覆盖了学费。',
        share: 35,
        sources: [
          { id: 's8', author: '港漂第三年', votes: 5530, excerpt: '对我来说最值的是那张签证和一年的视野，不是那几门课。', url: zhihuSearch('香港 一年制硕士 值不值') },
        ],
      },
      {
        id: 'b',
        axis: 'mixed',
        label: '看目标',
        claim: '想留港或进外企值得，只想镀金回老家则要算清账。',
        evidence: '回答者普遍认为认可度与行业、城市高度相关，需要先明确职业目标。',
        share: 45,
        sources: [
          { id: 's9', author: '留学规划师 Amy', votes: 4877, excerpt: '先想清楚读完去哪，再决定读不读，顺序别反了。', url: zhihuSearch('港硕 认可度 求职') },
        ],
      },
      {
        id: 'c',
        axis: 'against',
        label: '不太值',
        claim: '一年太短、同质化严重，部分专业变成了“学历快消品”。',
        evidence: '部分在读学生反映课程密度大但深度有限，同专业内地学生占比极高。',
        share: 20,
        sources: [
          { id: 's10', author: '刚毕业的 K', votes: 3390, excerpt: '一年过得太快，刚适应就毕业了，找工作季和上课完全重叠。', url: zhihuSearch('港硕 一年 体验') },
        ],
      },
    ],
  },
  {
    id: 't-short-video',
    title: '刷短视频真的会让人注意力变差吗？',
    category: '心理健康',
    heat: '503 万热度',
    hook: '研究与个人体验，为什么会带来不同的判断？',
    intro:
      '很多人觉得自己越来越难读完一本书。但“注意力变差”到底是被证实的结论，还是一种普遍焦虑？回答里有研究解读，也有大量亲身实验。',
    answerCount: 1204,
    suggestions: ['有研究证据吗？', '怎么恢复专注力？', '是短视频的问题还是使用方式的问题？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '会变差',
        claim: '高频即时反馈会改变对刺激的期待，长时间专注变得更难。',
        evidence: '多个回答引用了关于多任务切换与持续注意力的研究，并配合个人戒断前后的对比。',
        share: 52,
        sources: [
          { id: 's11', author: '认知科学在读', votes: 6800, excerpt: '不是脑子坏了，是你训练了它期待每 15 秒一次的奖励。', url: zhihuSearch('短视频 注意力 研究') },
        ],
      },
      {
        id: 'b',
        axis: 'against',
        label: '证据不足',
        claim: '现有研究多为相关性，“变差”可能被夸大，因果尚未确立。',
        evidence: '心理学背景的回答者指出相关研究样本和方法的局限，提醒避免以偏概全。',
        share: 30,
        sources: [
          { id: 's12', author: '心理学研究员', votes: 5120, excerpt: '相关不等于因果。也可能是本来就难以专注的人，更爱刷短视频。', url: zhihuSearch('短视频 注意力 因果') },
        ],
      },
      {
        id: 'c',
        axis: 'mixed',
        label: '看用法',
        claim: '问题在于无意识地刷，有边界地使用影响有限。',
        evidence: '大量经验分享提到设置时间限制、关闭推荐后，主观专注感明显恢复。',
        share: 18,
        sources: [
          { id: 's13', author: '时间管理实践者', votes: 2980, excerpt: '我没卸载，只是把它挪到第三屏，效果出乎意料。', url: zhihuSearch('短视频 自控 方法') },
        ],
      },
    ],
  },
  {
    id: 't-sz-hk',
    title: '住深圳、在香港上班，跨境通勤是种什么体验？',
    category: '湾区生活',
    heat: '388 万热度',
    hook: '有人说是最优解，有人坚持了半年就放弃了。',
    intro:
      '深港两地的房租和薪资差异，让越来越多人选择“深圳住、香港工作”。回答里有详细的通勤路线、时间成本、税务和社保问题。',
    answerCount: 612,
    suggestions: ['每天通勤要多久？', '税务和社保怎么处理？', '适合什么样的人？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '很划算',
        claim: '香港薪资加深圳生活成本，可支配收入明显提升。',
        evidence: '多位回答者给出了详细账单，房租差价在每月数千元以上。',
        share: 44,
        sources: [
          { id: 's14', author: '福田-中环通勤族', votes: 3302, excerpt: '高铁 14 分钟到西九龙，算下来比在港岛租房还省时间。', url: zhihuSearch('深港 跨境通勤 体验') },
        ],
      },
      {
        id: 'b',
        axis: 'mixed',
        label: '看位置',
        claim: '住在口岸附近、公司在地铁沿线才可持续，否则很累。',
        evidence: '回答者普遍强调门到门时间，过关排队是最大的不确定性。',
        share: 39,
        sources: [
          { id: 's15', author: '湾区打工人', votes: 2740, excerpt: '选房只看一个指标：走路到口岸几分钟。', url: zhihuSearch('跨境通勤 口岸 住哪') },
        ],
      },
      {
        id: 'c',
        axis: 'against',
        label: '不推荐',
        claim: '长期通勤消耗精力，两地都难真正融入。',
        evidence: '坚持一段时间后放弃的回答者提到疲惫感与社交圈断裂。',
        share: 17,
        sources: [
          { id: 's16', author: '已回深圳', votes: 1980, excerpt: '钱是多了，但我已经半年没在工作日见过朋友了。', url: zhihuSearch('跨境通勤 放弃') },
        ],
      },
    ],
  },
  {
    id: 't-grad-ai',
    title: '研究生要不要转 AI 方向？',
    category: '求学深造',
    heat: '457 万热度',
    hook: '导师、在读生和已经转行的人，给出的答案几乎相反。',
    intro:
      '大模型热潮下，很多非 AI 方向的研究生动了转方向的心思。但“转”意味着重学数学、补工程能力，还要面对 2026 年扎堆的求职者。讨论里既有成功上岸的，也有劝退的。',
    answerCount: 893,
    suggestions: ['转 AI 需要补哪些基础？', '现在入场会不会太晚？', '不转的话怎么用好本专业？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '值得转',
        claim: 'AI 正在渗透所有行业，早转比晚转主动得多。',
        evidence: '多位转方向成功的答主强调，企业招 AI 岗更看重动手项目和论文复现能力，而非出身方向。',
        share: 33,
        sources: [
          { id: 's17', author: '转行成功的 Ge', votes: 4210, excerpt: '我用半年复现了五篇论文，秋招拿到了三个 offer。方向从来不是问题，作品才是。', url: zhihuSearch('研究生 转 AI 方向') },
        ],
      },
      {
        id: 'b',
        axis: 'mixed',
        label: '看兴趣',
        claim: '没有兴趣支撑的转方向，大概率坚持不到上岸那天。',
        evidence: '劝退回答普遍提到数学和代码的爬坡期枯燥漫长，跟风者多数在中途放弃。',
        share: 44,
        sources: [
          { id: 's18', author: '算法工程师老白', votes: 5560, excerpt: '我见过太多人卡在线性代数就放弃了。先学一个月再决定，别先决定再学。', url: zhihuSearch('转 AI 看兴趣') },
        ],
      },
      {
        id: 'c',
        axis: 'against',
        label: '不必转',
        claim: '「本专业 + AI」的复合路线，比纯 AI 赛道竞争小、壁垒高。',
        evidence: '有答主用生物、材料等案例说明，懂领域知识的 AI 使用者反而更稀缺。',
        share: 23,
        sources: [
          { id: 's19', author: '交叉学科青椒', votes: 3102, excerpt: '纯 AI 岗几千人抢一个，而懂材料的 AI 工程师我们招了半年。', url: zhihuSearch('AI 复合背景 就业') },
        ],
      },
    ],
  },
  {
    id: 't-rent-commute',
    title: '毕业第一年，该不该为通勤多花钱租房？',
    category: '财经理财',
    heat: '376 万热度',
    hook: '省钱派和时间派吵了一千多楼，账其实很好算。',
    intro:
      '刚毕业工资不高，离公司近的房子贵得离谱。是忍受一小时通勤攒下房租差价，还是花钱买时间？高赞回答把账算到了小时工资上。',
    answerCount: 1176,
    suggestions: ['房租占工资多少合适？', '通勤时间能用来学习吗？', '怎么找到性价比高的房子？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '值得',
        claim: '每天省下的两小时，用来休息和成长，长期回报远超差价。',
        evidence: '多位过来人给出对比：住得近的一年读完的书、考的证、精神状态都明显更好。',
        share: 48,
        sources: [
          { id: 's20', author: '沪漂第五年', votes: 7230, excerpt: '我把房租差价换算成时薪，发现通勤是在给自己打五折的工。', url: zhihuSearch('通勤 租房 值得') },
        ],
      },
      {
        id: 'b',
        axis: 'against',
        label: '先省着',
        claim: '第一年现金流最紧张，攒下的钱是试错和跳槽的底气。',
        evidence: '省钱派强调押金、空窗期、突发开销都需要储蓄，通勤路上听播客也能利用时间。',
        share: 34,
        sources: [
          { id: 's21', author: '存钱特种兵', votes: 4980, excerpt: '第一年攒下的三万块，是我敢裸辞考研的全部底气。', url: zhihuSearch('毕业 存钱 房租') },
        ],
      },
      {
        id: 'c',
        axis: 'mixed',
        label: '折中',
        claim: '不必住公司楼下，选地铁直达 30 分钟内的性价比最高。',
        evidence: '多个回答给出「通勤 30 分钟 + 房租降一档」的具体找房策略。',
        share: 18,
        sources: [
          { id: 's22', author: '租房研究员', votes: 2870, excerpt: '沿地铁线往外数三站，房租通常降 20%，时间只多十分钟。', url: zhihuSearch('租房 性价比 通勤') },
        ],
      },
    ],
  },
  {
    id: 't-sleep',
    title: '年轻人为什么越来越难早睡？',
    category: '社会观察',
    heat: '692 万热度',
    hook: '聊聊那些不想入睡的时刻，和我们想留给自己的时间。',
    intro:
      '“再刷五分钟就睡”成了普遍状态。回答里有神经科学解释，有对白天被工作侵占的控诉，也有成功调整作息的实操经验。',
    answerCount: 1568,
    suggestions: ['报复性熬夜是真的吗？', '怎么才能戒掉熬夜？', '熬夜的伤害可逆吗？'],
    stances: [
      {
        id: 'a',
        axis: 'mixed',
        label: '手机太香',
        claim: '算法推荐和蓝光刺激让入睡门槛越来越高。',
        evidence: '有答主引用睡眠医学研究，指出睡前刷手机让入睡时间平均推迟四十分钟以上。',
        share: 29,
        sources: [
          { id: 's23', author: '睡眠医学在读', votes: 6120, excerpt: '不是你自制力差，是几千个工程师在研究怎么让你停不下来。', url: zhihuSearch('早睡难 手机 睡眠') },
        ],
      },
      {
        id: 'b',
        axis: 'for',
        label: '工作挤压',
        claim: '白天时间被工作填满，深夜成了唯一属于自己的时间。',
        evidence: '大量回答把熬夜描述为对生活失控感的补偿，而非单纯的自控问题。',
        share: 38,
        sources: [
          { id: 's24', author: '广告行业阿七', votes: 8540, excerpt: '白天我属于公司，只有凌晨那一小时属于我自己。', url: zhihuSearch('报复性熬夜 工作') },
        ],
      },
      {
        id: 'c',
        axis: 'for',
        label: '报复性熬夜',
        claim: '本质是用牺牲明天的方式，夺回对今天的控制感。',
        evidence: '心理学背景答主解释“睡前拖延症”概念，并给出把仪式感提前到白天的调整方法。',
        share: 33,
        sources: [
          { id: 's25', author: '临床心理师小满', votes: 5320, excerpt: '试着把“属于自己的时间”挪到晚上八点到十点，很多人自然就困了。', url: zhihuSearch('报复性熬夜 心理学') },
        ],
      },
    ],
  },
  {
    id: 't-hk-life',
    title: '在香港生活三年后，我劝你不要盲目来',
    category: '湾区生活',
    heat: '298 万热度',
    hook: '高赞前十里，劝来和劝退的各占一半。',
    intro:
      '香港工作机会和薪资吸引力仍在，但房租、空间、节奏也让不少人重新评估。讨论集中在「什么人来香港会后悔，什么人会如鱼得水」。',
    answerCount: 743,
    suggestions: ['香港房租到底多贵？', '内地人在香港会被歧视吗？', '什么行业适合去香港？'],
    stances: [
      {
        id: 'a',
        axis: 'against',
        label: '劝退',
        claim: '居住成本和生活空间的落差，足以抵消薪资优势。',
        evidence: '答主晒出劏房、纳米楼的实际租金，同预算在内地能住三倍以上面积。',
        share: 31,
        sources: [
          { id: 's26', author: '港漂已回流', votes: 4560, excerpt: '月薪三万，住着转身都难的八平米，这账怎么算都不值。', url: zhihuSearch('香港生活 劝退 房租') },
        ],
      },
      {
        id: 'b',
        axis: 'for',
        label: '值得体验',
        claim: '金融、法律等行业的职业跳板价值，短期看依然无可替代。',
        evidence: '从业回答者强调香港的国际项目经验和执照含金量，两三年后回内地议价能力明显更强。',
        share: 42,
        sources: [
          { id: 's27', author: '中环搬砖人', votes: 5230, excerpt: '把香港当跳板而不是终点，这两三年绝对值得。', url: zhihuSearch('香港工作 跳板 金融') },
        ],
      },
      {
        id: 'c',
        axis: 'mixed',
        label: '看性格',
        claim: '能适应高压快节奏的人如鱼得水，追求生活感的人会很难受。',
        evidence: '多个回答用自身经历对比，指出问题不在香港本身，而在于生活方式的匹配度。',
        share: 27,
        sources: [
          { id: 's28', author: '深港两边跑', votes: 2890, excerpt: '我同事觉得这里效率极高，我觉得这里让人窒息，我们都没错。', url: zhihuSearch('香港生活 适合什么人') },
        ],
      },
    ],
  },
  {
    id: 't-bay-area',
    title: '在大湾区哪个城市定居性价比最高？',
    category: '湾区生活',
    heat: '341 万热度',
    hook: '深圳赚钱、广州生活、珠海养老，真的是这样吗？',
    intro:
      '大湾区九城各有拥趸。讨论从房价、薪资、教育、医疗一路吵到气候和早茶，每个城市都有忠实的“自来水”。',
    answerCount: 927,
    suggestions: ['深圳和广州怎么选？', '珠海真的适合养老吗？', '佛山东莞值得考虑吗？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '深圳',
        claim: '机会密度最高，年轻就要去钱和人都多的地方。',
        evidence: '互联网、硬件行业答主用薪资涨幅证明深圳的职业天花板更高。',
        share: 36,
        sources: [
          { id: 's29', author: '深漂八年', votes: 5120, excerpt: '同样的岗位，深圳给的 package 比广州高 40%，这就是答案。', url: zhihuSearch('大湾区 定居 深圳') },
        ],
      },
      {
        id: 'b',
        axis: 'for',
        label: '广州',
        claim: '教育医疗资源和烟火气最均衡，适合成家。',
        evidence: '已婚有娃的答主普遍推崇广州的学校、医院和生活成本综合优势。',
        share: 40,
        sources: [
          { id: 's30', author: '老广新广州人', votes: 4760, excerpt: '孩子上学、老人看病、楼下肠粉，广州没有一个短板。', url: zhihuSearch('大湾区 定居 广州') },
        ],
      },
      {
        id: 'c',
        axis: 'mixed',
        label: '珠佛莞',
        claim: '房价只有深广一半，配套正在快速补齐，宜居度被低估。',
        evidence: '珠海、佛山的居住者晒出低房价高绿化的日常，强调城际通勤的改善。',
        share: 24,
        sources: [
          { id: 's31', author: '珠海慢生活', votes: 2680, excerpt: '同样的预算，在深圳买老破小，在珠海住海景房。', url: zhihuSearch('大湾区 珠海 定居') },
        ],
      },
    ],
  },
  {
    id: 't-tang-song',
    title: '唐朝和宋朝，哪个更适合普通人生活？',
    category: '文化历史',
    heat: '276 万热度',
    hook: '换一个时代生活，你更在意自由、便利，还是生活的趣味？',
    intro:
      '关于穿越的讨论里，唐与宋经常被放在一起比较。从宵禁、坊市、科举到饮食和娱乐，人们对生活的向往各不相同。',
    answerCount: 1089,
    suggestions: ['唐朝宵禁有多严？', '宋朝普通人的一天怎么过？', '哪个朝代吃得更好？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '选唐朝',
        claim: '开放包容、上升通道更宽，盛世气象属于每个人。',
        evidence: '答主引用史料说明唐代的外来文化交融与科举机会，普通人的可能性更多。',
        share: 34,
        sources: [
          { id: 's32', author: '唐史爱好者', votes: 3980, excerpt: '在长安街头能听到十种语言，这种气度后无来者。', url: zhihuSearch('唐朝 普通人 生活') },
        ],
      },
      {
        id: 'b',
        axis: 'for',
        label: '选宋朝',
        claim: '取消宵禁、商业繁荣，宋朝的市井生活最像现代。',
        evidence: '《东京梦华录》被反复引用：夜市、外卖、瓦舍勾栏，普通人的日常丰富度碾压前朝。',
        share: 52,
        sources: [
          { id: 's33', author: '宋史研究生', votes: 6240, excerpt: '宋朝就有外卖和夜市了，凌晨的州桥夜市比现在的步行街还热闹。', url: zhihuSearch('宋朝 市井 生活') },
        ],
      },
      {
        id: 'c',
        axis: 'against',
        label: '都不选',
        claim: '没有现代医学和卫生条件，任何朝代对普通人都是hard模式。',
        evidence: '医学背景答主列出一组古代人均寿命和婴幼儿夭折率数据，劝大家珍惜当下。',
        share: 14,
        sources: [
          { id: 's34', author: '临床小医生', votes: 2340, excerpt: '宋朝一场阑尾炎就能要命。能选的话，我还是选现在。', url: zhihuSearch('古代 人均寿命 医疗') },
        ],
      },
    ],
  },
  {
    id: 't-side-money',
    title: '年轻人该不该搞副业？',
    category: '财经理财',
    heat: '518 万热度',
    hook: '有人靠副业月入过万，也有人赔了本金又耽误主业。',
    intro:
      '“搞钱”成了这代年轻人的集体焦虑。副业帖铺天盖地，但高赞回答里更多的是冷静的成本核算和风险提示。',
    answerCount: 1345,
    suggestions: ['副业真的赚钱吗？', '什么副业适合上班族？', '怎么平衡主业和副业？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '应该搞',
        claim: '单一工资收入抗风险能力太差，副业是第二曲线。',
        evidence: '多位答主分享从自媒体、技能接单起步，两三年后副业超过主业的经历。',
        share: 41,
        sources: [
          { id: 's35', author: '自由职业第三年', votes: 5890, excerpt: '被裁员那天我很平静，因为副业收入已经是工资的1.5倍。', url: zhihuSearch('副业 年轻人 搞钱') },
        ],
      },
      {
        id: 'b',
        axis: 'against',
        label: '先搞好主业',
        claim: '主业的复利远高于副业，分散精力可能两头落空。',
        evidence: '管理岗答主指出，同一时期深耕主业的人晋升后涨幅，通常超过副业收入。',
        share: 37,
        sources: [
          { id: 's36', author: '十年升总监', votes: 4320, excerpt: '把下班后的三小时投给主业精进，五年后的回报吊打任何副业。', url: zhihuSearch('主业 副业 取舍') },
        ],
      },
      {
        id: 'c',
        axis: 'mixed',
        label: '分情况',
        claim: '技能型副业值得做，纯体力和囤户型副业是消耗。',
        evidence: '多个回答用“能否积累可迁移能力”作为筛选副业的标准。',
        share: 22,
        sources: [
          { id: 's37', author: '斜杠青年观察', votes: 2980, excerpt: '写稿、做课能沉淀，跑滴滴、摆地摊只是卖时间，要想清楚。', url: zhihuSearch('副业 怎么选') },
        ],
      },
    ],
  },
  {
    id: 't-ai-replace',
    title: 'AI 时代，普通人最该培养什么能力？',
    category: '科技 AI',
    heat: '834 万热度',
    hook: '当 AI 能回答更多问题，人又该怎样学习和判断？',
    intro:
      '当 AI 能写文案、做设计、写代码，人还剩下什么优势？讨论逐渐从焦虑转向务实：哪些能力是 AI 短期内替代不了的。',
    answerCount: 1876,
    suggestions: ['AI 替代不了的能力有哪些？', '文科生会被淘汰吗？', '怎么培养批判性思维？'],
    stances: [
      {
        id: 'a',
        axis: 'for',
        label: '提问与判断',
        claim: 'AI 擅长回答，但“问对问题”和“判断答案好坏”仍是人的主场。',
        evidence: '多位技术负责人提到，用好 AI 的前提是知道要什么、能验收结果。',
        share: 39,
        sources: [
          { id: 's38', author: 'AI 创业者', votes: 7120, excerpt: '我们裁掉的不是会用 AI 的人，是不会验收 AI 产出的人。', url: zhihuSearch('AI 时代 提问能力') },
        ],
      },
      {
        id: 'b',
        axis: 'for',
        label: '人际协作',
        claim: '沟通、共情、组织协作是 AI 最难替代的部分。',
        evidence: '人力资源和服务业答主强调，涉及信任建立和复杂协调的工作，AI 只能辅助。',
        share: 33,
        sources: [
          { id: 's39', author: '大厂 HRD', votes: 5430, excerpt: '越是 AI 普及，能带团队、搞定客户的人越贵。', url: zhihuSearch('AI 人际协作 能力') },
        ],
      },
      {
        id: 'c',
        axis: 'mixed',
        label: '快速学习',
        claim: '与其押注某项具体能力，不如培养快速上手新事物的元能力。',
        evidence: '答主们指出，具体技能清单每年都在变，持续学习的能力才是底层资产。',
        share: 28,
        sources: [
          { id: 's40', author: '终身学习者', votes: 3870, excerpt: '我三年换了三个方向，唯一不变的是两周入门一个领域的方法。', url: zhihuSearch('快速学习 元能力') },
        ],
      },
    ],
  },
]
