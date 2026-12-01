#!/usr/bin/env python3
"""Patefona official branding pack generator (YouTube banner, avatar, video watermark, wordmark, OG).
Palette & typography unified with patefona.com (app/site/style.css) and Patefona TV (app/tv/README.md).
Uses rsvg-convert + ImageMagick (magick).
"""
import html
import os
import subprocess
from pathlib import Path

OUT = str(Path(__file__).resolve().parent)
for d in ("svg", "tmp"):
    os.makedirs(f"{OUT}/{d}", exist_ok=True)

# Verified AAA/AA palette tokens (from app/site/style.css)
INK = "#1C1A17"        # Studio ebonite / shellac
PAPER = "#EFE5CF"      # Archival paper (13.87:1 on INK)
PAPER_MUTED = "#C8BDA8"  # Secondary ink on dark (9.34:1 on INK)
OCHRE = "#D8A23A"      # Brass / ochre accent (7.56:1 on INK)
BRICK = "#9A2E24"      # Deep brick label (6.01:1 with PAPER)
TEAL = "#2F5D58"       # Archival teal
PHOSPHOR = "#F0F5F7"   # Broadcast white (from tv-idents)

SERIF = "PT Serif"
SANS = "PT Sans Narrow"

# Variant A draftsman P / [Compass-A] corner-bug paths
# Native coordinate box: 0..2120 x 0..1040 (aspect ~2.038:1)
PA_BRACKETS = (
    "M 44 190 L 44 44 L 210 44 "
    "M 1910 44 L 2076 44 L 2076 190 "
    "M 44 850 L 44 996 L 210 996 "
    "M 1910 996 L 2076 996 L 2076 850"
)

PA_P_PATH = (
    "M 140 84 L 500 84 A 238 238 0 0 1 500 560 L 252 560 L 252 873 L 140 916 "
    "L 140 560 L 92 560 L 92 476 L 140 476 Z "
    "M 196 112 A 28 28 0 1 0 196.1 112 Z "
    "M 252 180 L 252 464 L 488 464 A 142 142 0 0 0 488 180 Z"
)

PA_SLASH_POINTS = "1098,118 1192,118 936,922 842,922"

PA_COMPASS_A_BODY = (
    "M500 70.8 A148 148 0 1 1 499.9 70.8 Z "
    "M500 166.8 A52 52 0 1 0 500.1 166.8 Z "
    "M412 320 L84 916 L217.3 872.9 L500 359.2 L782.7 872.9 L916.0 916 L588.0 320 L500 348.8 Z"
)
PA_COMPASS_A_ARC = "M242 648 Q330 694 408 682 L500 770 L592 682 Q670 694 758 648"


def pa_mark(x, y, scale, fg=PAPER, bracket_color=None, show_brackets=True, slash_color=None):
    """Render the exact approved P / [Compass-A] draftsman monogram at (x, y) with given scale."""
    sc = slash_color or fg
    bc = bracket_color or fg
    parts = [f'<g transform="translate({x:.2f}, {y:.2f}) scale({scale:.5f})">']
    if show_brackets:
        parts.append(
            f'<path fill="none" stroke="{bc}" stroke-width="38" opacity="0.78" d="{PA_BRACKETS}"/>'
        )
    parts.append(
        f'<g transform="translate(80, 22)">'
        f'<path fill="{fg}" fill-rule="evenodd" d="{PA_P_PATH}"/>'
        f'</g>'
    )
    parts.append(f'<polygon fill="{sc}" points="{PA_SLASH_POINTS}"/>')
    parts.append(
        f'<g transform="translate(1070, 22)">'
        f'<path fill="{fg}" fill-rule="evenodd" d="{PA_COMPASS_A_BODY}"/>'
        f'<path fill="none" stroke="{fg}" stroke-width="96" stroke-linecap="butt" '
        f'stroke-linejoin="miter" stroke-miterlimit="6" d="{PA_COMPASS_A_ARC}"/>'
        f'</g>'
    )
    parts.append("</g>")
    return "".join(parts)


