const originalEffects = [
  { id: 'numtitle', category: 'title', name: '序号标题', description: '带圆角序号徽章与底线的章节大标题。', example: ':::numtitle\n01｜章节主标题｜一句话副标题说明\n:::' },
  { id: 'pilltitle', category: 'title', name: '胶囊标题', description: '居中主题色圆角胶囊配左右装饰细线。', example: ':::pilltitle\nPART 01 · 章节标题\n:::' },
  { id: 'linetitle', category: 'title', name: '双线杂志标题', description: '上下双细线与居中大标题，适合杂志特稿。', example: ':::linetitle\n章节主标题｜FEATURE STORY\n:::' },
  { id: 'tagtitle', category: 'title', name: '左色块标题', description: '左侧主题色竖条配浅底色横幅标题。', example: ':::tagtitle\n章节主标题｜一句话导语说明\n:::' },
  { id: 'card', category: 'card', name: '顶栏边框卡', description: '带主题色标题栏的圆角信息卡片，适合要点总结。', example: ':::card\n核心要点\n---\n在这里填写卡片正文内容，适合案例、总结或参数说明。\n:::' },
  { id: 'shadowcard', category: 'card', name: '阴影双层卡', description: '轻阴影浮雕白卡配虚线内框，适合精选摘录。', example: ':::shadowcard\n精选摘录\n---\n在这里写下值得读者反复回味的核心段落或方法论。\n:::' },
  { id: 'qa', category: 'card', name: '对话问答卡', description: 'Q/A 双色徽章对话卡片，适合访谈与答疑。', example: ':::qa\n读者最常问的一个问题是什么？\n---\n在这里写出清晰直接、可落地的回答要点。\n:::' },
  { id: 'notice', category: 'card', name: '重点提示框', description: '左侧粗竖线高亮提示框，适合结论或避坑提醒。', example: ':::notice\n特别提醒\n---\n在这里写下需要读者特别留意的一句话结论。\n:::' },
  { id: 'compare', category: 'layout', name: '双栏对照', description: '并列展示两种写法或观点。', example: ':::compare\n第一种写法\n---\n第二种写法\n:::' },
  { id: 'metrics', category: 'layout', name: '三列数据卡', description: '横向三栏核心数据与指标亮点卡片。', example: ':::metrics\n98%｜读者完读率\n3 分钟｜平均阅读时长\n20+｜高频排版组件\n:::' },
  { id: 'percentbars', category: 'layout', form: 'metrics', name: '百分比条形图', description: '逐行填写“百分比｜指标”。0% 至 100% 绘成横条，其他数值保留原文。', example: ':::percentbars\n75%｜首次完成率\n50%｜再次尝试完成率\n:::' },
  { id: 'timeline', category: 'layout', name: '时间线', description: '用竖向节点串起事件，全角竖线分隔时间与内容。', example: ':::timeline\n第一天｜确定目标\n第三天｜完成第一轮验证\n:::' },
  { id: 'gallery', category: 'image', name: '横滑图集', description: '左右滑动浏览图片，每张图可附图注。', example: ':::gallery\n![第一张](<图片一.jpg>)\n![第二张](<图片二.jpg>)\n:::' },
  { id: 'steps', category: 'interact', name: '动态步骤', description: '按顺序点亮每一步操作流程。', example: ':::steps\n准备材料\n尝试操作\n核对结果\n:::' },
  { id: 'reveal', category: 'interact', name: '点击揭晓', description: '点击展开答案，文末附上文字答案。', example: ':::reveal\n读者会遇到什么问题？\n---\n在这里写出答案。\n:::' },
  { id: 'fold', category: 'card', name: '详情卡', description: '在正文内展示完整的补充说明、资料与链接。', example: ':::fold\n补充说明\n---\n背景资料、数据来源与延伸解读会随正文一同显示。\n:::' },
  { id: 'quote', category: 'card', name: '引语金句卡', description: '突出一段引文，并在下方署名。', example: ':::quote\n在这里写下引述的原话。\n---\n说话人或出处\n:::' },
  { id: 'follow', category: 'guide', name: '关注引导卡', description: '开篇或文末关注公众号精致引导卡片。', example: ':::follow\n点击上方蓝字关注我们｜每天分享实用效率与创作干货\n:::' },
  { id: 'engage', category: 'guide', name: '在看转发引导', description: '文末点赞、在看、转发三连互动引导栏。', example: ':::engage\n如果这篇文章对你有启发，欢迎点个「赞」和「在看」\n:::' },
  { id: 'rec', category: 'guide', name: '往期推荐卡', description: '圆角往期精选文章列表卡片。', example: ':::rec\n往期精选推荐\n---\n01. 第一篇值得回看的文章标题\n02. 第二篇值得回看的文章标题\n:::' },
  { id: 'split', category: 'guide', name: '装饰分割线', description: '居中精致装饰符号或短文字分割线。', example: ':::split\n✦\n:::' }
];

