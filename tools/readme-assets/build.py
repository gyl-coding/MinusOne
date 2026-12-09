# README 图片裁剪：.workbuddy/tmp-assets/*.png -> docs/assets/*.webp
# 依赖：pillow     用法：python build.py
from PIL import Image
import os
import shutil

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
tmp = os.path.join(root, '.workbuddy/tmp-assets')
out = os.path.join(root, 'docs/assets')
os.makedirs(out, exist_ok=True)


def save(im, name, width=None, q=90):
    if width and im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    path = os.path.join(out, name)
    im.convert('RGB').save(path, 'WEBP', quality=q, method=6)
    print(f'{name:16} {im.size[0]}x{im.size[1]}  {round(os.path.getsize(path) / 1024)}KB')


# logo：直接复用设计稿里的矢量图标
shutil.copy(os.path.join(root, 'design/logo-07.svg'), os.path.join(out, 'logo.svg'))

# 头图：桌面全景（深色，9 个组件刚好铺满一屏）
save(Image.open(os.path.join(tmp, 'hero-1200.png')), 'hero.webp', 1600, 88)

# 完整面板：2x 设备像素，截到「快捷开关」，避开设计稿里的示例待办
BOX = (1040, 0, 2200, 1730)
for src, name in (('full-dark.png', 'panel-dark.webp'), ('full-light.png', 'panel-light.webp')):
    save(Image.open(os.path.join(tmp, src)).crop(BOX), name, 900, 88)

# 设置面板：取自真实运行截图（内容比设计稿更完整）
settings = Image.open(os.path.join(root, '.workbuddy/preview/shot-sheet-pin.png'))
save(settings.crop((400, 95, 745, 624)), 'settings.webp', 420, 92)

# 组件细节（2x 原生裁剪，四周留 6px 给投影）
RECTS = {
    'd-weather': (755, 37, 312, 148),
    'd-sys':     (591, 201, 312, 148),
    'd-music':   (591, 365, 312, 148),
}
dark = Image.open(os.path.join(tmp, 'full-dark.png'))
for name, (x, y, w, h) in RECTS.items():
    save(dark.crop((x * 2 - 12, y * 2 - 12, (x + w) * 2 + 12, (y + h) * 2 + 12)), name + '.webp', None, 92)

print('done ->', out)