def record(cx, cy, r, label_color, label_ratio=0.33, groove_opacity=0.11, spindle=True, rim_ring=None):
    """Render a 78 RPM shellac gramophone record."""
    s = [f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{INK}"/>']
    # Subtle outer bevel highlight
    s.append(f'<circle cx="{cx}" cy="{cy}" r="{r-2}" fill="none" stroke="{PAPER}" stroke-opacity="0.16" stroke-width="2"/>')
    # Concentric grooves
    k = r * (label_ratio + 0.05)
    step = r * 0.042
    while k < r * 0.96:
        s.append(
            f'<circle cx="{cx}" cy="{cy}" r="{k:.1f}" fill="none" '
            f'stroke="{PAPER}" stroke-opacity="{groove_opacity}" stroke-width="1.8"/>'
        )
        k += step
    # Run-out groove slightly brighter
    s.append(
        f'<circle cx="{cx}" cy="{cy}" r="{r*(label_ratio+0.025):.1f}" fill="none" '
        f'stroke="{PAPER}" stroke-opacity="0.18" stroke-width="2"/>'
    )
    # Center label
    lr = r * label_ratio
    s.append(f'<circle cx="{cx}" cy="{cy}" r="{lr:.1f}" fill="{label_color}"/>')
    if rim_ring:
        s.append(
            f'<circle cx="{cx}" cy="{cy}" r="{lr-8:.1f}" fill="none" '
            f'stroke="{rim_ring}" stroke-opacity="0.85" stroke-width="3.5"/>'
        )
    if spindle:
        s.append(f'<circle cx="{cx}" cy="{cy}" r="{r*0.035:.1f}" fill="{INK}"/>')
    return "".join(s)


def render(svg_str, svg_path, png_path, w, h):
    with open(svg_path, "w") as f:
        f.write(svg_str)
    subprocess.run(["rsvg-convert", "-w", str(w), "-h", str(h), "-o", png_path, svg_path], check=True)


def make_avatar(png_path, svg_path, label_color, mark_fg, rim_ring, slash_color=None):
    W = 800
    # Center label r=228 (57% of diameter) -> unmistakably legible even at 36px circular YouTube avatar!
    label_ratio = 0.585
    # Fit P/[Compass-A] (2120x1040) cleanly inside r=228 circle (chord width ~360px at +-90px height)
    scale = 0.162
    mw, mh = 2120 * scale, 1040 * scale
    mx = (W - mw) / 2.0
    my = (W - mh) / 2.0
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{W}" viewBox="0 0 {W} {W}">'
        f'<rect width="{W}" height="{W}" fill="{INK}"/>'
        + record(400, 400, 392, label_color, label_ratio=label_ratio, groove_opacity=0.14, spindle=False, rim_ring=rim_ring)
        + pa_mark(mx, my, scale, fg=mark_fg, bracket_color=rim_ring, show_brackets=False, slash_color=slash_color or mark_fg)
        + "</svg>"
    )
    render(svg, svg_path, png_path, W, W)


