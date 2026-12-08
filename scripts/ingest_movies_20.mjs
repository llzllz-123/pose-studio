#!/usr/bin/env node
/**
 * 进水管 A · FilmGrab 电影大片 20 套高清多帧剧照采集脚本
 * 直接通过五关处理流水线（去重 → 本地质检 → 打标 → 双档 WebP 压制 → 自动配对）进入快审台，
 * 完整保留片名、角色名、导演/摄影指导、道具、场景元素、焦段机位与整套多图轮播。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.chdir(path.resolve(__dirname, '../server'));

const { runPipelineForBuffer } = await import('../server/src/services/pipelineService.js');

const MOVIES = [
  {
    work_title: '花样年华 (2000)',
    character_name: '苏丽珍 / 周慕云',
    author: '王家卫 · 摄影 杜可风 / 李屏宾',
    url: 'https://film-grab.com/2013/03/09/in-the-mood-for-love/',
    title: '《花样年华》旗袍长廊框式构图与暗调回眸',
    main_prop: '空手',
    posture_type: '回眸',
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '门框/走廊前景遮挡 1/3 画面，平视微侧机位拍出克制窥视感',
    fit_scenes: ['长廊', '巷子', '窗边', '街道'],
    fit_styles: ['电影感', '港风'],
    fit_outfits: ['旗袍', '港风'],
    model_directive: '侧身缓步穿过窄廊或门框，停步半秒轻转肩颈回眸，下巴微收眼神克制沉静。',
    adaptation_note: '港风电影布光要点：用暖黄钨丝灯打亮半张脸，另一侧留足暗部层次，利用墙面与门框做纵深画框。'
  },
  {
    work_title: '重庆森林 (1994)',
    character_name: '阿菲 / 编号663 / 223',
    author: '王家卫 · 摄影 杜可风 / 刘伟强',
    url: 'https://film-grab.com/2014/10/20/chungking-express/',
    title: '《重庆森林》霓虹街角与快餐吧台抽帧氛围',
    main_prop: '小道具',
    posture_type: '倚',
    shot_type: '半身',
    focal_length: '28mm / 35mm',
    camera_setup: '贴近玻璃橱窗或吧台用广角近拍，保留前景霓虹光斑与背景人流虚化',
    fit_scenes: ['街道', '窗边', '巷子'],
    fit_styles: ['港风', '电影感'],
    fit_outfits: ['港风', '日常'],
    model_directive: '手肘轻撑吧台或倚靠玻璃窗，手持墨镜/饮料自然低头浅笑或随性转头。',
    adaptation_note: '夜景霓虹人像要点：慢门 1/30s 配合主体静立，可拍出背景车流与路人虚影的经典王家卫抽帧感。'
  },
  {
    work_title: '堕落天使 (1995)',
    character_name: '杀手代理人 / 何志武',
    author: '王家卫 · 摄影 杜可风',
    url: 'https://film-grab.com/2014/09/25/fallen-angels/',
    title: '《堕落天使》超广角暗夜霓虹近景情绪张力',
    main_prop: '空手',
    posture_type: '倚',
    shot_type: '半身',
    focal_length: '24mm / 28mm',
    camera_setup: '超广角低机位近距离取景，故意倾斜 5°~8° 强化暗夜迷离张力',
    fit_scenes: ['街道', '巷子', '废墟'],
    fit_styles: ['港风', '电影感'],
    fit_outfits: ['港风', '西装'],
    model_directive: '背靠霓虹灯牌或地铁站柱，眼神微垂斜看镜头，手臂放松交叠或插兜。',
    adaptation_note: '冷绿与暗红撞色夜拍要点：善用便利店、地铁站冷白/青绿荧光灯，适当欠曝 0.7 档保暗部质感。'
  },
  {
    work_title: '春光乍泄 (1997)',
    character_name: '黎耀辉 / 何宝荣',
    author: '王家卫 · 摄影 杜可风',
    url: 'https://film-grab.com/2014/02/19/happy-together/',
    title: '《春光乍泄》蓝调夜色与暖窗情绪侧颜',
    main_prop: '空手',
    posture_type: '坐',
    shot_type: '半身',
    focal_length: '35mm / 50mm',
    camera_setup: '利用室内暖灯与窗外冷蓝夜色形成强烈冷暖光比，侧机位捕捉孤寂剪影',
    fit_scenes: ['窗边', '街道', '桥'],
    fit_styles: ['电影感', '港风'],
    fit_outfits: ['港风', '日常'],
    model_directive: '斜靠窗台或街边护栏静坐，单手托腮望向窗外灯光，情绪松弛带有故事感。',
    adaptation_note: '蓝调时刻或夜雨街头最佳，色温压低偏青蓝，人物面部借一盏暖色台灯/街灯勾勒轮廓。'
  },
  {
    work_title: '阿飞正传 (1990)',
    character_name: '旭仔 / 苏丽珍',
    author: '王家卫 · 摄影 杜可风',
    url: 'https://film-grab.com/2014/02/17/days-of-being-wild/',
    title: '《阿飞正传》复古胶片窗光与镜前慵懒站姿',
    main_prop: '空手',
    posture_type: '倚',
    shot_type: '半身',
    focal_length: '50mm',
    camera_setup: '利用室内镜子、门框与百叶窗影构图，保留青绿复古胶片基调',
    fit_scenes: ['窗边', '门洞', '街道'],
    fit_styles: ['港风', '电影感'],
    fit_outfits: ['港风', '长裙'],
    model_directive: '身体微微后仰倚靠门框或墙角，一手轻扶门沿，眼神漫不经心斜向侧方。',
    adaptation_note: '室内自然窗光拍摄时关掉顶灯，用绿植或老式门框做前景虚化，极具 60 年代胶片质感。'
  },
  {
    work_title: '2046 (2004)',
    character_name: '白玲 / 王靖雯 / 周慕云',
    author: '王家卫 · 摄影 杜可风 / 黎耀辉 / 关本良',
    url: 'https://film-grab.com/2014/02/20/2046/',
    title: '《2046》镜面反射与华丽复古旗袍侧光',
    main_prop: '空手',
    posture_type: '坐',
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '善用桌面、化妆镜与玻璃隔断制造双重倒影，长焦大光圈营造华丽纵深',
    fit_scenes: ['窗边', '长廊', '楼梯'],
    fit_styles: ['港风', '电影感'],
    fit_outfits: ['旗袍', '港风'],
    model_directive: '优雅斜坐于复古椅或窗边，肩线舒展微偏 30°，借镜面回望形成双重视线。',
    adaptation_note: '高饱和暖红/琥珀灯光与冷青阴影对比是灵魂，拍摄旗袍或晚礼服人像必学构图。'
  },
  {
    work_title: '卧虎藏龙 (2000)',
    character_name: '玉娇龙 / 李慕白 / 俞秀莲',
    author: '李安 · 摄影 鲍德熹',
    url: 'https://film-grab.com/2016/09/12/crouching-tiger-hidden-dragon/',
    title: '《卧虎藏龙》青竹林执剑凌厉站姿与古建留白',
    main_prop: '剑',
    posture_type: '站',
    shot_type: '全身',
    focal_length: '35mm / 85mm',
    camera_setup: '竹林夹道用长焦压缩翠竹层次，低机位仰拍留出顶部竹叶天空呼吸感',
    fit_scenes: ['竹林', '古墙', '屋檐', '长廊'],
    fit_styles: ['古风', '电影感'],
    fit_outfits: ['汉服'],
    model_directive: '双脚前后微错站稳，单手持剑斜垂身侧或剑指平举，目视前方保持清冷克制气场。',
    adaptation_note: '竹林武侠人像要点：优先阴天或林间斑驳光，避免头顶硬光斑；衣袂轻扬时高速连拍抓拍动静结合。'
  },
  {
    work_title: '十面埋伏 (2004)',
    character_name: '小妹 / 金捕头 / 刘捕头',
    author: '张艺谋 · 摄影 赵小丁',
    url: 'https://film-grab.com/2016/04/27/house-of-flying-daggers/',
    title: '《十面埋伏》花海竹海古风持剑与广袖动态',
    main_prop: '剑',
    posture_type: '动态抓拍',
    shot_type: '全身',
    focal_length: '70mm / 135mm',
    camera_setup: '长焦远距拉近花海/竹海背景色块，高速快门定格广袖与落叶飞舞瞬间',
    fit_scenes: ['竹林', '花海', '林间小路', '古墙'],
    fit_styles: ['古风', '电影感'],
    fit_outfits: ['汉服'],
    model_directive: '转身甩开宽袖或顺势举剑横扫，眼神定格在发力方向，腰背挺拔舒展。',
    adaptation_note: '高饱和色彩美学代表：服色与环境色做互补搭配（红/蓝/青配花海竹林），画面张力极强。'
  },
  {
    work_title: '大红灯笼高高挂 (1991)',
    character_name: '颂莲',
    author: '张艺谋 · 摄影 赵非',
    url: 'https://film-grab.com/2013/08/05/raise-the-red-lantern/',
    title: '《大红灯笼高高挂》古宅红墙灯笼对称构图',
    main_prop: '灯笼',
    posture_type: '站',
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '严格中轴对称建筑框式构图，利用门洞、青砖高墙与红灯笼营造庄重氛围',
    fit_scenes: ['红墙', '古墙', '门洞', '长廊'],
    fit_styles: ['古风', '电影感'],
    fit_outfits: ['汉服', '旗袍'],
    model_directive: '立于门洞或石阶正中偏下位置，手提灯笼垂于身前，面容沉静微抬眼望向画外。',
    adaptation_note: '雪景/夜景古建筑必学：灯笼暖光只照亮人物面部与衣领，周围青砖保持冷暗调。'
  },
  {
    work_title: '一代宗师 (2013)',
    character_name: '宫二 / 叶问',
    author: '王家卫 · 摄影 菲利普·勒素',
    url: 'https://film-grab.com/2014/04/30/the-grandmaster/',
    title: '《一代宗师》民国大衣礼帽雨夜轮廓光大片',
    main_prop: '帽子',
    posture_type: '站',
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '逆光/侧逆光勾勒帽檐、毛领与雨丝高光，近景特写凸显民国风骨与眼神气场',
    fit_scenes: ['街道', '古墙', '台阶', '长廊'],
    fit_styles: ['电影感', '古风'],
    fit_outfits: ['旗袍', '西装'],
    model_directive: '佩戴礼帽或身披大衣正侧 45° 伫立，微压帽檐露出一侧清冷眼神，仪态端方挺拔。',
    adaptation_note: '冬日/雨夜外拍绝佳参考：逆光灯位放在人物侧后方，拍出毛领发丝边缘银光与克制冷调。'
  },
  {
    work_title: '刺客聂隐娘 (2015)',
    character_name: '聂隐娘 / 窈七',
    author: '侯孝贤 · 摄影 李屏宾',
    url: 'https://film-grab.com/2017/02/24/the-assassin/',
    title: '《刺客聂隐娘》轻纱窗棂与水墨山林静立意境',
    main_prop: '剑',
    posture_type: '站',
    shot_type: '全身',
    focal_length: '50mm / 85mm',
    camera_setup: '半透明纱幔或松枝做大面积前景虚化，远景/中景留白山水体现东方留白美学',
    fit_scenes: ['林间小路', '古墙', '窗边', '亭子'],
    fit_styles: ['古风', '电影感'],
    fit_outfits: ['汉服'],
    model_directive: '藏身于纱帘、屏风或古树之后微露半身，身体不动仅以眼神传递克制力量感。',
    adaptation_note: '极简自然光典范：4:3 或电影宽幅留白构图，用前景轻纱/树影过滤杂乱光线，营造唐风诗意。'
  },
  {
    work_title: '小偷家族 (2018)',
    character_name: '柴田信代 / 亚纪 / 祥太',
    author: '是枝裕和 · 摄影 近藤龙人',
    url: 'https://film-grab.com/2019/11/09/shoplifters/',
    title: '《小偷家族》海滩逆光与日系烟火生活感抓拍',
    main_prop: '空手',
    posture_type: '动态抓拍',
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '35mm 贴近生活视角的平视抓拍，海边利用阴天/逆光柔光拍出真实温情松弛感',
    fit_scenes: ['沙滩', '水面', '街道', '窗边'],
    fit_styles: ['日系', '电影感'],
    fit_outfits: ['日常', '长裙'],
    model_directive: '面向海浪或沿着小巷轻松漫步回头，彻底放弃摆拍僵硬感，在笑声或交谈间隙自然抓拍。',
    adaptation_note: '日系纪实电影感要点：保留自然环境杂物与真实光线过渡，不强求磨皮过白，重情绪真挚。'
  },
  {
    work_title: '驾驶我的车 (2021)',
    character_name: '家福悠介 / 渡利美咲',
    author: '滨口龙介 · 摄影 四宫秀俊',
    url: 'https://film-grab.com/2025/07/28/drive-my-car/',
    title: '《驾驶我的车》海岸公路、车窗倒影与手持剧本静思',
    main_prop: '书',
    posture_type: '坐',
    shot_type: '半身',
    focal_length: '50mm',
    camera_setup: '透过车窗、玻璃幕墙与海堤几何线条建立冷静克制的构图框架',
    fit_scenes: ['沙滩', '街道', '窗边', '桥'],
    fit_styles: ['日系', '电影感'],
    fit_outfits: ['日常', '西装'],
    model_directive: '坐在窗边或海堤长椅手持书本轻翻，微低头沉思或隔着玻璃平静凝视远方。',
    adaptation_note: '冷调克制情绪大片：选阴天或傍晚蓝调时段，搭配低饱和大衣/针织穿搭，突出建筑与海面线条。'
  },
  {
    work_title: '分手的决心 (2022)',
    character_name: '宋瑞莱 / 张海俊',
    author: '朴赞郁 · 摄影 金智龙',
    url: 'https://film-grab.com/2023/05/29/decision-to-leave/',
    title: '《分手的决心》雾海礁石与高级悬疑镜面构图',
    main_prop: '空手',
    posture_type: '回眸',
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '极高密度的对称、门框与海雾留白构图，人物常置于画面黄金分割边缘',
    fit_scenes: ['沙滩', '岩石', '窗边', '街道'],
    fit_styles: ['电影感', '现代'],
    fit_outfits: ['长裙', '西装'],
    model_directive: '站立于礁石海雾或玻璃窗前微微侧首，嘴角保持似笑非笑的克制弧度，眼神深邃锁定镜头。',
    adaptation_note: '韩系电影质感教科书：善用雾气海面、青绿大衣与冷暖对比光，拍出极高级的神秘叙事感。'
  },
  {
    work_title: '小姐 (2016)',
    character_name: '秀子小姐 / 淑姬',
    author: '朴赞郁 · 摄影 丁正勋',
    url: 'https://film-grab.com/2020/01/28/the-handmaiden/',
    title: '《小姐》复古庄园撑伞漫步与华丽书房光影',
    main_prop: '伞',
    posture_type: '走',
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '复古廊柱、樱花草坪与和洋大窗对称取景，宽画幅展现人物与庄园空间关系',
    fit_scenes: ['花树', '草地', '窗边', '长廊'],
    fit_styles: ['法式', '电影感'],
    fit_outfits: ['长裙', '古风'],
    model_directive: '单手优雅撑伞斜搭肩头，轻提长裙裙摆漫步草坪或长廊，转头含蓄回望。',
    adaptation_note: '复古法式/和洋人像绝配：蕾丝阳伞、长裙与建筑回廊搭配大面积柔和散射光，精致度拉满。'
  },
  {
    work_title: '寄生虫 (2019)',
    character_name: '金基婷 / 朴太太 / 金基宇',
    author: '奉俊昊 · 摄影 洪坰杓',
    url: 'https://film-grab.com/2024/02/05/parasite/',
    title: '《寄生虫》极简落地大窗、楼梯与现代建筑几何构图',
    main_prop: '空手',
    posture_type: '坐',
    shot_type: '全身',
    focal_length: '28mm / 35mm',
    camera_setup: '以建筑垂直/对角线切割画面，人物置于落地大窗草坪光影前形成明暗分层',
    fit_scenes: ['窗边', '楼梯', '草地', '台阶'],
    fit_styles: ['现代', '电影感'],
    fit_outfits: ['日常', '西装'],
    model_directive: '坐在楼梯台阶或落地窗前草坪边缘，利用阶梯落差舒展腿部线条，神态冷静利落。',
    adaptation_note: '现代建筑/美术馆外拍必学：精准对齐水平垂直线，用大面积光影斜线引导视线聚焦人物。'
  },
  {
    work_title: '燃烧 (2018)',
    character_name: '申海美 / 李钟秀',
    author: '李沧东 · 摄影 洪坰杓',
    url: 'https://film-grab.com/2019/12/10/burning/',
    title: '《燃烧》黄昏蓝调逆光剪影与旷野松弛情绪',
    main_prop: '空手',
    posture_type: '动态抓拍',
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '日落后 15 分钟黄金蓝调时段逆光低机位取景，让天空渐变色彩成为天然幕布',
    fit_scenes: ['草地', '芦苇', '街道'],
    fit_styles: ['电影感', '日系'],
    fit_outfits: ['日常', '长裙'],
    model_directive: '在晚霞旷野或高草坪中张开双臂随风轻转起舞，放松仰头感受暮色余晖。',
    adaptation_note: '影史最美黄昏剪影之一：测光以晚霞天空为准，保留人物半剪影与发丝金边，情绪极具感染力。'
  },
  {
    work_title: '过往人生 (2023)',
    character_name: '诺拉 / 海圣',
    author: '席琳·宋 · 摄影 沙比尔·基什纳',
    url: 'https://film-grab.com/2023/12/14/past-lives/',
    title: '《过往人生》城市街角漫步、渡口夜景与温柔对望',
    main_prop: '空手',
    posture_type: '走',
    shot_type: '半身',
    focal_length: '50mm',
    camera_setup: '35mm 胶片质感水平跟拍，以城市街道纵深与夜色渡口灯火衬托温柔克制氛围',
    fit_scenes: ['街道', '公园', '水面', '桥'],
    fit_styles: ['电影感', '现代'],
    fit_outfits: ['日常', '长裙'],
    model_directive: '漫步街头或倚靠水岸护栏停步转身，双肩自然放松，流露温柔又略带怅然的眼神。',
    adaptation_note: '城市约会/扫街大片范本：选择傍晚公园、林荫街道或滨江渡口，柔和暖色胶片色调极易出片。'
  },
  {
    work_title: '艺伎回忆录 (2005)',
    character_name: '小百合 (千代)',
    author: '罗伯·马歇尔 · 摄影 迪昂·比比',
    url: 'https://film-grab.com/2025/05/27/memoirs-of-a-geisha/',
    title: '《艺伎回忆录》油纸伞樱花落雪与东方庭院回眸',
    main_prop: '伞',
    posture_type: '回眸',
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '85mm 浅景深压缩樱花/木廊背景，油纸伞半遮肩背形成典雅弧线画框',
    fit_scenes: ['花树', '桥', '长廊', '古墙'],
    fit_styles: ['古风', '电影感'],
    fit_outfits: ['汉服', '长裙'],
    model_directive: '手持油纸伞斜倚肩头缓行过桥或花树下，轻转半身低眉浅笑再缓缓抬眸看镜头。',
    adaptation_note: '东方撑伞人像天花板：逆光穿透纸伞形成暖色漫反射柔光，自动给面部补光提亮眼神光。'
  },
  {
    work_title: '完美日 (2023)',
    character_name: '平山',
    author: '维姆·文德斯 · 摄影 弗朗兹·卢斯蒂格',
    url: 'https://film-grab.com/2024/04/12/perfect-days/',
    title: '《完美日》东京公园树影斑驳与晨光静坐阅读',
    main_prop: '书',
    posture_type: '坐',
    shot_type: '半身',
    focal_length: '35mm / 50mm',
    camera_setup: '4:3 胶片画幅中景平拍，捕捉阳光穿透公园绿树叶隙洒在脸上的木漏日斑驳光影',
    fit_scenes: ['草地', '林间小路', '街道', '窗边'],
    fit_styles: ['日系', '电影感'],
    fit_outfits: ['日常'],
    model_directive: '坐在公园长椅或树荫下捧书静读，偶尔抬眼望向树冠漏下的晨光，嘴角含一丝恬淡笑意。',
    adaptation_note: '“木漏日”日系清新公园必拍：上午 9 点前或下午 4 点后逆侧光，保留树影斑驳与胶片颗粒感。'
  }
];

async function fetchFilmGrabUrls(pageUrl) {
  const r = await fetch(pageUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' },
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const html = await r.text();
  const urls = [...new Set([...html.matchAll(/href="(https:\/\/film-grab\.com\/wp-content\/uploads\/photo-gallery\/[^"]+)"/gi)].map((m) => m[1]))]
    .filter((u) => !u.includes('/thumb/') && /\.(?:jpg|jpeg|png|webp)/i.test(u));
  return urls;
}

async function downloadImage(url) {
  const safeUrl = encodeURI(decodeURI(url));
  const r = await fetch(safeUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      Referer: 'https://film-grab.com/'
    },
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error(`IMG HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 12000) throw new Error('Image too small');
  return buf;
}

let okSets = 0;
let totalImgs = 0;
const failures = [];

for (let idx = 0; idx < MOVIES.length; idx++) {
  const m = MOVIES[idx];
  try {
    const allUrls = await fetchFilmGrabUrls(m.url);
    if (!allUrls.length) throw new Error('No gallery stills found');

    // 从全片 60+ 帧中避开片头片尾，均匀挑 10 个候选位，下载前 5 张合格高清剧照组成 1 套完整剧照集
    const ratios = [0.14, 0.28, 0.44, 0.60, 0.76, 0.20, 0.36, 0.52, 0.68, 0.84];
    const pickedUrls = [...new Set(ratios.map((p) => allUrls[Math.min(allUrls.length - 1, Math.floor(allUrls.length * p))]))];

    const buffers = [];
    for (const u of pickedUrls) {
      if (buffers.length >= 5) break;
      try {
        const buf = await downloadImage(u);
        buffers.push({ buffer: buf, raw_image_url: u });
      } catch {
        // try next frame
      }
    }
    if (!buffers.length) throw new Error('All frame downloads failed');

    const [cover, ...extras] = buffers;
    const res = await runPipelineForBuffer(cover.buffer, {
      source_pipe: 'A',
      source_channel: '电影',
      dimension_type: '三次元',
      source_platform: 'FilmGrab 电影剧照',
      work_title: m.work_title,
      character_name: m.character_name,
      author: m.author,
      source_url: m.url,
      raw_image_url: cover.raw_image_url,
      title: m.title,
      main_prop: m.main_prop,
      posture_type: m.posture_type,
      shot_type: m.shot_type,
      focal_length: m.focal_length,
      camera_setup: m.camera_setup,
      fit_scenes: m.fit_scenes,
      fit_styles: m.fit_styles,
      fit_outfits: m.fit_outfits,
      model_directive: m.model_directive,
      adaptation_note: m.adaptation_note,
      note_content: `片名：${m.work_title}｜角色：${m.character_name}｜${m.author}｜焦段：${m.focal_length}｜机位：${m.camera_setup}｜要点：${m.adaptation_note}`,
      metrics: { likes: 0, collects: 0 },
      extraBuffers: extras
    });

    if (res.skipped) {
      console.log(`⏭️ [${idx + 1}/20] ${m.work_title} 被跳过: ${res.reason}`);
      failures.push({ work: m.work_title, reason: res.reason });
    } else {
      const setCount = 1 + (res.extra_images_count || 0);
      okSets++;
      totalImgs += setCount;
      console.log(`✅ [${idx + 1}/20] ${m.work_title}（角色：${m.character_name}）入快审台：${setCount} 张高清剧照 (inbox #${res.id})`);
    }
  } catch (err) {
    console.error(`❌ [${idx + 1}/20] ${m.work_title} 失败: ${err.message}`);
    failures.push({ work: m.work_title, reason: err.message });
  }
}

console.log(`\n🎬 电影大片采集完成：成功入快审台 ${okSets}/${MOVIES.length} 套（共 ${totalImgs} 张高清剧照）`);
if (failures.length) console.log('跳过/失败列表:', JSON.stringify(failures, null, 2));
