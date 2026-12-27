"""Rebuild the read-only syllable groups on Windows with ICU data 72.1."""
import ctypes as c
from collections import defaultdict
from pathlib import Path
import re
import unicodedata

icu = c.WinDLL("icu.dll")
version = (c.c_uint8 * 4)()
status = c.c_int()
icu.u_getDataVersion(version, c.byref(status))
if status.value or list(version)[:2] != [72, 1]:
    raise RuntimeError("Use ICU data version 72.1 to reproduce this table")
icu.utrans_openU.restype = c.c_void_p
romanizer = c.c_void_p(icu.utrans_openU("Han-Latin", -1, 0, None, 0, None, c.byref(status)))
if not romanizer or status.value > 0:
    raise RuntimeError(f"Han-Latin unavailable ({status.value})")


def pinyin(ch):
    # ICU counts UTF-16 units. Keeping each character separate prevents
    # adjacent, unrelated characters from triggering phrase conversions.
    src = c.create_unicode_buffer(ch, 32)
    size = c.c_int(1 if ord(ch) < 65536 else 2)
    end = c.c_int(size.value)
    icu.utrans_transUChars(romanizer, src, c.byref(size), len(src), 0, c.byref(end), c.byref(status))
    if status.value > 0:
        raise RuntimeError(f"Transliteration failed ({status.value})")
    raw = unicodedata.normalize("NFD", src.value.lower()).replace("u\u0308", "v")
    value = "".join(c for c in raw if not unicodedata.combining(c))
    return value if re.fullmatch("[a-z]+", value) else ""


groups = defaultdict(list)
try:
    for start, stop in [(0x3007, 0x3008), (0x3400, 0x4DC0), (0x4E00, 0xA000),
                        (0x20000, 0x2EF00), (0x30000, 0x32400)]:
        for cp in range(start, stop):
            syllable = pinyin(chr(cp))
            if syllable:
                groups[syllable].append(chr(cp))
finally:
    icu.utrans_close(romanizer)

data = ["// Derived from ICU Han-Latin data, grouped by toneless syllable. See LICENSE and NOTICE.md.",
        "export default {"]
for syllable, letters in sorted(groups.items()):
    data.append(f"  {syllable}:'{''.join(letters)}',")
data.append("}")
Path(__file__).with_name("table.js").write_bytes(("\n".join(data) + "\n").encode("utf-8"))
print(f"{len(groups)} readings, {sum(map(len, groups.values()))} characters")