def make_banner(png_path, svg_path):
    """YouTube Channel Banner 2560x1440.
    Safe zone (all devices/mobile): x=507..2053 (w=1546), y=508..931 (h=423).
    Desktop strip: x=0..2560, y=508..931.
    TV full canvas: 2560x1440.
    """
    W, H = 2560, 1440
    # Stamp inside safe zone to the left of PATEFONA wordmark
    stamp_scale = 0.128  # 271.4 x 133.1 px
    stamp_w = 2120 * stamp_scale
    stamp_h = 1040 * stamp_scale
    # Horizontal lockup layout centered around x=1280 inside safe zone x=507..2053:
    # Measured: stamp=271px + gap=40px + divider=3px + gap=44px + PATEFONA(146px, ls=10)~842px => total ~1200px
    # Centered on x=1280 => x0 = 1280 - 600 = 680 .. 1880
    lockup_x0 = 668
    stamp_y = 638
    div_x = lockup_x0 + stamp_w + 38
    word_x = div_x + 44
    word_y = 753

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
        f'<rect width="{W}" height="{H}" fill="{INK}"/>'
        # Top & bottom archival bands (visible on TV)
        f'<rect x="0" y="0" width="{W}" height="22" fill="{OCHRE}"/>'
        f'<rect x="0" y="{H-22}" width="{W}" height="22" fill="{BRICK}"/>'
        # Subtle broadcast framing lines along the desktop strip top & bottom edges (outside mobile text)
        f'<line x1="0" y1="510" x2="{W}" y2="510" stroke="{PAPER}" stroke-opacity="0.10" stroke-width="2"/>'
        f'<line x1="0" y1="930" x2="{W}" y2="930" stroke="{PAPER}" stroke-opacity="0.10" stroke-width="2"/>'
        # Left & right desktop-wing shellac records (visible on Desktop & TV, zero overlap with 1546x423 safe zone!)
        + record(60, 720, 440, BRICK, label_ratio=0.34, groove_opacity=0.12, spindle=True, rim_ring=OCHRE)
        + record(2500, 720, 440, TEAL, label_ratio=0.34, groove_opacity=0.12, spindle=True, rim_ring=OCHRE)
        # Subtle registration corner ticks marking the archival studio frame inside the safe zone
        + f'<path fill="none" stroke="{OCHRE}" stroke-opacity="0.45" stroke-width="3" '
        f'd="M 555 572 L 555 544 L 585 544 M 1975 544 L 2005 544 L 2005 572 '
        f'M 555 868 L 555 896 L 585 896 M 1975 896 L 2005 896 L 2005 868"/>'
        # Top kicker (priority 2)
        f'<text x="1280" y="598" text-anchor="middle" font-family="{SANS}" font-weight="bold" '
        f'font-size="32" letter-spacing="8" fill="{PAPER_MUTED}">'
        f'РАДИО 24/7  ·  НЕМОЕ КИНО  ·  САУНДТРЕКИ КНИГ</text>'
        # Signature move: approved P / [Compass-A] draftsman stamp
        + pa_mark(lockup_x0, stamp_y, stamp_scale, fg=PAPER, bracket_color=OCHRE, show_brackets=True, slash_color=OCHRE)
        # Vertical hairline divider
        + f'<line x1="{div_x:.0f}" y1="{stamp_y+12}" x2="{div_x:.0f}" y2="{stamp_y+stamp_h-12:.0f}" '
        f'stroke="{OCHRE}" stroke-opacity="0.75" stroke-width="3"/>'
        # Primary wordmark (priority 1, highest contrast 13.87:1 AAA)
        f'<text x="{word_x:.0f}" y="{word_y}" font-family="{SERIF}" font-weight="bold" '
        f'font-size="146" letter-spacing="10" fill="{PAPER}">PATEFONA</text>'
        # Hairline rule
        f'<rect x="668" y="796" width="1224" height="3" fill="{OCHRE}" fill-opacity="0.80"/>'
        # Bottom proof line (priority 3)
        f'<text x="1280" y="856" text-anchor="middle" font-family="{SANS}" font-weight="normal" '
        f'font-size="38" letter-spacing="3.5" fill="{OCHRE}">'
        f'ПАТЕФОНА  ·  МУЗЫКА, КОТОРАЯ ЗВУЧИТ В КНИГАХ  ·  PATEFONA.COM</text>'
        "</svg>"
    )
    render(svg, svg_path, png_path, W, H)


def make_watermarks():
    """YouTube Video Branding Watermark (150x150 PNG, <= 1 MB).
    Generates two variants:
      1. watermark-150.png: matte translucent ebonite square badge + crisp phosphor P/[Compass-A]
      2. watermark-150-clean.png: pure transparent background + phosphor P/[Compass-A] with subtle dark halo
    """
    W = 150
    # Variant 1: translucent matte badge (survives bright snow/sky AND dark film frames)
    scale = 0.058  # 123 x 60 px inside 150x150
    mw, mh = 2120 * scale, 1040 * scale
    mx, my = (W - mw) / 2.0, (W - mh) / 2.0
    svg_badge = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{W}" viewBox="0 0 {W} {W}">'
        f'<rect x="4" y="34" width="142" height="82" rx="6" fill="{INK}" fill-opacity="0.78" '
        f'stroke="{PAPER}" stroke-opacity="0.40" stroke-width="1.5"/>'
        + pa_mark(mx, my, scale, fg=PHOSPHOR, bracket_color=OCHRE, show_brackets=True, slash_color=OCHRE)
        + "</svg>"
    )
    render(svg_badge, f"{OUT}/svg/watermark-badge.svg", f"{OUT}/watermark-150.png", W, W)

    # Variant 2: pure transparent CRT corner-bug style with subtle dark outline halo
    scale2 = 0.066  # 140 x 68.6 px
    mw2, mh2 = 2120 * scale2, 1040 * scale2
    mx2, my2 = (W - mw2) / 2.0, (W - mh2) / 2.0
    svg_clean = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{W}" viewBox="0 0 {W} {W}">'
        f'<defs><filter id="h" x="-20%" y="-20%" width="140%" height="140%">'
        f'<feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-color="#000000" flood-opacity="0.88"/>'
        f'</filter></defs>'
        f'<g filter="url(#h)">'
        + pa_mark(mx2, my2, scale2, fg=PHOSPHOR, bracket_color=PHOSPHOR, show_brackets=True, slash_color=PHOSPHOR)
        + "</g></svg>"
    )
    render(svg_clean, f"{OUT}/svg/watermark-clean.svg", f"{OUT}/watermark-150-clean.png", W, W)


