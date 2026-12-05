# -*- coding: utf-8 -*-
"""
MarkFlow High-Craft Application Icon Generator (4x Supersampled -> 512x512 PNG & Multi-size ICO)
Design language:
  - Continuous squircle base with deep sapphire -> royal indigo -> electric cyan ambient glow
  - Crisp tilted/layered porcelain document page with folded dog-ear corner & subtle elevation shadow
  - Precision geometric 'M' + flowing downward arrow ('Mark' + 'Flow') rendered in brand indigo-blue
"""
from PIL import Image, ImageDraw, ImageFilter
import math
import os

W = 2048  # 4x supersampling for razor-sharp anti-aliased curves, zero jagged edges
OUT = 512


def lerp(a, b, t):
    return a + (b - a) * t


def squircle_mask(size, margin, power=4.4):
    """True continuous-curvature superellipse (macOS / modern Windows fluent squircle)."""
    mask = Image.new("L", (size, size), 0)
    px = mask.load()
    cx = cy = (size - 1) / 2.0
    r = (size - 2 * margin) / 2.0
    # Render at 1024 and upscale 2x with bicubic for smooth sub-pixel alpha
    half = size // 2
    sub = Image.new("L", (half, half), 0)
    spx = sub.load()
    sc = (half - 1) / 2.0
    sr = r / 2.0
    inv_sr = 1.0 / sr
    for y in range(half):
        dy = abs(y - sc) * inv_sr
        if dy > 1.04:
            continue
        dy_p = dy ** power
        for x in range(half):
            dx = abs(x - sc) * inv_sr
            if dx > 1.04:
                continue
            val = (dx ** power + dy_p) ** (1.0 / power)
            if val <= 0.992:
                spx[x, y] = 255
            elif val <= 1.008:
                alpha = int(255 * (1.008 - val) / 0.016)
                spx[x, y] = max(0, min(255, alpha))
    return sub.resize((size, size), Image.BICUBIC)


def build_background(size):
    """Rich multi-stop diagonal mesh gradient at 512 upscaled smoothly to 2048."""
    gsize = 512
    bg = Image.new("RGBA", (gsize, gsize))
    px = bg.load()
    # Top-left: vibrant azure-indigo; Bottom-right: deep midnight violet; Bottom-left glow: cyan-blue
    c_tl = (32, 116, 255)
    c_tr = (79, 70, 229)
    c_bl = (14, 165, 233)
    c_br = (88, 28, 195)
    for y in range(gsize):
        ty = y / (gsize - 1.0)
        # Smoothstep easing
        sy = ty * ty * (3 - 2 * ty)
        for x in range(gsize):
            tx = x / (gsize - 1.0)
            sx = tx * tx * (3 - 2 * tx)
            r = lerp(lerp(c_tl[0], c_tr[0], sx), lerp(c_bl[0], c_br[0], sx), sy)
            g = lerp(lerp(c_tl[1], c_tr[1], sx), lerp(c_bl[1], c_br[1], sx), sy)
            b = lerp(lerp(c_tl[2], c_tr[2], sx), lerp(c_bl[2], c_br[2], sx), sy)
            # Subtle radial top-center highlight
            dx = tx - 0.35
            dy = ty - 0.18
            dist = math.sqrt(dx * dx + dy * dy)
            glow = max(0.0, 1.0 - dist * 1.45) ** 2 * 34.0
            px[x, y] = (
                min(255, int(r + glow * 0.75)),
                min(255, int(g + glow * 0.9)),
                min(255, int(b + glow)),
                255,
            )
    return bg.resize((size, size), Image.BICUBIC)


