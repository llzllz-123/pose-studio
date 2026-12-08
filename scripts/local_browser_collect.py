#!/usr/bin/env python3
"""
进水管 B 轻量本地采集助手（替代已停更的 MediaCrawler）

合规护栏：
- 打开正常可见浏览器窗口（headless=False），使用用户本人扫码登录态与持久化本地配置目录；
- 不包含任何绕过登录墙、验证码或反爬检测的逻辑——若出现登录或校验，暂停等待用户自行在浏览器窗口中处理；
- 单次单关键词最多保存 9 张图，仅用于个人摄影动作参考自用，自动记录来源平台与原帖链接。
"""
import argparse
import json
import os
import sys
import time
from pathlib import Path
from urllib.parse import quote

import requests
from playwright.sync_api import sync_playwright

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def extract_cards(page, platform: str, max_items: int, min_likes: int = 1000):
    if platform == "dy":
        js = """([limit, minLikes]) => {
          const out = [];
          const seen = new Set();
          const links = Array.from(document.querySelectorAll('a[href*="/video/"], a[href*="/note/"]'));
          for (const a of links) {
            if (out.length >= limit) break;
            const img = a.querySelector('img');
            if (!img) continue;
            const src = img.currentSrc || img.src || '';
            if (!src || !src.startsWith('http') || seen.has(src)) continue;
            const txt = (a.innerText || '');
            const m = txt.match(/(\\d+(?:\\.\\d+)?)\\s*(万|w|k|千)?/i);
            let likes = 0;
            if (m) {
              const num = parseFloat(m[1]) || 0;
              const u = (m[2] || '').toLowerCase();
              likes = (u === '万' || u === 'w') ? Math.round(num * 10000) : (u === 'k' || u === '千') ? Math.round(num * 1000) : Math.round(num);
            }
            if (minLikes > 0 && likes < minLikes) continue;
            seen.add(src);
            const href = a.href || 'https://www.douyin.com/';
            const title = (img.alt || txt || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
            out.push({ imgUrl: src, sourceUrl: href, title, author: '', likes, collects: 0 });
          }
          return out;
        }"""
    else:
        js = """([limit, minLikes]) => {
          const out = [];
          const seen = new Set();
          const cards = Array.from(document.querySelectorAll('section.note-item, [class*="note-item"], a[href*="/explore/"], a[href*="/search_result/"]'));
          for (const el of cards) {
            if (out.length >= limit) break;
            const img = el.tagName === 'IMG' ? el : el.querySelector('img');
            if (!img) continue;
            const rect = img.getBoundingClientRect();
            if (rect.width < 100 || rect.height < 100) continue;
            const src = img.currentSrc || img.src || '';
            if (!src || !src.startsWith('http') || seen.has(src)) continue;
            const likeEl = el.querySelector('.like-wrapper .count, .count');
            const rawLike = ((likeEl && likeEl.textContent) || '0').trim().replace(/\\+$/, '');
            let likes = 0;
            if (/万|w/i.test(rawLike)) {
              likes = Math.round(parseFloat(rawLike) * 10000) || 0;
            } else if (/千|k/i.test(rawLike)) {
              likes = Math.round(parseFloat(rawLike) * 1000) || 0;
            } else {
              likes = parseInt(rawLike.replace(/[^0-9]/g, ''), 10) || 0;
            }
            if (minLikes > 0 && likes < minLikes) continue;
            seen.add(src);
            const a = el.tagName === 'A' ? el : el.querySelector('a[href*="/explore/"], a[href]');
            const href = a && a.href ? a.href : window.location.href;
            const titleEl = el.querySelector('.title, .footer .title, span');
            const authorEl = el.querySelector('.author .name, .name');
            const title = ((titleEl && titleEl.textContent) || img.alt || '').trim().slice(0, 40);
            const author = ((authorEl && authorEl.textContent) || '').trim().slice(0, 24);
            out.push({ imgUrl: src, sourceUrl: href, title, author, likes, collects: 0 });
          }
          return out;
        }"""
    return page.evaluate(js, [max_items, min_likes])