def make_wordmark_and_og():
    # Wordmark 1600x400 on archival paper
    W, H = 1600, 400
    s = 0.145
    svg_wm = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
        f'<rect width="{W}" height="{H}" fill="{PAPER}"/>'
        + pa_mark(80, 124, s, fg=INK, bracket_color=BRICK, show_brackets=True, slash_color=BRICK)
        + f'<line x1="425" y1="130" x2="425" y2="272" stroke="{BRICK}" stroke-width="3"/>'
        f'<text x="468" y="232" font-family="{SERIF}" font-weight="bold" font-size="136" letter-spacing="8" fill="{INK}">PATEFONA</text>'
        f'<text x="472" y="294" font-family="{SANS}" font-weight="bold" font-size="38" letter-spacing="5" fill="{BRICK}">'
        f'ПАТЕФОНА  ·  РАДИО, НЕМОЕ КИНО И САУНДТРЕКИ КНИГ</text>'
        "</svg>"
    )
    render(svg_wm, f"{OUT}/svg/wordmark.svg", f"{OUT}/wordmark-1600x400.png", W, H)

    # Social / OpenGraph card 1200x630
    OW, OH = 1200, 630
    os_scale = 0.105
    svg_og = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{OW}" height="{OH}" viewBox="0 0 {OW} {OH}">'
        f'<rect width="{OW}" height="{OH}" fill="{INK}"/>'
        f'<rect x="0" y="0" width="{OW}" height="14" fill="{OCHRE}"/>'
        f'<rect x="0" y="{OH-14}" width="{OW}" height="14" fill="{BRICK}"/>'
        + record(1130, 560, 290, BRICK, label_ratio=0.35, groove_opacity=0.12, spindle=True, rim_ring=OCHRE)
        + pa_mark(84, 148, os_scale, fg=PAPER, bracket_color=OCHRE, show_brackets=True, slash_color=OCHRE)
        + f'<text x="84" y="378" font-family="{SERIF}" font-weight="bold" font-size="112" letter-spacing="8" fill="{PAPER}">PATEFONA</text>'
        f'<rect x="84" y="406" width="680" height="3" fill="{OCHRE}"/>'
        f'<text x="84" y="460" font-family="{SANS}" font-size="36" letter-spacing="2.5" fill="{OCHRE}">'
        f'Патефона — радио 24/7, немое кино и музыка из книг</text>'
        f'<text x="84" y="540" font-family="{SANS}" font-weight="bold" font-size="28" letter-spacing="6" fill="{PAPER_MUTED}">'
        f'PATEFONA.COM</text>'
        "</svg>"
    )
    render(svg_og, f"{OUT}/svg/og-1200x630.svg", f"{OUT}/og-1200x630.png", OW, OH)