// These templates share editable fields with existing components and keep their own Markdown IDs.
const titles = [
  ['quiettitle', '极简眉题', '极简标题，小号栏目名与留白。', '沿河散步｜城市观察'],
  ['frametitle', '框线题签', '框线标题，一枚双层细框题签。', '沿河散步｜城市观察'],
  ['bandtitle', '满版底色标题', '底色标题，深色通栏与浅色副标。', '街区来信｜本期手记'],
  ['symboltitle', '菱形题花', '符号标题，两枚题花围合章节名。', '风从桥上来｜观察笔记'],
  ['verticaltitle', '竖排书签', '竖排标题，主副标题纵向并排。', '桥边慢读｜河岸手记'],
  ['gradienttitle', '渐变横幅', '渐变标题，从纸色渐变至白色。', '一座桥的清晨｜周末特写'],
  ['shadowtitle', '叠影标题', '文字阴影，标题下方保留轻微套印痕迹。', '旧街新声｜城市侧写'],
  ['stripetitle', '纹理题头', '斜纹底色配主题色下划线。', '街区档案｜田野记录'],
  ['motiontitle', '流动下划线', '动态标题，色点沿标题下方移动。', '散步路线｜周末向导']
];
const cards = [
  ['plaincard', '留白文字卡', '极简纯文字卡，用字重和留白区分层次。', '河岸观察', '清晨六点，第一艘渡船离开码头。'],
  ['framecard', '双框档案卡', '框线卡片，双线边框与档案式题签。', '街区档案', '桥北的旧粮仓，现在是街坊的公共书房。'],
  ['tintcard', '圆角底色卡', '底色卡片，适合摘要和导语。', '本期摘要', '从码头走到集市，一路记录沿岸的变化。'],
  ['rulecard', '横纹手记卡', '底纹卡片，细横线模拟笔记纸。', '现场手记', '渔具铺的门开着，柜台上摊着一本旧地图。'],
  ['ticketcard', '虚线票根卡', '票券造型，虚线分开活动标题和说明。', '周末步行票', '集合地点在老桥南侧，沿步道向东出发。'],
  ['lettercard', '信笺卡片', '信纸色边与正文缩进，适合读者来信。', '来自桥边的一封信', '有空来走走吧。现在的河边，已经能看见白鹭了。'],
  ['bubblecard', '双向对话气泡', '左右交错的对话卡片，适合采访和问答。', '你最喜欢一天里的什么时候？', '太阳刚照到桥面的时候。'],
  ['axiscard', '轴线节点卡', '轴线连接两个节点，用于事件和进展。', '上午 · 走访码头', '下午 · 回到街区整理记录'],
  ['scrollcard', '纵向滑动卡', '上下滑动布局，长段资料可在固定高度内滚动。', '沿岸访问记录', '第一站是桥头的书报亭。\n第二站沿着石阶往下，走到旧码头。\n第三站折回集市，跟着人群走进小巷。\n最后回到河堤，整理今天的访问笔记。']
];
const photos = [
  ['photoplay', '自动图片轮播', 'SVG 轮播，每三秒切换一张图片，下方附全部原图与图注。', 3],
  ['phototap', '点击换图对照', '点按前图查看后图，三秒后还原，下方附全部原图与图注。', 2],
  ['phototitle', '封面图标题', '图片标题，通栏照片下方衔接主标题色块。', 1],
  ['photocard', '图文明信片', '图文卡片，用照片与手记拼成一张明信片。', 1],
  ['photoframe', '白边相纸', '单图与上下图文，相纸边框配底部图注。', 1],
  ['roundphoto', '圆形图像', '圆形裁切，图注居中，适合人物和头像。', 1],
  ['photopair', '双列拼图', '双图或四图，两列等宽排列。', 2],
  ['photogrid', '三列相册', '三图和多图宫格，自动换行。', 3],
  ['photostory', '左图右文', '左右图文布局，小图与长图注并排。', 1],
  ['photolead', '头图与组照', '第一张通栏，下方图片两列排布。', 3],
  ['qrnote', '二维码说明卡', '选用自己的二维码图片，搭配关注说明。', 1]
];
const photoCaptions = ['桥边的早晨', '沿岸街景', '傍晚的码头'];
export const effects = [
  ...originalEffects,
  ...titles.map(([id, name, description, body]) => ({
    id, name, description, category: 'title', form: 'linetitle', example: `:::${id}\n${body}\n:::`
  })),
  ...cards.map(([id, name, description, title, body]) => ({
    id, name, description, category: id === 'scrollcard' ? 'layout' : 'card', form: 'card',
    example: `:::${id}\n${title}\n---\n${body}\n:::`
  })),
  ...photos.map(([id, name, description, imageCount]) => ({
    id, name, description, imageCount, category: ({photoplay:'interact', phototap:'interact', qrnote:'guide', photostory:'layout', phototitle:'title', photocard:'card'})[id] || 'image', form: 'gallery',
    example: `:::${id}\n${photoCaptions.slice(0, imageCount).map((caption, i) => `![${id === 'qrnote' ? '长按识别二维码' : caption}](<配图${i + 1}.jpg>)`).join('\n')}\n:::`
  })),
  {id: 'pathline', name: '路径动画分割线', category: 'interact', form: 'split', description: 'SVG 色点沿起伏的线条移动，分隔上下文。', example: ':::pathline\n下一站\n:::'},
  {id: 'ticker', name: '流动文字条', category: 'interact', form: 'split', description: 'SVG 文字弹幕，横向滚动播报短句。', example: ':::ticker\n周末河岸散步计划\n:::'},
  {id: 'terminal', name: '暗黑终端打字机', category: 'interact', form: 'card', description: 'macOS 曜石黑终端窗口，命令行逐行浮现配闪烁光标，适合 AI 与 CLI 攻略。', example: ':::terminal\ndouyin-cli · zsh\n---\n$ douyin login --qr\n✔ 登录成功，AI 已接管创作流\n$ douyin draft push --auto\n:::'},
  {id: 'benchmark', name: '动态评测跑分', category: 'interact', form: 'metrics', description: 'SVG 生长动画对比柱状图，自动点亮第一名领先徽章，适合模型与产品横评。', example: ':::benchmark\n94｜Qwen4-35B（本轮冠军）\n86｜176B 上代旗舰\n78｜轻量基线模型\n:::'},
  {id: 'curtain', name: '剧场幕布揭晓', category: 'interact', form: 'reveal', description: '点击后双开门幕布向两侧拉开，露出隐藏提示词、结论或彩蛋。', example: ':::curtain\n点击拉开幕布，查看完整爆款提示词\n---\n你是一位资深科技主笔，请用通俗直爽的口吻拆解这个开源项目的三大杀手锏。\n:::'},
  {id: 'beforeafter', name: '点击切换对照', category: 'interact', form: 'compare', description: '点击卡片在方案 A 与优化后方案 B 之间丝滑切换，零 JS 微信原生交互。', example: ':::beforeafter\n改造前：直接堆砌参数与术语，读者滑两屏就划走\n---\n改造后：首屏抛出反差实测结果，用可视化卡片讲清核心价值\n:::'}
];
export const effectById = new Map(effects.map(effect => [effect.id, effect]));
export const effectPattern = new RegExp('^:::(' + effects.map(effect => effect.id).join('|') + ')$');
export const formFor = id => effectById.get(id)?.form || id;
const imageWidthSource = String.raw`(?:[1-9]\d?(?:\.\d{1,2})?|100(?:\.0{1,2})?)`;
const imageWidthPattern = new RegExp(`^${imageWidthSource}$`);
export const imageLine = new RegExp(String.raw`^!\[([^\]]*)\]\((.+)\)(?:\s+<!-- width:(${imageWidthSource})% -->)?(?:\s+<!-- align:(left|center|right|justify) -->)?(?:\s+<!-- image-align:(left|center|right) -->)?$`);
export const imageAlignments = ['left', 'center', 'right'];

