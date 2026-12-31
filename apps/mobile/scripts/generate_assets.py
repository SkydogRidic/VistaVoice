# -*- coding: utf-8 -*-
"""生成 Android 启动图标与启动页（品牌：深绿底 + 米白 V + 金色点）。

用法（需要 Pillow）：
    python apps/mobile/scripts/generate_assets.py
输出覆盖 apps/mobile/android/app/src/main/res 下的 mipmap-* 与 drawable*/splash.png。
脚本可重复执行，生成结果与仓库内已提交资源一致。
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "android" / "app" / "src" / "main" / "res"

GREEN = (40, 89, 79)
GREEN_DARK = (24, 58, 51)
CREAM = (246, 241, 228)
GOLD = (197, 164, 109)
PAPER = (246, 241, 228)

DENSITIES = {
    "mdpi": 1.0,
    "hdpi": 1.5,
    "xhdpi": 2.0,
    "xxhdpi": 3.0,
    "xxxhdpi": 4.0,
}

PORTRAIT_SPLASH = {
    "drawable-port-mdpi": (320, 480),
    "drawable-port-hdpi": (480, 800),
    "drawable-port-xhdpi": (720, 1280),
    "drawable-port-xxhdpi": (960, 1600),
    "drawable-port-xxxhdpi": (1280, 1920),
}
LANDSCAPE_SPLASH = {
    "drawable-land-mdpi": (480, 320),
    "drawable-land-hdpi": (800, 480),
    "drawable-land-xhdpi": (1280, 720),
    "drawable-land-xxhdpi": (1600, 960),
    "drawable-land-xxxhdpi": (1920, 1280),
}
GENERIC_SPLASH = {"drawable": (480, 320)}


def v_art(size: int) -> Image.Image:
    """透明底上的 V + 金色圆点（归一化坐标与旧图标保持同一视觉比例）。"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    points = [
        (0.31, 0.27), (0.385, 0.27), (0.50, 0.56), (0.615, 0.27), (0.69, 0.27),
        (0.54, 0.69), (0.46, 0.69),
    ]
    draw.polygon([(x * size, y * size) for x, y in points], fill=CREAM)
    cx, cy, radius = 0.665 * size, 0.665 * size, 0.060 * size
    draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=GOLD)
    return img


def full_icon(size: int, round_shape: bool = False) -> Image.Image:
    base = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(base)
    if round_shape:
        draw.ellipse((0, 0, size - 1, size - 1), fill=GREEN)
    else:
        radius = int(size * 0.22)
        draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=GREEN)
    base.alpha_composite(v_art(size))
    return base


def find_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in candidates:
        path = Path(candidate)
        if path.is_file():
            try:
                return ImageFont.truetype(str(path), size)
            except OSError:
                continue
    return ImageFont.load_default()


def draw_centered(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], text: str,
                  font: ImageFont.ImageFont, fill: tuple[int, int, int]) -> None:
    left, top, right, bottom = draw.textbbox((0, 0), text, font=font)
    width, height = right - left, bottom - top
    x = box[0] + (box[2] - box[0] - width) / 2 - left
    y = box[1] + (box[3] - box[1] - height) / 2 - top
    draw.text((x, y), text, font=font, fill=fill)


def splash_image(width: int, height: int) -> Image.Image:
    img = Image.new("RGB", (width, height), PAPER)
    draw = ImageDraw.Draw(img)
    unit = min(width, height)
    icon_size = int(unit * 0.30)
    icon = full_icon(icon_size, round_shape=False)
    center_x = width / 2
    icon_top = int(height * 0.30)
    img.paste(icon, (int(center_x - icon_size / 2), icon_top), icon)

    title_font = find_font([
        "C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ], max(18, int(unit * 0.085)))
    tag_font = find_font([
        "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/simhei.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ], max(10, int(unit * 0.034)))
    title_y = icon_top + icon_size + int(unit * 0.05)
    draw_centered(draw, (0, title_y, width, title_y + int(unit * 0.11)), "VistaVoice", title_font, GREEN_DARK)
    tag_y = title_y + int(unit * 0.115)
    draw_centered(draw, (0, tag_y, width, tag_y + int(unit * 0.05)), "景区 AI 数字人导游", tag_font, GREEN)
    return img


def main() -> int:
    # 自适应图标前景（透明底，内容位于安全区内）
    for density, factor in DENSITIES.items():
        folder = RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        for name, size in (
            ("ic_launcher.png", 48),
            ("ic_launcher_round.png", 48),
            ("ic_launcher_foreground.png", 108),
        ):
            px = int(round(size * factor))
            if name == "ic_launcher_foreground.png":
                icon = v_art(px)
            elif name == "ic_launcher_round.png":
                icon = full_icon(px, round_shape=True)
            else:
                icon = full_icon(px, round_shape=False)
            icon.save(folder / name)

    for folder, (width, height) in {**PORTRAIT_SPLASH, **LANDSCAPE_SPLASH, **GENERIC_SPLASH}.items():
        target = RES / folder
        target.mkdir(parents=True, exist_ok=True)
        splash_image(width, height).save(target / "splash.png")

    # Android 12+ SplashScreen API 的图标：必须是带绿色底的完整 logo。
    # 若直接使用透明的 ic_launcher_foreground，米白色 V 会落在米白启动页底色上而看不见。
    logo_canvas = 512
    logo = Image.new("RGBA", (logo_canvas, logo_canvas), (0, 0, 0, 0))
    mark = full_icon(360, round_shape=False)
    logo.alpha_composite(mark, ((logo_canvas - 360) // 2, (logo_canvas - 360) // 2))
    nodpi = RES / "drawable-nodpi"
    nodpi.mkdir(parents=True, exist_ok=True)
    logo.save(nodpi / "splash_logo.png")

    print(f"图标与启动页已生成到 {RES}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
