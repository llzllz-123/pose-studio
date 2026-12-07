# 人像拍照动作大全（Pose Studio v2.1）

> **定位**：专为**摄影师带模特外拍现场**打造的专业引导助手（响应式 Web / PWA，一套代码通吃手机现场与电脑后台）。  
> **UI 规范**：A 版浅色杂志风 + 仿小红书双列错落瀑布流（暖白底 `#FAF7F2` + 珊瑚红 `#E8554D` + 衬线体标题，户外强光高对比度，触控目标 ≥44px）。

---

## 一、 核心架构（双主板块 + 待拍清单 + 四源联网待审池）

1. **板块 1：动作大全（无需匹配环境）**
   - 顶部仿小红书双层导航：`推荐全部` | `🔥 实时爆款` | `🎬 电影大片` | `🏆 获奖人像` | `✨ 番剧主角` | `📷 原创样片`；
   - 支持直接搜**动作名 / 道具 / 电影名 / 番剧角色名**（如搜 `芙莉莲`、`卧虎藏龙`、`回眸`），配合道具胶囊与多维抽屉秒筛灵感；
   - 二次元参考图自动打上 `二次元参考` 标识，详情页配备专属 **「真人实拍还原 & 现场光影要点」**。
2. **板块 2：实景匹配（人物 × 道具 × 环境的匹配照片）**
   - 严格遵循实战不可颠倒顺序：**① 勾选今日携带道具（硬约束，空手通用动作常驻）+ 模特经验/穿搭/风格 → ② 现场拍照识别环境元素（前端 Canvas 压缩秒传，无 Key 或断网自动降级手动勾选 26 项受控词表）→ ③ 确定性规则引擎算分推荐**；
   - 杜绝大模型编造不存在的动作；每条推荐均可展开查看**原始总分（`raw_score`）与逐项算分明细**，底部支持**「一键套用前 N 个高契合姿势」**加入待拍清单。
3. **待拍清单 & 历史复盘（PWA 离线可用）**
   - Service Worker 自动缓存已浏览的 `480px / 1440px` 双档 WebP 图与当前清单，进山弱网照常逐项勾选、查看口令并现场打分（`好用 +1 / 一般 0 / 不好用 -1`）；
   - 同一「道具×场景元素」累计负向反馈时，后台自动弹出**契合分下调建议**（人工确认后生效）。
4. **发现新图快审池 & Excel 四表闭环**
   - 支持云端同步（Bangumi 番剧角色 / TMDB 电影剧照 / 获奖策展）、分享链接秒抓、手机截图上传与本地 `MediaCrawler` 批量推送；
   - 根目录自带配套文件 **`《动作库表格模板.xlsx》`**（含动作主表、道具字典、场景元素字典、道具×场景契合表），支持一键导入导出，且分享导出默认自动剔除「自用标记」参考原图，严守个人自用版权边界。

---

## 二、 本地一键启动（Windows）

双击运行根目录下的 **`start-local.bat`**，或在终端执行：

```powershell
cd C:\Users\22187\Desktop\renxiangpaizhao
npm start
```

浏览器打开：`http://127.0.0.1:3000`

如需运行自动化验收测试：

```powershell
npm test
```

---

## 三、 开启现场拍照自动识场景 & 本地批量采集工具链