export function imageWidth(value) {
  return imageWidthPattern.test(value ?? '') ? Number(value) : null;
}

export function formatImageLine({ src = '', caption = '', width, textAlign, imageAlign }) {
  const size = imageWidth(width);
  const alignment = ['left', 'center', 'right', 'justify'].includes(textAlign) ? ` <!-- align:${textAlign} -->` : '';
  const label = caption.replace(/[\]\r\n]/g, ' ');
  const placement = imageAlignments.includes(imageAlign) ? ` <!-- image-align:${imageAlign} -->` : '';
  return `![${label}](<${src}>)${size ? ` <!-- width:${size}% -->` : ''}${alignment}${placement}`;
}

// GitHub-style alerts are portable Markdown. Their published appearance uses only inline styles.
export const alerts = {
  NOTE: {label: '说明', ink: '#215b91', tint: '#edf4fa'},
  TIP: {label: '提示', ink: '#286246', tint: '#edf6ef'},
  IMPORTANT: {label: '重点', ink: '#654395', tint: '#f4eff9'},
  WARNING: {label: '注意', ink: '#805912', tint: '#faf4e6'},
  CAUTION: {label: '警示', ink: '#943d43', tint: '#fcf0ef'}
};

export function alertKind(firstLine) {
  const kind = /^\[!([A-Z]+)\]$/.exec(firstLine)?.[1];
  return kind && Object.hasOwn(alerts, kind) ? kind : null;
}

export function alertBoxStyle({ink, tint}) {
  return `border:0;border-left:3px solid ${ink};padding:12px 16px;background:${tint};border-radius:0 6px 6px 0`;
}
