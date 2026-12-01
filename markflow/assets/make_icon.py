from PIL import Image, ImageDraw, ImageFont
import os
S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# vertical gradient blue -> purple
top = (37, 99, 235); bot = (124, 58, 237)
for y in range(S):
    t = y / (S - 1)
    c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3))
    d.line([(0, y), (S, y)], fill=c + (255,))
# rounded mask
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([8, 8, S - 8, S - 8], radius=110, fill=255)
img.putalpha(mask)
d = ImageDraw.Draw(img)
font = None
for fp in ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/segoeuib.ttf"]:
    if os.path.exists(fp):
        try: font = ImageFont.truetype(fp, 300); break
        except Exception: pass
if font is None: font = ImageFont.load_default()
txt = "M"
bb = d.textbbox((0, 0), txt, font=font)
w = bb[2] - bb[0]; h = bb[3] - bb[1]
d.text(((S - w) / 2 - bb[0], (S - h) / 2 - bb[1] - 20), txt, font=font, fill=(255, 255, 255, 255))
# down arrow mark
d.polygon([(S/2-46, S-150), (S/2+46, S-150), (S/2, S-92)], fill=(255,255,255,235))
os.makedirs("assets", exist_ok=True)
img.save("assets/icon.png")
img.resize((256,256), Image.LANCZOS).save("assets/icon.ico", sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
print("icon written", os.path.getsize("assets/icon.png"), os.path.getsize("assets/icon.ico"))
