import fs from 'node:fs';
import path from 'node:path';
import { config, PROJECT_ROOT, SERVER_ROOT } from '../config.js';
import { getDb, closeDb, tx } from '../db.js';
import { processImage } from '../services/imageService.js';
import { exportWorkbookBuffer } from '../services/excelService.js';
import { renderSeedPoseSvg } from './poseArtwork.js';

const SEED_IMG_DIR = path.join(SERVER_ROOT, 'seed-images');
function loadRealSeedImage(id) {
  const file = path.join(SEED_IMG_DIR, `${id}.jpg`);
  if (!fs.existsSync(file)) return null;
  let meta = {};
  const manifestPath = path.join(SEED_IMG_DIR, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))[id] || {};
    } catch {
      meta = {};
    }
  }
  return { buffer: fs.readFileSync(file), meta };
}
import {
  SEED_PROPS,
  SEED_SCENES,
  SEED_FIT_SCORES,
  SEED_POSES,
  SEED_DRAFT_WITHOUT_IMAGE,
  SEED_PROP_PRESETS,
  SEED_INBOX
} from './seedData.js';

export async function runSeed({
  reset = false,
  ignoreRealImages = process.env.SEED_IGNORE_REAL_IMAGES === '1',
  exportTemplate = !process.env.DATA_DIR && process.env.SEED_SKIP_TEMPLATE !== '1'
} = {}) {
  if (reset) {
    closeDb();
    try {
      fs.rmSync(config.dbFile, { force: true });
      fs.rmSync(`${config.dbFile}-wal`, { force: true });
      fs.rmSync(`${config.dbFile}-shm`, { force: true });
    } catch {
      const d = getDb();
      d.exec(`
        DELETE FROM feedback; DELETE FROM shoot_items; DELETE FROM shoot_sessions;
        DELETE FROM favorites; DELETE FROM prop_presets; DELETE FROM discovery_inbox;
        DELETE FROM pose_images; DELETE FROM pose_scenes; DELETE FROM poses;
        DELETE FROM fit_scores; DELETE FROM scene_elements; DELETE FROM props;
        DELETE FROM sqlite_sequence;
      `);
    }
    fs.rmSync(config.mediaDir, { recursive: true, force: true });
    fs.mkdirSync(config.mediaDir, { recursive: true });
  }

  const db = getDb();
  const existingCount = db.prepare('SELECT COUNT(*) AS n FROM poses').get().n;
  if (existingCount > 0 && !reset) {
    console.log(`数据库已有 ${existingCount} 条动作数据，跳过重复灌库（如需重置请加 --reset）。`);
    return;
  }

  // 1. 灌入字典与契合表
  tx((d) => {
    SEED_PROPS.forEach((p, idx) => {
      d.prepare(
        `INSERT INTO props (name, category, common_usages, carry_difficulty, note, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(p.name, p.category, JSON.stringify(p.usages), p.difficulty, p.note, idx);
    });

    SEED_SCENES.forEach((s, idx) => {
      d.prepare(
        `INSERT INTO scene_elements (name, synonyms, standing_tip, weight, sort_order)
         VALUES (?, ?, ?, ?, ?)`
      ).run(s.name, JSON.stringify(s.synonyms), s.tip, s.weight, idx);
    });

    const propMap = new Map(d.prepare('SELECT name, id FROM props').all().map((r) => [r.name, r.id]));
    const sceneMap = new Map(d.prepare('SELECT name, id FROM scene_elements').all().map((r) => [r.name, r.id]));

    for (const [propName, sceneName, score, reason] of SEED_FIT_SCORES) {
      const pid = propMap.get(propName);
      const sid = sceneMap.get(sceneName);
      if (pid && sid) {
        d.prepare('INSERT INTO fit_scores (prop_id, scene_element_id, score, reason) VALUES (?, ?, ?, ?)').run(pid, sid, score, reason);
      }
    }

    for (const preset of SEED_PROP_PRESETS) {
      d.prepare('INSERT INTO prop_presets (name, prop_ids) VALUES (?, ?)').run(preset.name, JSON.stringify(preset.props));
    }
  });

  const propMap = new Map(db.prepare('SELECT name, id FROM props').all().map((r) => [r.name, r.id]));
  const sceneMap = new Map(db.prepare('SELECT name, id FROM scene_elements').all().map((r) => [r.name, r.id]));

  // 2. 生成双档 WebP（仅当本地存在真实示例图 seed-images/{id}.jpg 时标 image_kind='real' 且状态为「可用」；
  //    仅有 SVG 示意插画时标 image_kind='illustration'、is_placeholder=1，入库状态一律为「草稿」，不得冒充真图进推荐）
  let realPoseCount = 0;
  let illustrationDraftCount = 0;
  for (const p of SEED_POSES) {
    const real = ignoreRealImages ? null : loadRealSeedImage(p.id);
    const isReal = Boolean(real);
    const inputBuf = isReal ? real.buffer : Buffer.from(renderSeedPoseSvg(p));
    const img = await processImage(inputBuf, { sub: 'poses', prefix: p.id.toLowerCase() });
    const imgPlatform = real?.meta?.platform || (isReal ? p.source_platform : '示意插画（待替换真图）');
    const imgSourceUrl = real?.meta?.source_url || (p.source_channel === '原创' || !isReal ? '' : `https://example.local/ref/${p.id.toLowerCase()}`);
    const imgAuthor = real?.meta?.author || (isReal ? p.author : 'Pose Studio 占位示意');
    const imageKind = isReal ? 'real' : 'illustration';
    const isPlaceholder = isReal ? 0 : 1;
    const poseStatus = isReal ? '可用' : '草稿';
    const imageType = isReal ? '原参考图' : '示意插画';
    if (isReal) realPoseCount++;
    else illustrationDraftCount++;

    tx((d) => {
      d.prepare(
        `INSERT INTO poses (
          id, name, source_channel, work_title, character_name, main_prop_id,
          prop_usage, prop_position, posture_type, body_angle, eye_direction,
          hand_detail, leg_detail, model_directive, adaptation_note,
          camera_setup, focal_length, shot_type, fit_styles, fit_outfits,
          variant_tip, variant_pose_id, difficulty, motion_type, personal_rating, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        p.id,
        p.name,
        p.source_channel,
        p.work_title,
        p.character_name,
        propMap.get(p.prop),
        p.prop_usage,
        p.prop_position,
        p.posture_type,
        p.body_angle,
        p.eye_direction,
        p.hand_detail,
        p.leg_detail,
        p.model_directive,
        p.adaptation_note,
        p.camera_setup,
        p.focal_length,
        p.shot_type,
        JSON.stringify(p.fit_styles),
        JSON.stringify(p.fit_outfits),
        p.variant_tip,
        p.variant_pose_id || null,
        p.difficulty,
        p.motion_type,
        p.personal_rating,
        poseStatus
      );

      for (const sName of p.fit_scenes || []) {
        const sid = sceneMap.get(sName);
        if (sid) d.prepare(`INSERT INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`).run(p.id, sid);
      }
      for (const sName of p.unfit_scenes || []) {
        const sid = sceneMap.get(sName);
        if (sid) d.prepare(`INSERT INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'unfit')`).run(p.id, sid);
      }

      const imgDate = real?.meta?.date || '2025-11-02';
      d.prepare(
        `INSERT INTO pose_images (
          pose_id, thumb_path, large_path, width, height, image_type, image_kind, dimension_type,
          source_platform, source_url, author, likes, collects, collected_at, is_self_use_only, is_placeholder, phash, phash_flip, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        p.id,
        img.thumb_path,
        img.large_path,
        img.width,
        img.height,
        imageType,
        imageKind,
        p.dimension_type,
        imgPlatform,
        imgSourceUrl,
        imgAuthor,
        p.likes,
        p.collects,
        imgDate,
        p.source_channel === '原创' || !isReal ? 0 : 1,
        isPlaceholder,
        img.phash,
        img.phash_flip || '',
        isReal ? 0 : 999
      );
    });

    // 若同动作附带多图连拍（如抖音拿伞 11 图中的变体连拍图），一并压制双档 WebP 写入轮播图库
    const extraFiles = real?.meta?.extras || [];
    for (let eIdx = 0; eIdx < extraFiles.length; eIdx++) {
      const extraPath = path.join(SEED_IMG_DIR, extraFiles[eIdx]);
      if (!fs.existsSync(extraPath)) continue;
      const exImg = await processImage(fs.readFileSync(extraPath), { sub: 'poses', prefix: `${p.id.toLowerCase()}_e${eIdx + 1}` });
      db.prepare(
        `INSERT INTO pose_images (
          pose_id, thumb_path, large_path, width, height, image_type, image_kind, dimension_type,
          source_platform, source_url, author, likes, collects, collected_at, is_self_use_only, is_placeholder, phash, phash_flip, sort_order
        ) VALUES (?, ?, ?, ?, ?, '多图连拍变体', 'real', ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`
      ).run(
        p.id,
        exImg.thumb_path,
        exImg.large_path,
        exImg.width,
        exImg.height,
        p.dimension_type,
        imgPlatform,
        imgSourceUrl,
        imgAuthor,
        p.likes,
        p.collects,
        real?.meta?.date || '2025-11-02',
        exImg.phash,
        exImg.phash_flip || '',
        eIdx + 1
      );
    }
  }

  // 插入无图草稿 P025（验证无图草稿隔离规则）
  db.prepare(
    `INSERT INTO poses (
      id, name, source_channel, main_prop_id, posture_type, shot_type, focal_length,
      model_directive, variant_tip, fit_styles, fit_outfits, difficulty, personal_rating, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '草稿')`
  ).run(
    SEED_DRAFT_WITHOUT_IMAGE.id,
    SEED_DRAFT_WITHOUT_IMAGE.name,
    SEED_DRAFT_WITHOUT_IMAGE.source_channel,
    propMap.get(SEED_DRAFT_WITHOUT_IMAGE.prop),
    SEED_DRAFT_WITHOUT_IMAGE.posture_type,
    SEED_DRAFT_WITHOUT_IMAGE.shot_type,
    SEED_DRAFT_WITHOUT_IMAGE.focal_length,
    SEED_DRAFT_WITHOUT_IMAGE.model_directive,
    SEED_DRAFT_WITHOUT_IMAGE.variant_tip,
    JSON.stringify(SEED_DRAFT_WITHOUT_IMAGE.fit_styles),
    JSON.stringify(SEED_DRAFT_WITHOUT_IMAGE.fit_outfits),
    SEED_DRAFT_WITHOUT_IMAGE.difficulty,
    SEED_DRAFT_WITHOUT_IMAGE.personal_rating
  );

  // 默认收藏 3 个经典姿势（含抖音拿伞、SWPA 2025、芙莉莲）+ 3 条 2024–2026 真实待审新图
  for (const favId of ['P001', 'P009', 'P023']) {
    db.prepare('INSERT OR IGNORE INTO favorites (pose_id) VALUES (?)').run(favId);
  }

  for (let i = 0; i < SEED_INBOX.length; i++) {
    const ib = SEED_INBOX[i];
    const inbKey = `INB${i + 1}`;
    const realInb = ignoreRealImages ? null : loadRealSeedImage(inbKey);
    const inbBuf = realInb
      ? realInb.buffer
      : Buffer.from(
          renderSeedPoseSvg({
            id: inbKey,
            name: ib.title,
            prop: ib.main_prop,
            posture_type: ib.posture_type,
            body_angle: '侧面45°',
            eye_direction: '看镜头',
            focal_length: '50mm',
            shot_type: '半身',
            dimension_type: ib.dimension_type,
            theme: ib.theme
          })
        );
    const img = await processImage(inbBuf, { sub: 'inbox', prefix: `seed_ibx${i + 1}` });
    const draft = {
      name: ib.title,
      main_prop: ib.main_prop,
      prop_usage: '手持配合',
      posture_type: ib.posture_type,
      body_angle: '侧面45°',
      eye_direction: '看镜头',
      model_directive: ib.model_directive,
      adaptation_note: ib.adaptation_note,
      camera_setup: '胸口平拍，保留前景层次',
      focal_length: '50mm / 85mm',
      shot_type: '半身',
      dimension_type: ib.dimension_type,
      fit_scenes: ib.fit_scenes,
      fit_styles: ib.dimension_type === '二次元' ? ['日系', '奇幻'] : ['电影感', '古风'],
      fit_outfits: ib.dimension_type === '二次元' ? ['Cosplay/幻想'] : ['汉服', '日常'],
      difficulty: 2,
      variant_tip: '同机位让模特轻轻回看镜头再抓拍一张眼神特写。'
    };
    db.prepare(
      `INSERT INTO discovery_inbox (
        source_channel, thumb_path, large_path, width, height, dimension_type,
        source_platform, work_title, character_name, metrics_json, ai_draft_json, phash, review_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '待审')`
    ).run(
      ib.source_channel,
      img.thumb_path,
      img.large_path,
      img.width,
      img.height,
      ib.dimension_type,
      ib.source_platform,
      ib.work_title,
      ib.character_name,
      JSON.stringify(ib.metrics),
      JSON.stringify(draft),
      img.phash
    );
  }

  // 3. 在项目根目录生成配套四表文件《动作库表格模板.xlsx》
  if (exportTemplate) {
    const xlsxBuf = await exportWorkbookBuffer({ excludeSelfUse: false });
    const templatePath = path.join(PROJECT_ROOT, '动作库表格模板.xlsx');
    fs.writeFileSync(templatePath, xlsxBuf);
    console.log(`📊 已同步生成四表 Excel 模板 -> ${templatePath}`);
  }

  console.log(
    `✅ 种子数据初始化完成：${realPoseCount} 条真图可用动作 + ${illustrationDraftCount} 条插画草稿（待替换真图） + 1 条无图草稿 + ${SEED_PROPS.length} 道具 + ${SEED_SCENES.length} 场景元素 + ${SEED_FIT_SCORES.length} 条契合分 + ${SEED_INBOX.length} 条待审新图`
  );
  return { realPoseCount, illustrationDraftCount, noImageDraftCount: 1 };
}

if (process.argv[1]?.endsWith('seed.js')) {
  runSeed({ reset: process.argv.includes('--reset') }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
