"""design/logo-07.svg  ->  src/MinusOne/Assets/MinusOne.ico

用法：python design/build-ico.py
流程：把 SVG 内联进一个临时 HTML（显式给宽高，避免 Chrome 内在尺寸干扰），
     用 Chrome/Edge 无头模式逐尺寸渲染成透明 PNG（矢量直出，不靠缩放），
     再按 ICO 规范打包：<=64 用 BMP(DIB) 帧，>=128 用 PNG 压缩帧（Vista+ 支持）。
"""
import io
import os
import re
import struct
import subprocess
import tempfile
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SVG = os.path.join(ROOT, "design", "logo-07.svg")
OUT = os.path.join(ROOT, "src", "MinusOne", "Assets", "MinusOne.ico")
SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

BROWSERS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]

PAGE = """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{{margin:0;padding:0;background:transparent;overflow:hidden}}
</style></head><body>{svg}</body></html>"""


def find_browser():
    for path in BROWSERS:
        if os.path.exists(path):
            return path
    raise SystemExit("找不到 Chrome / Edge，无法渲染 SVG")


def render(browser, size, out_png):
    svg = open(SVG, encoding="utf-8").read()
    svg = re.sub(r"<svg\b", f'<svg width="{size}" height="{size}"', svg, count=1)
    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as f:
        f.write(PAGE.format(svg=svg))
        page = f.name
    try:
        subprocess.run(
            [
                browser, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                "--force-device-scale-factor=1", f"--window-size={size},{size}",
                "--default-background-color=00000000", f"--screenshot={out_png}", page,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    finally:
        os.unlink(page)


def render_checked(browser, size, out_png, attempts=4):
    """无头截图偶尔抢在绘制前落盘，产出全透明空图 —— 校验覆盖率并重试。"""
    for attempt in range(1, attempts + 1):
        render(browser, size, out_png)
        im = Image.open(out_png).convert("RGBA")
        if im.size == (size, size):
            box = im.split()[3].getbbox()
            if box:
                covered = (box[2] - box[0]) * (box[3] - box[1])
                if covered > size * size * 0.55:      # 圆角磁贴本身约占 78%
                    return im
        print(f"    {size}px 第 {attempt} 次渲染为空，重试")
    raise SystemExit(f"{size}px 渲染失败")


def dib(im):
    """ICO 里的 BMP 帧：BITMAPINFOHEADER(height*2) + 自下而上 BGRA + 全 0 AND 掩码。"""
    s = im.width
    px = im.load()
    rows = []
    for y in range(s - 1, -1, -1):
        row = bytearray()
        for x in range(s):
            r, g, b, a = px[x, y]
            row += bytes((b * a // 255, g * a // 255, r * a // 255, a))
        rows.append(bytes(row))
    xor = b"".join(rows)
    mask = b"\x00" * (((s + 31) // 32 * 4) * s)
    header = struct.pack("<IiiHHIIiiII", 40, s, s * 2, 1, 32, 0, len(xor) + len(mask), 0, 0, 0, 0)
    return header + xor + mask


def main():
    browser = find_browser()
    entries = []
    with tempfile.TemporaryDirectory() as tmp:
        for size in SIZES:
            png = os.path.join(tmp, f"{size}.png")
            im = render_checked(browser, size, png)
            if size >= 128:
                buf = io.BytesIO()
                im.save(buf, format="PNG", optimize=True)
                data = buf.getvalue()
            else:
                data = dib(im)
            if len(data) < 400:
                raise SystemExit(f"{size}px 帧异常偏小（{len(data)} 字节）")
            entries.append((size, data))

    offset = 6 + 16 * len(entries)
    directory, payload = b"", b""
    for size, data in entries:
        wh = 0 if size == 256 else size
        directory += struct.pack("<BBBBHHII", wh, wh, 0, 0, 1, 32, len(data), offset)
        payload += data
        offset += len(data)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "wb") as f:
        f.write(struct.pack("<HHH", 0, 1, len(entries)) + directory + payload)

    print(f"{OUT}  ({len(entries)} sizes, {os.path.getsize(OUT)} bytes)")


if __name__ == "__main__":
    main()
