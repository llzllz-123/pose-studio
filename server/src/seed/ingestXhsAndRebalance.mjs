import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { PROJECT_ROOT } from '../config.js';
import { getDb, tx } from '../db.js';
import { processImage, dHash, hamming } from '../services/imageService.js';
import { exportWorkbookBuffer } from '../services/excelService.js';

const XHS_POSTS = [
  {
    category: 'flower',
    propId: 'PR03',
    title: '提前预习一些与花合照姿势～📷',
    author: '小猫拉勾',
    url: 'https://www.xiaohongshu.com/explore/65e54f04000000000400172d',
    date: '2025-01-23',
    scenes: ['SE04', 'SE06', 'SE11', 'SE16'],
    style: '["日系","温柔","春夏","清冷"]',
    outfit: '["浅色裙装","衬衫","针织开衫"]',
    shotTypes: ['半身', '全身', '近景', '半身', '全身'],
    poseNames: [
      '花束举胸前微笑对镜',
      '侧身托花低头闻香',
      '花枝轻遮半脸眼神杀',
      '怀抱鲜花公园漫步回眸',
      '双臂捧花阳光逆光侧颜',
    ],
    directives: [
      '双手把花束轻捧在胸前略偏一侧，下巴微微收一点，自然微笑看镜头，肩膀放松不要耸。',
      '身体侧转四十五度，把花举到靠近鼻尖的位置，轻闭或微垂眼神看花瓣，保留优雅侧脸线条。',
      '单手拿一枝花轻轻挡住一侧脸颊或下颌，另一只眼睛直视镜头，突出眉眼情绪与春日光影。',
      '单臂自然怀抱花束往前走两步，听到口令瞬间回头看镜头，裙摆与发丝自然带出动态。',
      '双手自然捧着花束站在逆光草坪边，头微微向花倾斜，让阳光勾出头发和花瓣的轮廓光。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061300/96bec7350e99e2fa73a00a720c3d8534/1040g2sg30vtk4fii5q005otqnr7pgseg7lapef0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/fbd7a6644169c9b8d9b1bcc887f79098/1040g2sg30vtk4fii5q0g5otqnr7pgsegcc3787o!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/9decd46bcca229aa237fb9c0d41f0e4b/1040g2sg30vtk4fii5q105otqnr7pgsegb4kprk8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/292fec9f5f4a39c7975acd007c7b1102/1040g2sg30vtk4fii5q1g5otqnr7pgsegklrr3s8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/b15b5137fbf41025d6a67dc59e00e03e/1040g2sg30vtk4fii5q205otqnr7pgseg2kqu5c8!nd_dft_wlteh_webp_3',
    ],
  },
  {
    category: 'flower',
    propId: 'PR03',
    title: '定格东方韵！6个新中式旗袍氛围感拍照姿势',
    author: '一个Ev',
    url: 'https://www.xiaohongshu.com/explore/680e1174000000002301efca',
    date: '2025-05-02',
    scenes: ['SE01', 'SE02', 'SE04', 'SE11'],
    style: '["新中式","温柔","古风","清冷"]',
    outfit: '["旗袍","新中式","素色长裙"]',
    shotTypes: ['半身', '全身', '全身', '半身', '全身', '近景'],
    poseNames: [
      '新中式手持鲜花胸前对镜',
      '旗袍侧身垂眸执花静立',
      '轻倚廊柱持花远眺',
      '低头闻花手指轻拈花瓣',
      '回廊漫步手垂花枝回眸',
      '鲜花掩映侧脸东方韵味',
    ],
    directives: [
      '手持鲜花置于胸前正中略偏下，脊背挺直显出旗袍领口线条，目光温润直视镜头。',
      '身体四十五度侧站，右手自然轻勾左手腕，花枝斜垂身前，眼神柔和低垂营造东方留白感。',
      '肩背轻轻虚靠在廊柱或墙边，手握花束垂于腰侧，视线望向画面外的远方。',
      '单手把花枝举至胸口上方，微微低头靠近花朵轻嗅，另一只手指尖轻搭花茎或衣襟。',
      '沿着廊道或石阶缓缓迈出一步，自然垂手拿花，停顿半秒转头回眸看镜头。',
      '用前景花瓣半虚化遮挡画面一角，人物微微侧脸抬头，让自然散射光打亮眼眸与鼻梁。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061300/ae1b184dc72327da049c1f5af39c7aa2/notes_pre_post/1040g3k031gpdqmoaj8605of99bq8c0lnusbvk6o!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/d1520e60e2cdac08329da86278f13995/notes_pre_post/1040g3k031gpdqmoaj86g5of99bq8c0lncnv0lvg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/00b68e0f20897ee917225a8aea7392c2/notes_pre_post/1040g3k031gpdrvkj42005of99bq8c0lnbedfc8g!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/018cb502b3388fcf7fcfd78d5b4bfde9/notes_pre_post/1040g3k031gpdrvkj420g5of99bq8c0lnrcp25u8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/6b6531aa2a59516e9ddcaee0b5875768/notes_pre_post/1040g3k031gpdrvkj42105of99bq8c0ln42b8a6g!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061300/ad55a4285917b2aa2f779d4b35777cf1/notes_pre_post/1040g3k031gpdrvkj421g5of99bq8c0lnl5dsp5g!nd_dft_wlteh_webp_3',
    ],
  },
  {
    category: 'sword',
    propId: 'PR04',
    title: '持剑动作展示',
    author: '什么是椒盐味',
    url: 'https://www.xiaohongshu.com/explore/69ba9949000000002103951b',
    date: '2026-03-18',
    scenes: ['SE01', 'SE02', 'SE03', 'SE09'],
    style: '["武侠","古风","飒爽","高冷"]',
    outfit: '["武侠劲装","汉服","黑红长袍"]',
    shotTypes: ['全身', '全身', '全身', '半身'],
    poseNames: [
      '侠客单手持剑弓步出招',
      '反手背剑侧身冷冽站姿',
      '双手横剑护胸起势全身',
      '剑锋斜指地面侧身回眸',
    ],
    directives: [
      '前脚迈开成微弓步，右手握剑斜向前上方指，左手剑指自然向后展开，眼神凌厉锁住剑尖方向。',
      '侧身站直，右手反手握剑将剑身藏于小臂后侧，下巴略微抬起，冷静侧目看向镜头。',
      '双脚与肩同宽稳站，双手横握剑柄与剑鞘于胸前，手腕发力显出力量感，眼神坚定。',
      '单手自然垂腕让剑尖斜指向地面，身体微微侧转回头看镜头，拍出收剑一瞬间的从容气场。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061301/69676a23d2c683e06449bf0d772bc6a3/1040g00831trt2dml6u405p0b6eql2dg73vn4qno!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/e687430aad8cbd3c39e7f4c174eb5592/1040g00831tru6a297q605p0b6eql2dg7128hop0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/2c67dc558090a745dd7132f344f6ae40/1040g00831trt2dml6u005p0b6eql2dg7bn1668g!nd_dft_wgth_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/d96f8b6c7195464f6080466a5613c9df/1040g00831trt2dml6u205p0b6eql2dg7a39od30!nd_dft_wgth_webp_3',
    ],
  },
  {
    category: 'sword',
    propId: 'PR04',
    title: '武侠/侠客/动作参考/绘画素材',
    author: '橘困（努力拍照中）',
    url: 'https://www.xiaohongshu.com/explore/67a333a8000000002900cf8f',
    date: '2025-02-05',
    scenes: ['SE01', 'SE02', 'SE03', 'SE07'],
    style: '["武侠","古风","飒爽","电影感"]',
    outfit: '["红黑汉服","侠客斗篷","劲装"]',
    shotTypes: ['全身', '全身', '全身', '半身', '全身', '全身', '半身', '全身', '全身', '全身', '半身', '全身', '全身'],
    poseNames: [
      '红黑侠客单手提剑正立全身',
      '双手拔剑出鞘蓄力瞬间',
      '剑横肩后大步回眸',
      '持剑倚墙抱臂冷冽半身',
      '长剑斜划身前定格全身',
      '单膝半跪拄剑抬头眼神杀',
      '剑柄轻抵下颌侧脸特写',
      '转身挥袍剑尖拖地全身',
      '双指并拢轻抚剑脊凝视',
      '高举长剑仰拍侠客剪影',
      '背对镜头斜背长剑回头',
      '大步向前单手拖剑抓拍',
      '收剑入鞘侧身站姿全身',
    ],
    directives: [
      '双脚一前一后稳稳站立，右手自然下垂提剑，左手轻按腰带或衣摆，眼神沉稳直视镜头。',
      '左手握剑鞘压在腰侧，右手反握剑柄向外拉出半截剑刃，肩膀微沉显出即将出招的张力。',
      '把剑身轻轻架在肩后，身体侧转四十五度，下巴微收回头看向镜头，拍出潇洒不羁感。',
      '背靠墙面或石柱，双手抱剑在胸前，一脚脚尖轻点地面，侧脸冷冽望向斜前方。',
      '身体微侧重心放低，右手持剑斜划过身前形成对角线构图，左手向后打开保持平衡。',
      '单膝半跪于地面，双手叠按剑柄把剑尖拄地支撑，微微抬头直视镜头，压迫感拉满。',
      '把剑身竖在身前靠近侧脸位置，眼神透过剑刃边缘冷冷看向镜头，突出五官与金属质感。',
      '快速转身甩动披风或大袖衣摆，持剑手顺势向外展开，连拍抓下飘逸的衣角动态。',
      '左手两指轻抚剑脊，右手稳握剑柄，低头专注看剑身，拍出剑客出征前的静谧仪式感。',
      '摄影师低机位仰拍，人物单手持剑向上斜举，利用天空或树冠做干净背景，气势十足。',
      '背对镜头站立，将剑斜扛在肩头，听到口令转头露出三分之二侧脸，故事感极强。',
      '大步朝镜头侧前方走来，右手顺势向后拖剑，抓拍行走中裙摆与发带飞扬的瞬间。',
      '双手配合将长剑缓缓归鞘，眼神低垂落在剑格处，动作干脆利落，适合收尾定格。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061301/9aaab49117b604b025084c591b305ca4/1040g2sg31dh29gbe0mdg5nv982tgbrvj5cgploo!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/8a4feee0c7341146f7b238256d770471/1040g2sg31dh29gglgkdg5nv982tgbrvjtpabim8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/9a25026fa126780045b9a3f2ffaa0329/1040g2sg31dh29gg7gkdg5nv982tgbrvjf59ccn0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/a3d3353c439ef580ce91b4fcb2f2657b/1040g2sg31dh29gg0gudg5nv982tgbrvji16na58!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/3f15e9469cc3be992cea8124bcd05cb5/1040g00831dh29gf60u6g5nv982tgbrvj2pjclag!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/9d76ff6c2fe37ef4dfb3065c050f1483/1040g00831dh29gepgk605nv982tgbrvj902gv60!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/0ad4651e8b85cb241df8452765a74af0/1040g2sg31dh29gep0mdg5nv982tgbrvjapfnemg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/6ad1e52637578fd1237c8165a74af0/invalid', // placeholder guard won't be used - real URL below
    ].slice(0, 7).concat([
      'https://sns-webpic-qc.xhscdn.com/202612061301/6ad1e52637578fd1237c8165a52f8e8e/1040g00831dh29gech0605nv982tgbrvjmss76co!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/1312f61199a4ad023e3d3b2e7cc3638e/1040g2sg31dh29gd70m605nv982tgbrvj3olfta0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/9018bbb34abfde38079a639d9ad348af/1040g00831dh29gbr105g5nv982tgbrvj86nbm60!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/43516f6ddc699d9b515be0983492e995/1040g2sg31dh29gbt0sdg5nv982tgbrvjllivu00!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/3421592bddc2387b2850cb68365f6ac9/1040g2sg31dh29gbvgmd05nv982tgbrvjio0g3q0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061301/d4f4d79d6819b2088e11ece659e4f7db/1040g00831dh29gbhgk6g5nv982tgbrvjvbl3t58!nd_dft_wlteh_webp_3',
    ]),
  },
  {
    category: 'none',
    propId: 'PR01',
    title: '81个适合i人的小幅度拍照姿势合集！！',
    author: '余小鱼',
    url: 'https://www.xiaohongshu.com/explore/66af49a900000000050302fd',
    date: '2024-08-04',
    scenes: ['SE06', 'SE10', 'SE11', 'SE16'],
    style: '["日常","松弛","日系","温柔"]',
    outfit: '["日常休闲","连衣裙","卫衣牛仔"]',
    shotTypes: ['全身', '全身', '半身', '全身', '全身', '半身', '全身', '全身', '全身'],
    poseNames: [
      'i人日常小幅度站姿合集·侧身背手',
      'i人日常小幅度站姿合集·轻抬一脚',
      'i人日常小幅度半身合集·托腮不看镜',
      'i人日常小幅度站姿合集·双手插兜微歪头',
      'i人日常小幅度站姿合集·走路回头抓拍',
      'i人日常小幅度半身合集·轻撩碎发侧颜',
      'i人日常小幅度站姿合集·靠墙单腿微曲',
      'i人日常小幅度坐姿合集·台阶斜坐伸腿',
      'i人日常小幅度站姿合集·背影转头微笑',
    ],
    directives: [
      '身体微侧站立，双手自然背在身后，重心放在一条腿上，另一条腿脚尖轻点往前伸显腿长。',
      '站直放松肩膀，双手轻垂衣角，一条腿轻轻往后勾起或脚跟微抬，动作幅度小但自然灵动。',
      '单手轻轻虚托下巴或脸颊，眼神看向镜头斜侧方，不刻意看镜头，i人零尴尬出片。',
      '双手自然插进裤兜或裙袋，身体稍微侧转，头部轻轻偏向一侧微笑，松弛感拉满。',
      '自然迈步往前走两步，听到快门声顺势回头看镜头，手腕自然摆动，抓拍最真实的瞬间。',
      '单手轻轻把耳边碎发撩到耳后，手肘微抬显颈部线条，眼神微微垂向地面或远方。',
      '肩背轻轻靠在墙面或栏杆上，外侧腿往前迈半步膝盖微曲，整个人舒展不僵硬。',
      '斜坐在台阶上，靠近镜头的腿往前伸直绷脚背，双手撑在身后或搭在膝头，拉长全身比例。',
      '先背对镜头站好，双肩保持水平，只转头看向镜头轻笑，拍出自然随性的氛围感。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061302/f6c8281d406603e0e568ad90ad8c0e9c/1040g2sg3162rv8lhhe705o38fmr08fjo4ls430o!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/65019d34a31ca372ebf1fddaf6b1f2e2/1040g2sg3162rv8lhhe7g5o38fmr08fjoo8bgro8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/da94b87d97130a0d818877db04000eb5/1040g2sg3162rv8lhhe805o38fmr08fjof1ljec0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/0a14530c872a8cbbdf74456d4f4244c0/1040g2sg3162rv8lhhe8g5o38fmr08fjov4rm0l0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/09cdc673813c05db0014061cc4a86af1/1040g2sg3162rv8lhhe905o38fmr08fjo9c5e0hg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/b40ba2e896dd66aebf45b28b97ccafe5/1040g2sg3162rv8lhhe9g5o38fmr08fjod20bdog!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/4f2968e321dd7114f02d9dffb00ffe32/1040g2sg3162rv8lhhea05o38fmr08fjofl1lrh0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/9da74b5e8331b640a872e03a03ce6d1d/1040g2sg3162rv8lhheag5o38fmr08fjod9c4jsg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/646b150f237dda03468bd975847716ee/1040g2sg3162rv8lhheb05o38fmr08fjo6a7a44g!nd_dft_wlteh_webp_3',
    ],
  },
  {
    category: 'none',
    propId: 'PR01',
    title: '提前存！小幅度拍照姿势',
    author: '旺崽朽馒头',
    url: 'https://www.xiaohongshu.com/explore/6829efeb000000002001c958',
    date: '2025-06-16',
    scenes: ['SE05', 'SE06', 'SE10', 'SE16'],
    style: '["海边","松弛","清冷","日常"]',
    outfit: '["白衬衫","长裙","针织衫"]',
    shotTypes: ['全身', '半身', '全身', '全身', '半身', '全身', '全身'],
    poseNames: [
      '海边迎风站立轻扶发丝',
      '户外侧身微仰抬头看天',
      '台阶侧坐双手撑地望海',
      '漫步抓拍自然甩臂回头',
      '轻扶栏杆侧脸留白半身',
      '双脚交错站姿微倾肩膀',
      '背对海面回眸自然浅笑',
    ],
    directives: [
      '站在开阔草坪或海边，一手轻轻按住被风吹起的发丝，身体微微侧向来风方向，神态松弛。',
      '微微侧身站立，轻抬下巴望向天空或远处的云，留出干净脖颈线条，拍出日系呼吸感。',
      '侧坐在矮墙或台阶上，双手撑在身体后侧，双腿斜向伸展，目光温柔望向远方海面。',
      '沿着海堤或步道自然走动，双手随步幅轻松摆动，走到中景位突然回头抓拍。',
      '身体轻靠在护栏边，一只手搭在栏杆上，侧脸望向画面外，利用海天一线做背景。',
      '双脚轻轻前后交错站立，重心偏左或偏右，肩膀自然放松，微笑直视镜头显高又显瘦。',
      '背对大海站立，微风吹起衣角，慢慢转过半个身子回头微笑，色调通透干净。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061302/f0dcd0973f41f449c5a23c5ae91140a3/notes_pre_post/1040g3k831hkkl4tl3ir05plpknc7cap6nkgrirg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/c8f4b77d1ff3d6c9931fcd4da38e9c5e/notes_pre_post/1040g3k031hkkl4vvju605plpknc7cap6k35qav8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/6919c39ea85b7f5616c51e391b4a6547/notes_pre_post/1040g3k031hkkl4vvju4g5plpknc7cap6p9ne2u8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/3e886e75b01e483cadea2cae2beb7d84/notes_pre_post/1040g3k031hkkl4vvju1g5plpknc7cap6oog05q0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/943628c0c7bcee7cd4b01dfa29044cf0/notes_pre_post/1040g3k031hkkl4vvju505plpknc7cap623klvdo!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/a5d403496f21ad916ea85f04f8430ac6/notes_pre_post/1040g3k031hkkl4vvju5g5plpknc7cap6j8okdn8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061302/06dad0d5b24e453edccd171f1944c269/notes_pre_post/1040g3k831hkkl4tl3iqg5plpknc7cap6600604g!nd_dft_wlteh_webp_3',
    ],
  },
  {
    category: 'umbrella',
    propId: 'PR02',
    title: '拯救场照动作废——中式伞拍照动作！快来学',
    author: '吉吉量产型表情包（六角龙版）',
    url: 'https://www.xiaohongshu.com/explore/6662585e000000000f00c702',
    date: '2024-06-09',
    scenes: ['SE01', 'SE02', 'SE04', 'SE11'],
    style: '["古风","江南","新中式","二次元"]',
    outfit: '["汉服","旗袍","国风常服"]',
    shotTypes: ['全身', '全身', '半身', '全身', '全身', '全身', '半身', '全身', '全身', '全身', '半身', '全身', '全身', '全身', '全身', '半身', '全身', '全身'],
    poseNames: [
      '中式伞斜撑肩后全身站姿',
      '油纸伞低垂遮半脸回眸',
      '双手轻转伞柄温婉半身',
      '蹲姿撑伞低头看地面',
      '单手举伞高过头顶全身',
      '收伞斜挎手臂漫步江南',
      '伞面挡肩露出精致侧颜',
      '侧身半蹲伞面作背景框',
      '迈步撑伞回头衣袂飘动',
      '双手抱伞柄立正温润全身',
      '轻扶伞骨探头看镜头',
      '伞尖点地优雅斜倚站姿',
      '背对镜头撑伞微微侧头',
      '斜举油纸伞仰拍氛围全身',
      '转伞抓拍动态裙摆飞扬',
      '伞檐下垂眸轻触流苏',
      '席地而坐油纸伞靠肩',
      '单手提收合纸伞潇洒站姿',
    ],
    directives: [
      '单手撑开油纸伞斜架在肩后，让伞面成为人物背后的圆形背景框，站姿挺拔自然看镜头。',
      '将伞檐轻轻往下压，半遮额头或一侧脸颊，露出眼眸回望镜头，神秘感与故事感兼备。',
      '双手轻握伞柄中段微微转动伞面，身体略微前倾，笑意温和看向镜头。',
      '轻轻下蹲把裙摆铺开，单手将伞斜撑在身侧后方，眼神柔和低垂或看向镜头。',
      '单手把油纸伞稳稳举高过头顶，另一只手自然轻提裙角，拍出修长全身比例。',
      '将油纸伞收拢斜抱在臂弯里，迈开轻盈步伐自然往前走，适合廊道与青石板路抓拍。',
      '把打开的伞面斜靠在一侧肩头，人物微转头露出清晰下颌线与侧颜轮廓。',
      '半蹲或坐在石阶上，把大号中式伞打开斜立在身后作为视觉焦点，画面饱满稳重。',
      '撑着油纸伞小步向前走，听到摄影师口令后自然转头回眸，连拍抓取最灵动一帧。',
      '双手叠握伞柄置于身前偏一侧，重心落于单脚，端庄优雅的经典中式全身站姿。',
      '一只手扶住伞柄，另一只手指尖轻触伞骨边缘，微微探头看向镜头显俏皮。',
      '把收合的油纸伞伞尖轻点在地面，单手搭在伞柄上，身体微微斜靠，轻松又大方。',
      '背对镜头撑伞远眺，只微微转头露出三分之一侧脸，江南烟雨氛围感瞬间拉满。',
      '摄影师放低机位仰拍，人物斜举油纸伞面向天空方向，构图大气舒展。',
      '双手顺时针轻轻旋转伞柄，同时微转身体让裙摆自然散开，用高速快门定格动态。',
      '站在伞檐柔和阴影下，抬手轻抚伞边或发间流苏，低眉顺眼拍出细腻情绪半身。',
      '优雅侧坐在石阶或草坪上，把打开的油纸伞斜靠在肩后方，双手自然搭在膝上。',
      '单手潇洒提着收合的油纸伞垂于身侧，另一手自然轻背身后，步履从容自信。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061303/ac97f4246487b38b726639ff7324f141/1040g2sg313nngse9hocg5o1f39hg8h74v0bema0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/86ae291a6c30fabe90fddce5c25d5571/1040g2sg313nngse9hodg5o1f39hg8h744aof7h8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/0cfdfa8a169c8e573d0a1c889d4636db/1040g2sg313nngse9hobg5o1f39hg8h74g6pgjkg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/99f2f5b9812e16d1efb935d9e5d5e0b2/1040g2sg313nngse9hob05o1f39hg8h74slktgv0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/744678d6af1906bcf9ab8ca766203232/1040g2sg313nngse9hoag5o1f39hg8h74rbu57v0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/6a5e48baf7bfe379bd96bea5044263ec/1040g2sg313nngse9ho905o1f39hg8h74i1sne60!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/8c8d776b477368f029a5e5f3ceedcdf7/1040g2sg313nngse9ho8g5o1f39hg8h74nu0mn20!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/04a5084ad1e5c5cdcbe68f805cce5934/1040g2sg313nngse9ho705o1f39hg8h74li85nr8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/69bfa1cb2d3bdf7053cc0285842f05d1/1040g2sg313nngse9ho805o1f39hg8h74mutk6mo!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/0fa31f4de3dcb566f1403b51aaec391a/1040g2sg313nngse9ho7g5o1f39hg8h74328p5b8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/88d769493161c9b6a5c7ad0c26159d78/1040g2sg313nngse9hod05o1f39hg8h74rbneon8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/bc3902b080be3954651c72275864af28/1040g2sg313nngse9hoc05o1f39hg8h74e8vcarg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/28ad4c988d49bba529ce19ae6061bfd1/1040g2sg313nngse9hoa05o1f39hg8h74ovqfoag!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/7af912c778eccaff7d0c4ff681f06119/1040g2sg313nngse9ho9g5o1f39hg8h74257i42g!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/6535f93308e5b86ee940f336ff77f137/1040g008313nnh09m1m6g5o1f39hg8h74a3qmuo8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/5f71d9908e0add02bfcfd78e70b62e1c/1040g008313nnh09m1m605o1f39hg8h749p8gdjg!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/f59f04c47fee16a638f30ece1ee0e16e/1040g008313nnh09m1m505o1f39hg8h74c4i73d8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061303/7992e2fbfde2db53524fe0c07cc44099/1040g2sg313ql7189iedg5o1f39hg8h74mo72788!nd_dft_wlteh_webp_3',
    ],
  },
  {
    category: 'umbrella',
    propId: 'PR02',
    title: '伞类cos道具拍照姿势',
    author: '陈甸甸别搞考斯普雷了',
    url: 'https://www.xiaohongshu.com/explore/6945b89c000000000d03ad0c',
    date: '2025-12-20',
    scenes: ['SE01', 'SE02', 'SE06', 'SE15'],
    style: '["二次元","古风","飒爽","棚拍"]',
    outfit: '["Cos服","汉服","洛丽塔"]',
    shotTypes: ['全身', '全身', '全身', '全身', '半身', '全身', '全身'],
    poseNames: [
      '道具伞双姿拼图·肩扛与侧撑全身',
      '道具伞双姿拼图·伞面遮身半露眼神',
      '道具伞双姿拼图·斜举收伞飒爽站姿',
      '道具伞双姿拼图·蹲坐撑伞仰视构图',
      '道具伞半身参考·指尖轻挑伞檐',
      '道具伞全身参考·迈步回眸大景构图',
      '道具伞全身参考·背影扛伞定格',
    ],
    directives: [
      '把油纸伞稳稳扛在肩头，另一手自然叉腰或轻提衣摆，双腿前后错开显全身修长线条。',
      '将打开的伞面斜挡在胸前偏侧，只露出上半张脸与锐利眼神，营造角色登场悬念感。',
      '把收合的伞当作长杖斜握在身侧，站姿舒展大气，适合酷飒风格角色全身定格。',
      '采用低机位仰拍，人物自然蹲坐并把伞撑在斜上方，增强画面纵深与角色气场。',
      '单手稳握伞柄，另一只手指尖轻轻挑起伞檐一角，眼神直视镜头，近景半身超显质感。',
      '在大场景中撑伞稳步向前走，停步回眸的瞬间抓拍，兼顾环境氛围与人物动态。',
      '背对镜头将伞斜扛于肩，头微转向侧面露出利落下颌线，作为组图收尾极具电影感。',
    ],
    images: [
      'https://sns-webpic-qc.xhscdn.com/202612061304/0d12da34eeb163a065845c66c0fdb688/1040g2sg31q9os62o7gh05p5en0543ktm62ufj7g!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061304/91569d9d6f45818d21143c7a2e262907/1040g2sg31q9os62o7gf05p5en0543ktm3eg3lv0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061304/aeb85e4ef89aead88f9179df513c96f1/1040g2sg31q9os62o7ge05p5en0543ktm3k4sp00!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061304/5b2fa913afd9b0b0de31473d1d267edb/1040g2sg31q9os62o7gfg5p5en0543ktmkagd3i0!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061304/7ec3c65e230ebd00c6630cef24cc24ea/1040g2sg31q9os62o7gg05p5en0543ktmcfcbteo!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061304/96229e8c7b523a10657c04a63d24dd19/1040g2sg31q9os62o7geg5p5en0543ktm620rfg8!nd_dft_wlteh_webp_3',
      'https://sns-webpic-qc.xhscdn.com/202612061304/318dc4aa1e758179f905d423a23713cb/1040g2sg31q9os62o7ggg5p5en0543ktm3ujf5fg!nd_dft_wlteh_webp_3',
    ],
  },
];

