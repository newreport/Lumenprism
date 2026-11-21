"""生成 Lumenprism 冒烟测试素材：漫画 zip / 长条漫画目录 / TXT / EPUB / PDF / 垃圾文件。

只用标准库，不依赖 Pillow。运行：
    python tools/gen-fixtures.py
输出到 H:/AICache/Lumenprism/fixtures/（已在 .gitignore 中忽略）
"""
from __future__ import annotations

import os
import struct
import zipfile
import zlib

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fixtures")


def png(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    """生成纯色 PNG（带一条深色页脚，方便肉眼确认页序）。"""
    r, g, b = rgb
    rows = bytearray()
    for y in range(height):
        rows.append(0)  # filter type: none
        if y > height - 60:
            rows.extend(bytes((r // 3, g // 3, b // 3)) * width)
        else:
            rows.extend(bytes((r, g, b)) * width)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(rows), 6))
        + chunk(b"IEND", b"")
    )


PALETTE = [
    (232, 238, 255),
    (255, 240, 232),
    (232, 250, 240),
    (245, 236, 255),
    (255, 248, 222),
    (236, 246, 255),
    (252, 232, 240),
    (238, 238, 232),
]


def make_zip_comic(path: str, pages: int, size=(760, 1140)) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        for i in range(pages):
            data = png(size[0], size[1], PALETTE[i % len(PALETTE)])
            zf.writestr(f"page_{i + 1:03d}.png", data)
        zf.writestr("ComicInfo.xml", "<ComicInfo><Title>测试漫画</Title></ComicInfo>")


def make_strip_folder(path: str, pages: int) -> None:
    os.makedirs(path, exist_ok=True)
    for i in range(pages):
        data = png(720, 1800 + i * 120, PALETTE[(i + 3) % len(PALETTE)])
        with open(os.path.join(path, f"{i + 1}.png"), "wb") as fh:
            fh.write(data)


MINIMAL_EPUB_CONTAINER = """<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
"""

MINIMAL_EPUB_OPF = """<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:lumenprism-test</dc:identifier>
    <dc:title>测试小说</dc:title><dc:language>zh-CN</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>
"""

CHAPTER = """<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>{title}</title></head>
<body><h1>{title}</h1><p>{body}</p></body></html>
"""


def make_epub(path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with zipfile.ZipFile(path, "w") as zf:
        # mimetype 必须第一个且不压缩（EPUB 规范的硬要求）
        zf.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip")
        zf.writestr("META-INF/container.xml", MINIMAL_EPUB_CONTAINER)
        zf.writestr("OEBPS/content.opf", MINIMAL_EPUB_OPF)
        zf.writestr("OEBPS/nav.xhtml", CHAPTER.format(title="目录", body="第一章 / 第二章"))
        zf.writestr(
            "OEBPS/ch1.xhtml",
            CHAPTER.format(title="第一章 起风", body="棱光穿过书架，落在纸页的边缘。" * 40),
        )
        zf.writestr(
            "OEBPS/ch2.xhtml",
            CHAPTER.format(title="第二章 归途", body="他把书放回原位，故事却还没结束。" * 40),
        )


def make_pdf(path: str, pages: int = 3) -> None:
    """手工拼一个合法多页 PDF（无字体，纯色块 + 矩形页框），够 pdf.js 解析即可。"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    objects: list[bytes] = []

    def add(obj: bytes) -> int:
        objects.append(obj)
        return len(objects)

    font_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    page_ids = []
    content_ids = []
    for i in range(pages):
        stream = (
            f"0.95 0.96 1 rg 0 0 595 842 re f\n"
            f"0.36 0.42 0.98 RG 4 w 40 40 515 762 re S\n"
            f"0 0 0 rg BT /F1 32 Tf 90 700 Td (Lumenprism Test Page {i + 1}) Tj ET\n"
        ).encode("latin-1")
        content_ids.append(add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream"))

    pages_id_placeholder = len(objects) + pages + 1
    for i in range(pages):
        page_ids.append(
            add(
                (
                    f"<< /Type /Page /Parent {pages_id_placeholder} 0 R "
                    f"/MediaBox [0 0 595 842] /Resources << /Font << /F1 {font_id} 0 R >> >> "
                    f"/Contents {content_ids[i]} 0 R >>"
                ).encode("latin-1")
            )
        )

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    pages_id = add(f"<< /Type /Pages /Count {pages} /Kids [{kids}] >>".encode("latin-1"))
    assert pages_id == pages_id_placeholder, (pages_id, pages_id_placeholder)
    catalog_id = add(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("latin-1"))

    out = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for idx, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{idx} 0 obj\n".encode("latin-1") + body + b"\nendobj\n"

    xref_at = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode("latin-1")
    out += b"0000000000 65535 f \n"
    for off in offsets[1:]:
        out += f"{off:010d} 00000 n \n".encode("latin-1")
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref_at}\n%%EOF\n"
    ).encode("latin-1")

    with open(path, "wb") as fh:
        fh.write(bytes(out))


def main() -> None:
    os.makedirs(ROOT, exist_ok=True)

    make_zip_comic(os.path.join(ROOT, "漫画", "测试漫画 第01话.zip"), 8)
    make_zip_comic(os.path.join(ROOT, "漫画", "测试漫画 第02话 - 短篇.cbz"), 4, size=(900, 1300))
    make_strip_folder(os.path.join(ROOT, "漫画", "长条漫画 测试卷"), 6)
    make_epub(os.path.join(ROOT, "小说", "测试小说.epub"))

    with open(os.path.join(ROOT, "小说", "测试小说 UTF8.txt"), "w", encoding="utf-8") as fh:
        fh.write("第一章 起点\n\n" + "棱光穿过书架。\n" * 30 + "\n第二章 回声\n\n" + "故事继续。\n" * 30)

    # GBK 样本：验证解码回退链（UTF-8 失败 → GBK 成功），用 CRLF 更接近真实下载的小说
    gbk_text = (
        "第一章 春醒\n\n"
        "庭院里的樱树开了，风一过就落满石阶。\n"
        "她把书合上，听见远处传来钟声，一共响了七下。\n"
        "“该回去了。”她对自己说。\n\n"
        "第二章 夏雨\n\n"
        "雨下了整整三天，屋檐的水线连成一道帘子。\n"
        "少年撑着伞站在门外，鞋上全是泥。\n\n"
        "第三章 秋声\n\n"
        "落叶铺满了整条巷子，踩上去有细碎的响声。\n"
    ).replace("\n", "\r\n")
    with open(os.path.join(ROOT, "小说", "测试小说 GBK.txt"), "wb") as fh:
        fh.write(gbk_text.encode("gbk"))

    # 多章样本：30 章 × 40 段，验证切章与目录跳转
    long_text = []
    for chapter in range(1, 31):
        long_text.append(f"第{chapter}章 {['初雪', '长夜', '回声', '荒原', '归途'][chapter % 5]}\n")
        long_text.append(
            "".join(
                f"这是第{chapter}章的第{para}段。棱光穿过书架，落在纸页边缘，把字迹照得微微发亮；"
                "他翻过一页，又翻过一页，直到窗外的天色彻底暗下来。\n"
                for para in range(1, 41)
            )
        )
    with open(os.path.join(ROOT, "小说", "测试小说 长篇.txt"), "w", encoding="utf-8") as fh:
        fh.write("\r\n".join(long_text))

    # 超长单章：1000 段，验证 >800 block 的分页与「继续加载」
    super_long = ["第1章 无尽的一夜\n"]
    super_long += [f"第{para}段：他数着灯下的影子，一个、两个、三个，直到数字本身也变成了影子。\n" for para in range(1, 1001)]
    with open(os.path.join(ROOT, "小说", "测试小说 超长章.txt"), "w", encoding="utf-8") as fh:
        fh.write("\r\n".join(super_long))

    make_pdf(os.path.join(ROOT, "文档", "测试文档.pdf"), 3)

    os.makedirs(os.path.join(ROOT, "杂项"), exist_ok=True)
    with open(os.path.join(ROOT, "杂项", "unknown.bin"), "wb") as fh:
        fh.write(os.urandom(2048))

    print("fixtures 已生成：", ROOT)
    for dirpath, _dirnames, filenames in os.walk(ROOT):
        for name in sorted(filenames):
            full = os.path.join(dirpath, name)
            print(f"  {os.path.relpath(full, ROOT):45s} {os.path.getsize(full) / 1024:8.1f} KB")


if __name__ == "__main__":
    main()