### 1. 开启「现场拍环境照自动识场景」
已在项目根目录生成 [.env](file:///C:/Users/22187/Desktop/renxiangpaizhao/.env) 配置文件，你有两种方式填入 `GEMINI_API_KEY`：
- **网页端在线配置（免重启）**：打开右上角 **「库管理」**，在顶部 **「现场拍环境照自动识场景（Gemini API 配置）」** 面板直接粘贴 `GEMINI_API_KEY` 点「保存启用」，自动写入 `.env` 并立即生效；
- **直接编辑文件**：打开根目录 `.env`，在 `GEMINI_API_KEY=` 后填入你的 Key。

### 2. 本地批量扫图并一键推入「发现新图」待审池（已安装就绪）
本机已完成 **`gallery-dl`** 安装，并将开源采集器 **`MediaCrawler`** 克隆至 `tools/MediaCrawler`：
- **抓取公开获奖画廊 / 剧照站（`gallery-dl`）**：
  ```powershell
  scripts\collect_with_gallery_dl.bat "https://monoawards.com/winners-gallery/monochrome-awards-2025/professional/portrait/" 获奖
  ```
- **按缺图队列一键低频补图（推荐，进水管 B 总入口）**：
  系统会自动根据「库管理 → 缺图清单」优先级拉取中英文关键词，每词上限 9 张、低频间隔采集并自动推入快审台：
  ```powershell
  # 直接连接本地服务拉取缺图队列（默认采集小红书，可传 dy 切换抖音）
  scripts\collect_for_missing.bat xhs

  # 或使用后台「缺图清单」导出的 JSON/CSV 关键词文件
  scripts\collect_for_missing.bat xhs missing-keywords.json

  # 仅做拉取与环境预检（不真正触发爬虫）
  node scripts\collect_for_missing.mjs --dry-run
  ```
- **批量扫抖音 / 小红书高藏姿势（手工目录推送）**：
  进入 `tools\MediaCrawler` 按其 README 扫码采集图片到本地后，直接执行：
  ```powershell
  scripts\push_mediacrawler.bat "你的采集图片目录"
  ```
  脚本会自动完成 `dHash`（含镜像与拒绝黑名单）去重、本地+视觉质量关、双档 WebP 压制与自动配对，并推入 **「发现新图」快审台**！

### 3. 配置 Windows 任务计划程序（每周自动运行一次补图）
1. **前提**：先进入 `tools\MediaCrawler` 手动扫码登录一次，确保登录态已保存到 `browser_data`（个人自用、低频，不含任何绕过验证码逻辑）。
2. **命令行一键注册每周日 22:00 自动执行**（以管理员或当前用户在 PowerShell 中运行）：
   ```powershell
   schtasks /Create /SC WEEKLY /D SUN /ST 22:00 /TN "PoseStudio-CollectMissing" /TR "cmd.exe /c C:\Users\22187\Desktop\renxiangpaizhao\scripts\collect_for_missing.bat xhs" /F
   ```
3. **或在图形界面配置**：打开「任务计划程序」→ 创建基本任务 → 触发器选「每周」→ 操作选「启动程序」，程序填 `C:\Users\22187\Desktop\renxiangpaizhao\scripts\collect_for_missing.bat`，起始于填 `C:\Users\22187\Desktop\renxiangpaizhao`。
4. 若某次定时运行提示登录态失效，重新扫码刷新一次即可。

### 4. 开启云端每日定时自动同步（进水管 A）
在根目录 `.env` 中配置即可启用内置每日凌晨定时任务（默认关闭，开启后每天按缺图队列低频拉取，每源上限 30 张）：
```env
CLOUD_SYNC_ENABLED=true
CLOUD_SYNC_HOUR=3
CLOUD_SYNC_LIMIT=30
```
也可以在网页端 **「库管理 → 缺图清单 & 管线」** 随时点击 **「立即按缺图跑一次云端同步」** 手动触发。

---

## 四、 云端部署（Docker Compose + Caddy 自动 HTTPS）

仓库采用单端口一体化架构（`app` 容器内建托管前端 `web/dist` 与后端 `/api`、`caddy` 容器自动签发 HTTPS 证书反代至 `app:3000`，应用端口不直接暴露到公网，SQLite 与媒体文件持久化在 `pose_data` 卷中）。只需三步即可上线：

1. **准备 `.env` 环境变量**：
   ```bash
   cp .env.example .env
   ```
   编辑 `.env`，**务必**设置公网强口令（否则服务会按安全策略拒绝启动）：
   - `HOST=0.0.0.0`
   - `ADMIN_PASSWORD=你的强管理密码`（禁止保留 `change-me`）
   - `SITE_PASSWORD=你的全站访问口令`（单用户自用强烈建议开启，保护整站页面与接口）
   - 按需填入 `GEMINI_API_KEY`（及国内服务器中转 `GEMINI_BASE_URL`）。

2. **修改 `Caddyfile` 域名**：
   将根目录 `Caddyfile` 中的 `your-domain.example.com` 替换为已解析到本机的真实域名（仅临时用 IP 测试可改为 `:80`）。

3. **一键启动服务**：
   ```bash
   docker compose up -d --build
   ```
   启动后可通过 `docker compose ps` 与 `curl https://你的域名/api/health` 验证状态；重启或重建容器时，`/app/server/data` 卷中的数据库与图片不会丢失。