def fetch_post_detail_xhs(context, card, max_set_imgs: int = 12):
    """打开小红书单帖详情页提取整套多图 + 原帖正文内容（不绕验证，失败则回退封面）"""
    src_url = card.get("sourceUrl") or ""
    if not src_url or "xiaohongshu.com" not in src_url:
        return [card["imgUrl"]], ""
    detail_page = context.new_page()
    try:
        detail_page.goto(src_url, wait_until="domcontentloaded", timeout=20000)
        time.sleep(2.2)
        data = detail_page.evaluate(
            """(limit) => {
              const imgs = [];
              const seen = new Set();
              const sel = '.swiper-slide:not(.swiper-slide-duplicate) img, .note-slider-img img, .media-container img';
              for (const im of document.querySelectorAll(sel)) {
                const u = im.currentSrc || im.src || '';
                if (!u || !u.startsWith('http') || u.includes('avatar') || seen.has(u)) continue;
                seen.add(u);
                imgs.push(u);
                if (imgs.length >= limit) break;
              }
              const descEl = document.querySelector('#detail-desc, .desc, .note-text, [class*="note-content"]');
              const content = (descEl && descEl.innerText ? descEl.innerText : '').trim().slice(0, 1200);
              return { imgs, content };
            }""",
            max_set_imgs,
        )
        imgs = data.get("imgs") or [card["imgUrl"]]
        return imgs, data.get("content") or ""
    except Exception:
        return [card["imgUrl"]], ""
    finally:
        detail_page.close()