async function fetchImage(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Referer': 'https://www.xiaohongshu.com/',
      'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const meta = await sharp(buf).metadata();
  if (!meta.width || !meta.height || meta.width < 200 || meta.height < 200) {
    throw new Error(`Too small: ${meta.width}x${meta.height}`);
  }
  return buf;
}

async function main() {
  const db = getDb();

  // 1. Trim excess scraped Monochrome B&W poses (keep P001..P027 core + 8 best scraped Monochrome highlights)
  const monoRows = db.prepare(`
    SELECT DISTINCT p.id, i.source_platform
    FROM poses p
    JOIN pose_images i ON i.pose_id = p.id AND i.sort_order = 0
    WHERE p.status = '可用'
      AND i.source_platform LIKE '%Monochrome%'
      AND CAST(SUBSTR(p.id, 2) AS INTEGER) > 27
    ORDER BY CAST(SUBSTR(p.id, 2) AS INTEGER) ASC
  `).all();

  const keepMonoCount = 6; // Plus 2 in P001..P027 = 8 total Monochrome B&W highlights (~6%)
  const toDelete = monoRows.slice(keepMonoCount).map(r => r.id);
  console.log(`[rebalance] Found ${monoRows.length} scraped Monochrome poses; keeping ${keepMonoCount}, trimming ${toDelete.length}`);

  const delScenes = db.prepare('DELETE FROM pose_scenes WHERE pose_id = ?');
  const delImages = db.prepare('DELETE FROM pose_images WHERE pose_id = ?');
  const delFavs = db.prepare('DELETE FROM favorites WHERE pose_id = ?');
  const delPose = db.prepare('DELETE FROM poses WHERE id = ?');

  for (const pid of toDelete) {
    delScenes.run(pid);
    delImages.run(pid);
    delFavs.run(pid);
    delPose.run(pid);
  }

  // 2. Gather existing phashes, propMap, sceneMap & max pose ID
  const propMap = new Map(db.prepare('SELECT id, name FROM props').all().map(r => [r.name, r.id]));
  const sceneMap = new Map(db.prepare('SELECT id, name FROM scene_elements').all().map(r => [r.name, r.id]));
  const catPropName = { flower: '花', sword: '剑', none: '空手', umbrella: '伞' };
  const catSceneNames = {
    flower: ['花海', '花树', '草地', '窗边'],
    sword: ['竹林', '红墙', '古墙', '石阶'],
    none: ['街道', '草地', '台阶', '沙滩'],
    umbrella: ['古墙', '长廊', '亭子', '花树'],
  };

  const existingHashes = db.prepare('SELECT phash FROM pose_images WHERE phash IS NOT NULL').all().map(r => r.phash);
  const maxIdRow = db.prepare("SELECT MAX(CAST(SUBSTR(id, 2) AS INTEGER)) AS m FROM poses WHERE id LIKE 'P%'").get();
  let nextNum = (maxIdRow?.m || 200) + 1;

  const insPose = db.prepare(`
    INSERT INTO poses (
      id, name, source_channel, work_title, character_name,
      main_prop_id, prop_usage, prop_position, posture_type, body_angle, eye_direction,
      hand_detail, leg_detail, model_directive, adaptation_note, camera_setup, focal_length,
      shot_type, fit_styles, fit_outfits, allow_contrast, variant_tip, difficulty, motion_type,
      personal_rating, use_count, feedback_score, status
    ) VALUES (
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, 1, ?, ?, ?,
      5, 0, 0, '可用'
    )
  `);
  const insImg = db.prepare(`
    INSERT INTO pose_images (
      pose_id, thumb_path, large_path, width, height, image_type, dimension_type,
      source_platform, source_url, author, likes, collects, collected_at,
      is_self_use_only, is_placeholder, phash, sort_order
    ) VALUES (?, ?, ?, ?, ?, '原参考图', '三次元', ?, ?, ?, 0, 0, ?, 1, 0, ?, 0)
  `);
  const insScene = db.prepare("INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')");

  let inserted = 0;
  let skipped = 0;

  for (const post of XHS_POSTS) {
    const propName = catPropName[post.category] || '空手';
    const propId = propMap.get(propName) || propMap.get('空手');
    const sceneIds = (catSceneNames[post.category] || []).map(n => sceneMap.get(n)).filter(Boolean);

    for (let i = 0; i < post.images.length; i++) {
      const url = post.images[i];
      try {
        const buf = await fetchImage(url);
        const hash = await dHash(buf);
        if (existingHashes.some(h => hamming(h, hash) <= 6)) {
          skipped++;
          console.log(`[skip-dup] ${post.author} #${i + 1}`);
          continue;
        }
        existingHashes.push(hash);

        const poseId = `P${String(nextNum).padStart(3, '0')}`;
        const saved = await processImage(buf, { sub: 'poses', prefix: poseId.toLowerCase() });

        const name = post.poseNames[i] || `${post.title} #${i + 1}`;
        const directive = post.directives[i] || '放松肩颈，按参考图摆好手部与重心位置，自然呼吸看镜头或看远处。';
        const shotType = post.shotTypes[i] || '全身';
        const posture = name.includes('坐') ? '坐' : name.includes('蹲') || name.includes('跪') ? '蹲' : name.includes('走') || name.includes('漫步') ? '走' : name.includes('回眸') || name.includes('回头') ? '回眸' : '站';
        const propUsage = post.category === 'none' ? '空手自然摆姿' : post.category === 'flower' ? '手持/怀抱鲜花互动' : post.category === 'sword' ? '持剑/拔剑/斜挎武侠造型' : '撑伞/扛伞/转伞中式构图';
        const propPos = post.category === 'none' ? '无道具' : post.category === 'flower' ? '胸前/侧脸' : post.category === 'sword' ? '身侧/肩后' : '头顶/肩后';
        const camera = shotType === '全身'
          ? '35mm–50mm 低机位微仰拍，脚贴画面底边留头顶空间，保证全身修长比例'
          : '85mm f/1.8–f/2.2 平视中近景，柔化杂乱背景突出人物情绪与手部细节';

        tx(() => {
          insPose.run(
            poseId,
            name,
            '小红书',
            post.title,
            post.author,
            propId,
            propUsage,
            propPos,
            posture,
            i % 2 === 0 ? '侧面45°' : '正面',
            i % 3 === 0 ? '看镜头' : '看远方',
            '手指舒展不攥拳，手腕保持自然弧度',
            posture === '站' ? '重心放后脚，前脚微伸显腿长' : '腿部斜向延展避免正对镜头压缩',
            directive,
            `源自小红书高藏实拍合集《${post.title}》，彩色实拍可直接照着指导模特摆姿。`,
            camera,
            shotType === '全身' ? '50mm' : '85mm',
            shotType,
            post.style,
            post.outfit,
            '可尝试切换平视与微仰机位，或调整眼神看镜头/看远处各拍一组。',
            post.category === 'sword' ? 2 : 1,
            posture === '走' ? '动态抓拍' : '静态摆拍'
          );

          insImg.run(
            poseId,
            saved.thumb_path,
            saved.large_path,
            saved.width,
            saved.height,
            `小红书 · ${post.author}`,
            post.url,
            post.author,
            post.date,
            saved.phash
          );

          for (const sid of sceneIds) {
            insScene.run(poseId, sid);
          }
        });

        nextNum++;
        inserted++;
      } catch (err) {
        skipped++;
        console.log(`[skip-err] ${post.author} #${i + 1}: ${err.message}`);
      }
    }
  }

  // 3. Print final library stats
  const totalRow = db.prepare("SELECT COUNT(*) c FROM poses WHERE status='可用'").get();
  const byProp = db.prepare("SELECT pr.name, COUNT(*) c FROM poses p LEFT JOIN props pr ON pr.id=p.main_prop_id WHERE p.status='可用' GROUP BY pr.name ORDER BY c DESC").all();
  const monoFinal = db.prepare("SELECT COUNT(*) c FROM poses p JOIN pose_images i ON i.pose_id=p.id AND i.sort_order=0 WHERE p.status='可用' AND i.source_platform LIKE '%Monochrome%'").get();
  const xhsFinal = db.prepare("SELECT COUNT(*) c FROM poses p JOIN pose_images i ON i.pose_id=p.id AND i.sort_order=0 WHERE p.status='可用' AND i.source_platform LIKE '%小红书%'").get();

  console.log(`\n[DONE] Inserted ${inserted} Xiaohongshu color poses (skipped ${skipped})`);
  console.log(`[DONE] Total available poses: ${totalRow.c}`);
  console.log(`[DONE] Xiaohongshu poses: ${xhsFinal.c} | Monochrome B&W poses: ${monoFinal.c} (${((monoFinal.c / totalRow.c) * 100).toFixed(1)}%)`);
  console.log('[DONE] By Prop:', byProp);

  // 4. Sync Excel template
  const wbBuf = await exportWorkbookBuffer({ includeSelfUseImages: false });
  const excelPath = path.join(PROJECT_ROOT, '动作库表格模板.xlsx');
  fs.writeFileSync(excelPath, wbBuf);
  console.log(`[DONE] Synced Excel template -> ${excelPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