def main():
    margin = 84  # ~21px at 512x512 -> clean breathing room
    sq_mask = squircle_mask(W, margin, power=4.5)

    # Base canvas with soft outer drop shadow
    canvas = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    outer_shadow = Image.new("RGBA", (W, W), (15, 23, 58, 0))
    outer_shadow.putalpha(sq_mask.point(lambda a: int(a * 0.34)))
    outer_shadow = outer_shadow.filter(ImageFilter.GaussianBlur(36))
    canvas.alpha_composite(outer_shadow, (0, 22))

    # Apply squircle background
    bg = build_background(W)
    bg.putalpha(sq_mask)

    # Subtle ambient wave / flow arcs inside background
    wave_layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wave_layer)
    wd.ellipse([-360, 980, 1520, 2460], fill=(56, 189, 248, 38))
    wd.ellipse([540, -420, 2360, 1140], fill=(255, 255, 255, 28))
    wave_layer = wave_layer.filter(ImageFilter.GaussianBlur(40))
    # Clip wave_layer to squircle
    w_alpha = Image.composite(wave_layer.split()[3], Image.new("L", (W, W), 0), sq_mask)
    wave_layer.putalpha(w_alpha)
    bg.alpha_composite(wave_layer)

    # Crisp inner glass rim highlight (1.5px at 512 -> 6px at 2048)
    rim = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    inner_mask = squircle_mask(W, margin + 10, power=4.5)
    rim_alpha = Image.new("L", (W, W), 0)
    rpx = rim_alpha.load()
    m1 = sq_mask.load()
    m2 = inner_mask.load()
    for y in range(W):
        fade = max(0.18, 1.0 - (y / float(W)) * 0.78)
        for x in range(W):
            diff = m1[x, y] - m2[x, y]
            if diff > 0:
                rpx[x, y] = min(255, int(diff * 0.52 * fade))
    rim_fill = Image.new("RGBA", (W, W), (255, 255, 255, 255))
    rim_fill.putalpha(rim_alpha)
    bg.alpha_composite(rim_fill)
    canvas.alpha_composite(bg)

    # ---- Secondary translucent back-sheet (adds depth & "multi-page / large doc" cue) ----
    back_card = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    bd = ImageDraw.Draw(back_card)
    bd.rounded_rectangle([470, 326, 1590, 1666], radius=128, fill=(255, 255, 255, 58))
    back_card = back_card.rotate(-4.5, resample=Image.BICUBIC, center=(1024, 1024))
    canvas.alpha_composite(back_card)

    # ---- Main Porcelain Paper Sheet with Folded Dog-Ear ----
    px1, py1, px2, py2 = 432, 344, 1616, 1704
    fold = 268
    cr = 124

    def draw_sheet_shape(draw_obj, fill):
        # Rounded base rectangle minus top-right corner cut
        # Build via polygon + rounded corners using pieslice & rectangles
        # Left, bottom, top-left, bottom-left, bottom-right rounded; top-right chamfered at `fold`
        draw_obj.pieslice([px1, py1, px1 + 2 * cr, py1 + 2 * cr], 180, 270, fill=fill)
        draw_obj.pieslice([px1, py2 - 2 * cr, px1 + 2 * cr, py2], 90, 180, fill=fill)
        draw_obj.pieslice([px2 - 2 * cr, py2 - 2 * cr, px2, py2], 0, 90, fill=fill)
        draw_obj.polygon([
            (px1 + cr, py1),
            (px2 - fold, py1),
            (px2, py1 + fold),
            (px2, py2 - cr),
            (px2 - cr, py2),
            (px1 + cr, py2),
            (px1, py2 - cr),
            (px1, py1 + cr),
        ], fill=fill)

    # Paper elevation shadow
    p_shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    draw_sheet_shape(ImageDraw.Draw(p_shadow), (12, 18, 56, 118))
    p_shadow = p_shadow.filter(ImageFilter.GaussianBlur(48))
    canvas.alpha_composite(p_shadow, (0, 36))

    # Paper body (warm porcelain gradient top->bottom)
    sheet_mask = Image.new("L", (W, W), 0)
    draw_sheet_shape(ImageDraw.Draw(sheet_mask), 255)
    sheet = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sheet)
    for y in range(py1, py2 + 1):
        t = (y - py1) / float(py2 - py1)
        r = int(lerp(255, 244, t))
        g = int(lerp(255, 247, t))
        b = int(lerp(255, 255, t))
        sd.line([(px1, y), (px2, y)], fill=(r, g, b, 255))
    sheet.putalpha(sheet_mask)
    canvas.alpha_composite(sheet)

    # Folded corner flap shadow + crisp flap
    flap_shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    fsd = ImageDraw.Draw(flap_shadow)
    fsd.polygon([
        (px2 - fold, py1 + 14),
        (px2, py1 + fold + 14),
        (px2 - fold, py1 + fold + 34),
    ], fill=(30, 58, 138, 72))
    flap_shadow = flap_shadow.filter(ImageFilter.GaussianBlur(22))
    # Clip flap shadow to sheet
    fs_alpha = Image.composite(flap_shadow.split()[3], Image.new("L", (W, W), 0), sheet_mask)
    flap_shadow.putalpha(fs_alpha)
    canvas.alpha_composite(flap_shadow)

    flap = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    fd = ImageDraw.Draw(flap)
    ir = 64  # inner rounded corner of the flap
    fd.polygon([
        (px2 - fold, py1),
        (px2, py1 + fold),
        (px2 - fold + ir, py1 + fold),
        (px2 - fold, py1 + fold - ir),
    ], fill=(224, 234, 255, 255))
    fd.pieslice([px2 - fold, py1 + fold - 2 * ir, px2 - fold + 2 * ir, py1 + fold], 90, 180, fill=(224, 234, 255, 255))
    canvas.alpha_composite(flap)

    # ---- Geometric Brand Glyph on the Sheet: 'M' + Markdown Down-Arrow + Flow Accent ----
    glyph_mask = Image.new("L", (W, W), 0)
    gd = ImageDraw.Draw(glyph_mask)

    # Precision 'M' strokes (left pillar, V-chevron, right pillar) on left-center of sheet
    # Coordinates balanced inside [432..1616] x [344..1704] with generous optical gap before arrow
    sw = 104  # stroke width
    mx1, mx2 = 576, 1056
    my1, my2 = 716, 1236
    mmid = (mx1 + mx2) // 2

    def pill_line(draw_m, p1, p2, width):
        draw_m.line([p1, p2], fill=255, width=width)
        r = width // 2
        draw_m.ellipse([p1[0] - r, p1[1] - r, p1[0] + r, p1[1] + r], fill=255)
        draw_m.ellipse([p2[0] - r, p2[1] - r, p2[0] + r, p2[1] + r], fill=255)

    pill_line(gd, (mx1, my2), (mx1, my1), sw)
    pill_line(gd, (mx1, my1), (mmid, my1 + 292), sw)
    pill_line(gd, (mmid, my1 + 292), (mx2, my1), sw)
    pill_line(gd, (mx2, my1), (mx2, my2), sw)

    # Markdown Downward Arrow on the right side of the sheet (clear ~195px gap from M)
    ax = 1366
    ay1, ay2 = 724, 1232
    aw = 98
    pill_line(gd, (ax, ay1), (ax, ay2 - 34), aw)
    pill_line(gd, (ax - 122, ay2 - 144), (ax, ay2), aw)
    pill_line(gd, (ax + 122, ay2 - 144), (ax, ay2), aw)

    # Colorize glyph with rich indigo-sapphire gradient
    glyph_col = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    gcd = ImageDraw.Draw(glyph_col)
    for y in range(620, 1340):
        t = (y - 620) / 720.0
        r = int(lerp(29, 79, t))
        g = int(lerp(78, 56, t))
        b = int(lerp(216, 224, t))
        gcd.line([(500, y), (1560, y)], fill=(r, g, b, 255))
    glyph_col.putalpha(glyph_mask)
    canvas.alpha_composite(glyph_col)

    # Subtle cyan-blue "Flow" progress pill bar below the M↓ mark
    flow_bar = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    fbd = ImageDraw.Draw(flow_bar)
    fbd.rounded_rectangle([550, 1436, 1080, 1512], radius=38, fill=(37, 99, 235, 215))
    fbd.rounded_rectangle([1136, 1436, 1476, 1512], radius=38, fill=(14, 165, 233, 145))
    canvas.alpha_composite(flow_bar)

    # Downsample 4x -> 512x512 with LANCZOS for ultra-clean edges
    final_512 = canvas.resize((OUT, OUT), Image.LANCZOS)

    out_dir = os.path.dirname(os.path.abspath(__file__))
    png_path = os.path.join(out_dir, "icon.png")
    ico_path = os.path.join(out_dir, "icon.ico")

    final_512.save(png_path, format="PNG", optimize=True)

    # Save multi-resolution Windows ICO (16..256) with sharp LANCZOS downsampling
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    final_512.save(ico_path, format="ICO", sizes=ico_sizes)
    print(f"Generated {png_path} ({os.path.getsize(png_path)} B) and {ico_path} ({os.path.getsize(ico_path)} B)")


if __name__ == "__main__":
    main()
