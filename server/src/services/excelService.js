import ExcelJS from 'exceljs';
import { getDb, tx, parseJson } from '../db.js';
import { placeholderSvg, processImage } from './imageService.js';

const splitTags = (v) =>
  String(v ?? '')
    .split(/[、,，;；|/]+/)
    .map((s) => s.trim())
    .filter(Boolean);

const cellText = (cell) => {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'object') {
    if (cell.text) return String(cell.text).trim();
    if (Array.isArray(cell.richText)) return cell.richText.map((r) => r.text).join('').trim();
    if (cell.result !== undefined) return String(cell.result).trim();
  }
  return String(cell).trim();
};

/**
 * 导出全库为标准四表 Excel（动作主表 / 道具字典 / 场景元素字典 / 道具×场景契合表）。
 * 严格遵循说明书第 11 节：excludeSelfUse=true（默认）时自动剔除 is_self_use_only=1 的外部参考原图路径与链接。
 */
export async function exportWorkbookBuffer({ excludeSelfUse = true } = {}) {
  const db = getDb();
  const wb = new ExcelJS.Workbook();
  wb.creator = '人像拍照动作大全 Pose Studio';
  wb.created = new Date();

  // Sheet 1: 动作主表
  const s1 = wb.addWorksheet('动作主表');
  s1.columns = [
    { header: '动作ID', key: 'id', width: 10 },
    { header: '动作名', key: 'name', width: 22 },
    { header: '来源频道', key: 'source_channel', width: 12 },
    { header: '作品/奖项名', key: 'work_title', width: 18 },
    { header: '角色名', key: 'character_name', width: 14 },
    { header: '主道具', key: 'prop_name', width: 10 },
    { header: '道具用法', key: 'prop_usage', width: 14 },
    { header: '道具位置', key: 'prop_position', width: 20 },
    { header: '姿态类型', key: 'posture_type', width: 12 },
    { header: '身体朝向', key: 'body_angle', width: 12 },
    { header: '视线方向', key: 'eye_direction', width: 12 },
    { header: '手部位置', key: 'hand_detail', width: 22 },
    { header: '腿部/重心', key: 'leg_detail', width: 22 },
    { header: '模特指令', key: 'model_directive', width: 38 },
    { header: '真人还原要点', key: 'adaptation_note', width: 38 },
    { header: '摄影师机位', key: 'camera_setup', width: 24 },
    { header: '建议焦段', key: 'focal_length', width: 14 },
    { header: '景别', key: 'shot_type', width: 10 },
    { header: '适配场景元素', key: 'fit_scenes', width: 24 },
    { header: '不适配场景', key: 'unfit_scenes', width: 18 },
    { header: '适配风格', key: 'fit_styles', width: 18 },
    { header: '适配服装', key: 'fit_outfits', width: 18 },
    { header: '变体说明', key: 'variant_tip', width: 28 },
    { header: '关联变体ID', key: 'variant_pose_id', width: 12 },
    { header: '维度类型', key: 'dimension_type', width: 10 },
    { header: '来源平台', key: 'source_platform', width: 12 },
    { header: '参考图路径', key: 'image_ref', width: 28 },
    { header: '原帖链接', key: 'source_url', width: 28 },
    { header: '原作者', key: 'author', width: 14 },
    { header: '点赞数', key: 'likes', width: 10 },
    { header: '收藏数', key: 'collects', width: 10 },
    { header: '自用标记', key: 'self_use', width: 10 },
    { header: '难度', key: 'difficulty', width: 8 },
    { header: '动态/静态', key: 'motion_type', width: 12 },
    { header: '个人评分', key: 'personal_rating', width: 10 },
    { header: '使用次数', key: 'use_count', width: 10 },
    { header: '拍摄反馈分', key: 'feedback_score', width: 12 },
    { header: '状态', key: 'status', width: 10 }
  ];

  const poses = db
    .prepare(`SELECT p.*, pr.name AS prop_name FROM poses p JOIN props pr ON pr.id = p.main_prop_id ORDER BY p.id`)
    .all();
  const sceneRows = db
    .prepare(`SELECT ps.pose_id, ps.kind, se.name FROM pose_scenes ps JOIN scene_elements se ON se.id = ps.scene_element_id`)
    .all();
  const scMap = new Map();
  for (const r of sceneRows) {
    if (!scMap.has(r.pose_id)) scMap.set(r.pose_id, { fit: [], unfit: [] });
    scMap.get(r.pose_id)[r.kind].push(r.name);
  }
  const imgMap = new Map();
  for (const im of db.prepare('SELECT * FROM pose_images ORDER BY sort_order, id').all()) {
    if (!imgMap.has(im.pose_id)) imgMap.set(im.pose_id, im);
  }

  for (const p of poses) {
    const im = imgMap.get(p.id);
    const sc = scMap.get(p.id) || { fit: [], unfit: [] };
    const hideSelfImg = excludeSelfUse && im?.is_self_use_only;
    s1.addRow({
      id: p.id,
      name: p.name,
      source_channel: p.source_channel,
      work_title: p.work_title,
      character_name: p.character_name,
      prop_name: p.prop_name,
      prop_usage: p.prop_usage,
      prop_position: p.prop_position,
      posture_type: p.posture_type,
      body_angle: p.body_angle,
      eye_direction: p.eye_direction,
      hand_detail: p.hand_detail,
      leg_detail: p.leg_detail,
      model_directive: p.model_directive,
      adaptation_note: p.adaptation_note,
      camera_setup: p.camera_setup,
      focal_length: p.focal_length,
      shot_type: p.shot_type,
      fit_scenes: sc.fit.join('、'),
      unfit_scenes: sc.unfit.join('、'),
      fit_styles: parseJson(p.fit_styles, []).join('、'),
      fit_outfits: parseJson(p.fit_outfits, []).join('、'),
      variant_tip: p.variant_tip,
      variant_pose_id: p.variant_pose_id || '',
      dimension_type: im?.dimension_type || '三次元',
      source_platform: im?.source_platform || '原创',
      image_ref: hideSelfImg ? '[已按自用版权规则剔除原图]' : im?.large_path || '',
      source_url: hideSelfImg ? '' : im?.source_url || '',
      author: hideSelfImg ? '' : im?.author || '',
      likes: im?.likes ?? 0,
      collects: im?.collects ?? 0,
      self_use: im?.is_self_use_only ? '是' : '否',
      difficulty: p.difficulty,
      motion_type: p.motion_type,
      personal_rating: p.personal_rating,
      use_count: p.use_count,
      feedback_score: p.feedback_score,
      status: p.status
    });
  }

  // Sheet 2: 道具字典
  const s2 = wb.addWorksheet('道具字典');
  s2.columns = [
    { header: '道具名', key: 'name', width: 14 },
    { header: '类别', key: 'category', width: 12 },
    { header: '常见用法清单', key: 'usages', width: 32 },
    { header: '携带难度', key: 'carry_difficulty', width: 12 },
    { header: '备注', key: 'note', width: 28 }
  ];
  for (const r of db.prepare('SELECT * FROM props ORDER BY sort_order, id').all()) {
    s2.addRow({
      name: r.name,
      category: r.category,
      usages: parseJson(r.common_usages, []).join('、'),
      carry_difficulty: r.carry_difficulty,
      note: r.note
    });
  }

  // Sheet 3: 场景元素字典
  const s3 = wb.addWorksheet('场景元素字典');
  s3.columns = [
    { header: '场景元素', key: 'name', width: 16 },
    { header: '识别关键词/同义词', key: 'synonyms', width: 34 },
    { header: '典型站位提示', key: 'standing_tip', width: 36 },
    { header: '元素权重', key: 'weight', width: 12 }
  ];
  for (const r of db.prepare('SELECT * FROM scene_elements ORDER BY sort_order, id').all()) {
    s3.addRow({
      name: r.name,
      synonyms: parseJson(r.synonyms, []).join('、'),
      standing_tip: r.standing_tip,
      weight: r.weight
    });
  }

  // Sheet 4: 道具×场景契合表
  const s4 = wb.addWorksheet('道具×场景契合表');
  s4.columns = [
    { header: '道具', key: 'prop', width: 14 },
    { header: '场景元素', key: 'scene', width: 16 },
    { header: '契合分', key: 'score', width: 10 },
    { header: '理由', key: 'reason', width: 36 }
  ];
  const fits = db
    .prepare(
      `SELECT pr.name AS prop, se.name AS scene, f.score, f.reason FROM fit_scores f
       JOIN props pr ON pr.id = f.prop_id JOIN scene_elements se ON se.id = f.scene_element_id
       ORDER BY pr.sort_order, se.sort_order`
    )
    .all();
  for (const f of fits) s4.addRow(f);

  for (const ws of [s1, s2, s3, s4]) {
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

/**
 * 导入标准四表 Excel（兼容用户手工填写的《动作库表格模板.xlsx》）。
 * 对无本地参考图的新增动作，若勾选 generatePlaceholder=true 生成占位示意图，否则遵循硬性规则设为「草稿」。
 */
export async function importWorkbookBuffer(buffer, { generatePlaceholder = false } = {}) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const readSheet = (names) => {
    const ws = names.map((n) => wb.getWorksheet(n)).find(Boolean);
    if (!ws) return [];
    const headers = [];
    ws.getRow(1).eachCell((c, col) => {
      headers[col] = cellText(c.value);
    });
    const rows = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const obj = {};
      let nonEmpty = false;
      row.eachCell((c, col) => {
        const key = headers[col];
        if (!key) return;
        const val = cellText(c.value);
        if (val !== '') nonEmpty = true;
        obj[key] = val;
      });
      if (nonEmpty) rows.push(obj);
    });
    return rows;
  };

  const propRows = readSheet(['道具字典', 'Props']);
  const sceneRows = readSheet(['场景元素字典', 'Scenes']);
  const fitRows = readSheet(['道具×场景契合表', '道具x场景契合表', '契合表']);
  const poseRows = readSheet(['动作主表', 'Poses']);

  const stats = { props: 0, scenes: 0, fitScores: 0, poses: 0, placeholdersGenerated: 0 };
  const needPlaceholder = [];

  tx((db) => {
    for (const r of propRows) {
      const name = r['道具名'] || r['name'];
      if (!name) continue;
      db.prepare(
        `INSERT INTO props (name, category, common_usages, carry_difficulty, note)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           category = excluded.category,
           common_usages = excluded.common_usages,
           carry_difficulty = excluded.carry_difficulty,
           note = excluded.note`
      ).run(
        name,
        r['类别'] || '手持',
        JSON.stringify(splitTags(r['常见用法清单'])),
        Math.min(3, Math.max(1, Number(r['携带难度'] || 1))),
        r['备注'] || ''
      );
      stats.props++;
    }

    for (const r of sceneRows) {
      const name = r['场景元素'] || r['元素名'] || r['name'];
      if (!name) continue;
      db.prepare(
        `INSERT INTO scene_elements (name, synonyms, standing_tip, weight)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           synonyms = excluded.synonyms,
           standing_tip = excluded.standing_tip,
           weight = excluded.weight`
      ).run(
        name,
        JSON.stringify(splitTags(r['识别关键词/同义词'] || r['同义词'])),
        r['典型站位提示'] || r['站位提示'] || '',
        Number(r['元素权重'] || 1.0) || 1.0
      );
      stats.scenes++;
    }

    const propIdOf = new Map(db.prepare('SELECT name, id FROM props').all().map((x) => [x.name, x.id]));
    const sceneIdOf = new Map(db.prepare('SELECT name, id FROM scene_elements').all().map((x) => [x.name, x.id]));

    for (const r of fitRows) {
      const pid = propIdOf.get(r['道具']);
      const sid = sceneIdOf.get(r['场景元素']);
      if (!pid || !sid) continue;
      const sc = Math.min(3, Math.max(-1, Number(r['契合分'] ?? 1)));
      db.prepare(
        `INSERT INTO fit_scores (prop_id, scene_element_id, score, reason)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(prop_id, scene_element_id) DO UPDATE SET score = excluded.score, reason = excluded.reason`
      ).run(pid, sid, sc, r['理由'] || '');
      stats.fitScores++;
    }

    for (const r of poseRows) {
      const id = r['动作ID'] || r['id'];
      const name = r['动作名'] || r['name'];
      if (!id || !name) continue;
      const propName = r['主道具'] || '空手';
      let pid = propIdOf.get(propName);
      if (!pid) {
        const ins = db.prepare(`INSERT INTO props (name, category) VALUES (?, '手持')`).run(propName);
        pid = Number(ins.lastInsertRowid);
        propIdOf.set(propName, pid);
      }

      const existingRealImgCount = db
        .prepare(`SELECT COUNT(*) AS n FROM pose_images WHERE pose_id = ? AND image_kind = 'real' AND is_placeholder = 0`)
        .get(id).n;
      let status = ['草稿', '可用', '停用'].includes(r['状态']) ? r['状态'] : '草稿';
      if (existingRealImgCount === 0 && status === '可用') {
        // P0-1 硬性规则：无真实参考图（仅有插画或无图）的动作不得设为"可用"
        status = '草稿';
      }

      db.prepare(
        `INSERT INTO poses (
          id, name, source_channel, work_title, character_name, main_prop_id,
          prop_usage, prop_position, posture_type, body_angle, eye_direction,
          hand_detail, leg_detail, model_directive, adaptation_note,
          camera_setup, focal_length, shot_type, fit_styles, fit_outfits,
          variant_tip, variant_pose_id, difficulty, motion_type, personal_rating, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          source_channel = excluded.source_channel,
          work_title = excluded.work_title,
          character_name = excluded.character_name,
          main_prop_id = excluded.main_prop_id,
          prop_usage = excluded.prop_usage,
          prop_position = excluded.prop_position,
          posture_type = excluded.posture_type,
          body_angle = excluded.body_angle,
          eye_direction = excluded.eye_direction,
          hand_detail = excluded.hand_detail,
          leg_detail = excluded.leg_detail,
          model_directive = excluded.model_directive,
          adaptation_note = excluded.adaptation_note,
          camera_setup = excluded.camera_setup,
          focal_length = excluded.focal_length,
          shot_type = excluded.shot_type,
          fit_styles = excluded.fit_styles,
          fit_outfits = excluded.fit_outfits,
          variant_tip = excluded.variant_tip,
          variant_pose_id = excluded.variant_pose_id,
          difficulty = excluded.difficulty,
          motion_type = excluded.motion_type,
          personal_rating = excluded.personal_rating,
          status = excluded.status,
          updated_at = datetime('now','localtime')`
      ).run(
        id,
        name,
        r['来源频道'] || '原创',
        r['作品/奖项名'] || '',
        r['角色名'] || '',
        pid,
        r['道具用法'] || '',
        r['道具位置'] || '',
        r['姿态类型'] || '站',
        r['身体朝向'] || '',
        r['视线方向'] || '',
        r['手部位置'] || '',
        r['腿部/重心'] || '',
        r['模特指令'] || '',
        r['真人还原要点'] || '',
        r['摄影师机位'] || '',
        r['建议焦段'] || '50mm',
        r['景别'] || '半身',
        JSON.stringify(splitTags(r['适配风格'])),
        JSON.stringify(splitTags(r['适配服装'])),
        r['变体说明'] || '微调眼神或手部高度抓拍备选一张',
        r['关联变体ID'] || null,
        Math.min(3, Math.max(1, Number(r['难度'] || 1))),
        r['动态/静态'] || '静态摆拍',
        Math.min(5, Math.max(1, Number(r['个人评分'] || 4))),
        status
      );

      db.prepare('DELETE FROM pose_scenes WHERE pose_id = ?').run(id);
      for (const sName of splitTags(r['适配场景元素'])) {
        const sid = sceneIdOf.get(sName);
        if (sid) db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`).run(id, sid);
      }
      for (const sName of splitTags(r['不适配场景'])) {
        const sid = sceneIdOf.get(sName);
        if (sid) db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'unfit')`).run(id, sid);
      }

      const totalImgCount = db.prepare('SELECT COUNT(*) AS n FROM pose_images WHERE pose_id = ?').get(id).n;
      if (totalImgCount === 0 && generatePlaceholder) {
        needPlaceholder.push({
          id,
          name,
          prop: propName,
          channel: r['来源频道'] || '原创',
          posture: r['姿态类型'] || '站',
          directive: r['模特指令'] || '',
          dimension: r['维度类型'] === '二次元' ? '二次元' : '三次元',
          platform: r['来源平台'] || 'Excel导入',
          likes: Number(r['点赞数'] || 0) || 0,
          collects: Number(r['收藏数'] || 0) || 0,
          selfUse: r['自用标记'] === '否' ? 0 : 1
        });
      }
      stats.poses++;
    }
  });

  for (const item of needPlaceholder) {
    const svg = placeholderSvg(item);
    const processed = await processImage(Buffer.from(svg), { sub: 'poses', prefix: item.id.toLowerCase() });
    getDb()
      .prepare(
        `INSERT INTO pose_images (pose_id, thumb_path, large_path, width, height, image_type, image_kind, dimension_type, source_platform, likes, collects, is_self_use_only, is_placeholder, phash, phash_flip, sort_order)
         VALUES (?, ?, ?, ?, ?, '示意插画', 'illustration', ?, ?, ?, ?, ?, 1, ?, ?, 999)`
      )
      .run(
        item.id,
        processed.thumb_path,
        processed.large_path,
        processed.width,
        processed.height,
        item.dimension,
        item.platform,
        item.likes,
        item.collects,
        item.selfUse,
        processed.phash,
        processed.phash_flip || ''
      );
    stats.placeholdersGenerated++;
  }

  return stats;
}

/** 全库导出为 JSON（默认剔除自用标记参考图的外部私链与本地原图引用） */
export function exportFullJson({ excludeSelfUse = true } = {}) {
  const db = getDb();
  const images = db
    .prepare('SELECT * FROM pose_images ORDER BY pose_id, sort_order')
    .all()
    .map((im) =>
      excludeSelfUse && im.is_self_use_only
        ? { ...im, thumb_path: '', large_path: '', source_url: '', author: '', stripped_for_copyright: true }
        : im
    );
  return {
    exported_at: new Date().toISOString(),
    exclude_self_use: excludeSelfUse,
    props: db.prepare('SELECT * FROM props ORDER BY sort_order, id').all(),
    scene_elements: db.prepare('SELECT * FROM scene_elements ORDER BY sort_order, id').all(),
    fit_scores: db.prepare('SELECT * FROM fit_scores').all(),
    poses: db.prepare('SELECT * FROM poses ORDER BY id').all(),
    pose_scenes: db.prepare('SELECT * FROM pose_scenes').all(),
    pose_images: images
  };
}