def make_preview_sheets():
    """Create a verification preview sheet (desktop crop, mobile safe-zone crop, circular avatars, watermarks, grayscale)."""
    # Desktop crop: 2560x423 at +0+508 -> scale to 1280x212
    subprocess.run([
        "magick", f"{OUT}/banner-2560x1440.png", "-crop", "2560x423+0+508", "+repage",
        "-resize", "1280x212!", f"{OUT}/tmp/banner-desktop.png"
    ], check=True)
    # Mobile crop: 1546x423 at +507+508 -> scale to 773x212
    subprocess.run([
        "magick", f"{OUT}/banner-2560x1440.png", "-crop", "1546x423+507+508", "+repage",
        "-resize", "773x212!", f"{OUT}/tmp/banner-mobile.png"
    ], check=True)
    # Full TV preview scaled to 640x360
    subprocess.run([
        "magick", f"{OUT}/banner-2560x1440.png", "-resize", "640x360!", f"{OUT}/tmp/banner-tv.png"
    ], check=True)

    # Circular avatar previews (200px + 48px) for brick & ochre
    for name in ("avatar-800", "avatar-800-ochre"):
        subprocess.run([
            "magick", f"{OUT}/{name}.png", "-resize", "200x200!",
            "(", "+clone", "-alpha", "extract", "-draw", "fill black rectangle 0,0 200,200 fill white circle 100,100 100,0", ")",
            "-alpha", "off", "-compose", "CopyOpacity", "-composite",
            f"{OUT}/tmp/{name}-circ200.png"
        ], check=True)
        subprocess.run([
            "magick", f"{OUT}/tmp/{name}-circ200.png", "-resize", "48x48!",
            f"{OUT}/tmp/{name}-circ48.png"
        ], check=True)

    # Composite a clean inspection sheet using ImageMagick
    subprocess.run([
        "magick", "-size", "1380x1120", "xc:#12110F",
        "-fill", "#C8BDA8", "-font", "/System/Library/Fonts/Helvetica.ttc", "-pointsize", "18",
        "-annotate", "+40+34", "1. YOUTUBE DESKTOP CROP (2560x423)",
        f"{OUT}/tmp/banner-desktop.png", "-geometry", "+40+46", "-composite",
        "-annotate", "+40+292", "2. MOBILE SAFE ZONE (1546x423)",
        f"{OUT}/tmp/banner-mobile.png", "-geometry", "+40+304", "-composite",
        "-annotate", "+850+292", "3. AVATARS (BRICK PRIMARY vs OCHRE ALT, 200px + 48px)",
        f"{OUT}/tmp/avatar-800-circ200.png", "-geometry", "+850+314", "-composite",
        f"{OUT}/tmp/avatar-800-circ48.png", "-geometry", "+1064+356", "-composite",
        f"{OUT}/tmp/avatar-800-ochre-circ200.png", "-geometry", "+1130+314", "-composite",
        f"{OUT}/tmp/avatar-800-ochre-circ48.png", "-geometry", "+1064+426", "-composite",
        "-annotate", "+40+552", "4. SMART TV FULL CANVAS (2560x1440)",
        f"{OUT}/tmp/banner-tv.png", "-geometry", "+40+564", "-composite",
        "-annotate", "+720+552", "5. WATERMARKS (150x150 ON DARK & BRIGHT FRAMES)",
        "-fill", "#1A1D20", "-draw", "rectangle 720,564 1036,734",
        "-fill", "#D8D6CE", "-draw", "rectangle 1048,564 1364,734",
        f"{OUT}/watermark-150.png", "-geometry", "+728+574", "-composite",
        f"{OUT}/watermark-150-clean.png", "-geometry", "+882+574", "-composite",
        f"{OUT}/watermark-150.png", "-geometry", "+1056+574", "-composite",
        f"{OUT}/watermark-150-clean.png", "-geometry", "+1210+574", "-composite",
        "-annotate", "+720+774", "6. OG / SOCIAL CARD (1200x630)",
        "(", f"{OUT}/og-1200x630.png", "-resize", "600x315!", ")", "-geometry", "+720+786", "-composite",
        f"{OUT}/preview-sheet.png"
    ], check=True)

    # Grayscale test (elite-ui test #2)
    subprocess.run([
        "magick", f"{OUT}/preview-sheet.png", "-colorspace", "Gray", f"{OUT}/preview-grayscale.png"
    ], check=True)


if __name__ == "__main__":
    # Primary avatar: deep brick label (#9A2E24) + ochre rim + paper P/[Compass-A] (matches app/site/img/icon.svg)
    make_avatar(f"{OUT}/avatar-800.png", f"{OUT}/svg/avatar.svg", BRICK, PAPER, OCHRE, slash_color=OCHRE)
    # Alt avatar: ochre label (#D8A23A) + ink P/[Compass-A] (highest contrast 7.56:1, direct successor to old RA avatar)
    make_avatar(f"{OUT}/avatar-800-ochre.png", f"{OUT}/svg/avatar-ochre.svg", OCHRE, INK, PAPER, slash_color=BRICK)
    make_banner(f"{OUT}/banner-2560x1440.png", f"{OUT}/svg/banner.svg")
    make_watermarks()
    make_wordmark_and_og()
    make_preview_sheets()
    for fn in sorted(os.listdir(OUT)):
        p = os.path.join(OUT, fn)
        if os.path.isfile(p) and fn.endswith(".png"):
            print(f"{fn}: {os.path.getsize(p):,} bytes")