def download_cards(cards, out_dir: Path, platform: str, pose_id: str, prop_name: str, referer: str, context=None):
    out_dir.mkdir(parents=True, exist_ok=True)
    platform_name = "抖音" if platform == "dy" else "小红书"
    metadata = []
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        "Referer": referer,
    }
    for idx, c in enumerate(cards, start=1):
        img_urls = [c["imgUrl"]]
        note_content = ""
        if platform == "xhs" and context is not None:
            img_urls, note_content = fetch_post_detail_xhs(context, c, max_set_imgs=12)
        group_id = f"{pose_id}_post_{idx}"
        for sub_idx, u in enumerate(img_urls, start=1):
            try:
                resp = requests.get(u, headers=headers, timeout=15)
                if resp.status_code != 200 or len(resp.content) < 8000:
                    continue
                ct = resp.headers.get("content-type", "")
                ext = ".webp" if "webp" in ct else ".png" if "png" in ct else ".jpg"
                fname = f"{pose_id}_{idx}_{sub_idx}{ext}"
                (out_dir / fname).write_bytes(resp.content)
                metadata.append(
                    {
                        "filename": fname,
                        "source_channel": "爆款",
                        "source_platform": platform_name,
                        "title": c.get("title") or f"{platform_name}人像姿势参考",
                        "source_url": c.get("sourceUrl") or referer,
                        "raw_image_url": u,
                        "author": c.get("author") or "",
                        "likes": int(c.get("likes") or 0),
                        "collects": int(c.get("collects") or 0),
                        "main_prop": prop_name or "",
                        "note_content": note_content,
                        "post_group_id": group_id,
                        "group_as_set": True,
                    }
                )
            except Exception:
                continue

    if metadata:
        (out_dir / "metadata.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    return len(metadata)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--platform", choices=["xhs", "dy"], default="xhs")
    parser.add_argument("--keyword", required=True)
    parser.add_argument("--pose-id", default="MISSING")
    parser.add_argument("--prop-name", default="")
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--max-items", type=int, default=9)
    parser.add_argument("--min-likes", type=int, default=1000, help="小红书/抖音最低点赞数门槛（默认 1000+）")
    parser.add_argument("--wait-sec", type=int, default=240, help="等待用户扫码登录并展示结果的最长秒数")
    args = parser.parse_args()

    max_items = max(1, min(9, args.max_items))
    profile_dir = PROJECT_ROOT / "tools" / f"browser_profile_{args.platform}"
    profile_dir.mkdir(parents=True, exist_ok=True)

    if args.platform == "dy":
        search_url = f"https://www.douyin.com/search/{quote(args.keyword)}?type=general"
        referer = "https://www.douyin.com/"
    else:
        search_url = f"https://www.xiaohongshu.com/search_result?keyword={quote(args.keyword)}&source=web_search_result_notes"
        referer = "https://www.xiaohongshu.com/"

    print(f"[本地可见浏览器] 正在打开 {'抖音' if args.platform == 'dy' else '小红书'} 搜索页：{args.keyword}", flush=True)
    print(f"[扫码提示] 如浏览器弹出登录二维码或安全确认，请直接在窗口内用手机扫码完成登录（最长等待 {args.wait_sec} 秒）...", flush=True)

    with sync_playwright() as p:
        # 优先尝试本机已安装的 Edge/Chrome，确保在前台弹出可见窗口
        launch_kwargs = dict(
            user_data_dir=str(profile_dir),
            headless=False,
            viewport={"width": 1280, "height": 860},
            args=["--window-position=120,60", "--window-size=1320,920"],
        )
        context = None
        used_channel = None
        for ch in ["msedge", "chrome", None]:
            try:
                kw = {**launch_kwargs, **({"channel": ch} if ch else {})}
                context = p.chromium.launch_persistent_context(**kw)
                used_channel = ch or "chromium"
                break
            except Exception as exc:
                print(f"[尝试启动 {ch or 'chromium'} 失败] {exc}", flush=True)
                continue
        if context is None:
            print("❌ 无法启动本地浏览器（请安装 Edge/Chrome 或运行 playwright install chromium）", file=sys.stderr)
            sys.exit(1)

        print(f"✅ 浏览器窗口已启动（引擎: {used_channel}），正在载入页面...", flush=True)
        try:
            page = context.pages[0] if context.pages else context.new_page()
            try:
                page.bring_to_front()
            except Exception:
                pass
            page.goto(search_url, wait_until="domcontentloaded", timeout=30000)
            try:
                page.bring_to_front()
            except Exception:
                pass
            print("✅ 页面已打开！请在弹出的浏览器窗口中扫码登录小红书/抖音...", flush=True)

            deadline = time.time() + args.wait_sec
            cards = []
            last_log = 0
            while time.time() < deadline:
                if page.is_closed():
                    print("⚠️  浏览器窗口已关闭。", flush=True)
                    sys.exit(2)
                try:
                    cards = extract_cards(page, args.platform, max_items, args.min_likes)
                except Exception:
                    cards = []
                # 只检查真正可见的登录弹窗（避免误判页面隐藏 DOM 节点）
                has_login_modal = False
                try:
                    has_login_modal = page.evaluate(
                        """() => {
                          const nodes = Array.from(document.querySelectorAll('.login-modal, .qrcode-img, [class*="login-container"], [class*="login-dialog"], [class*="qrcode"]'));
                          return nodes.some((n) => {
                            const r = n.getBoundingClientRect();
                            return r.width > 80 && r.height > 80;
                          });
                        }"""
                    )
                except Exception:
                    pass

                if time.time() - last_log >= 10:
                    print(f"[状态] 检测到卡片 {len(cards)} 张 | 可见登录弹窗: {has_login_modal}", flush=True)
                    last_log = time.time()

                if len(cards) >= min(3, max_items) and not has_login_modal:
                    time.sleep(3)
                    cards = extract_cards(page, args.platform, max_items, args.min_likes)
                    break
                time.sleep(2)

            if not cards:
                print("⚠️  等待超时且未检测到已登录的搜索结果卡片（请确认已扫码登录后重试）。", flush=True)
                sys.exit(2)

            saved = download_cards(cards, Path(args.out_dir), args.platform, args.pose_id, args.prop_name, referer, context=context)
            print(f"✅ 已保存 {saved} 张高质量候选图到 {args.out_dir}", flush=True)
        finally:
            context.close()


if __name__ == "__main__":
    main()
