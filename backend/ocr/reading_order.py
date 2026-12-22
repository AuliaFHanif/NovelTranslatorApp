"""Reading order for OCR lines — CJK pages are not in the order the detector returns.

Two rules, because two kinds of page arrive here:

- ``order_lines_bands``: columns right-to-left for vertical text, rows top-to-bottom for
  horizontal. Band-based, good for prose pages and narration boxes.
- ``order_lines_xycut``: a recursive XY-cut over the line boxes (split on horizontal gaps
  first, then vertical, right column first), which handles comic layouts where a tall
  bubble spans several stacked ones.

Measured on 12 real manga pages (216-page volume, vertical Japanese): XY-cut keeps a 「」
pair intact 108/123 (87.8 %) vs 97/123 (78.9 %) for the band rule, so comic pages use
XY-cut. Band logic and XY-cut are adapted from MangaTranslator's
``app/core/text_layout.py`` and ``app/core/detection_service.order_bubbles``.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from statistics import median

# Fraction of a line's thickness two lines may be apart (across the reading axis)
# and still count as the same row / column.
SAME_BAND = 0.6


@dataclass
class Line:
    text: str
    score: float
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def width(self) -> float:
        return self.x1 - self.x0

    @property
    def height(self) -> float:
        return self.y1 - self.y0

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2


def is_vertical(lines: Sequence[Line]) -> bool:
    """A page is vertical when its lines are taller than they are wide, in total."""
    return sum(line.height for line in lines) > sum(line.width for line in lines)


# --------------------------------------------------------------------------- bands

def _bands(sorted_lines: list[Line], centre: Callable[[Line], float], tolerance: float):
    """Group already-sorted lines into bands whose centres are within ``tolerance``."""
    bands: list[list[Line]] = []
    anchor = None
    for line in sorted_lines:
        c = centre(line)
        if anchor is None or abs(c - anchor) > tolerance:
            bands.append([line])
            anchor = c
        else:
            bands[-1].append(line)
    return bands


def order_lines_bands(lines: Sequence[Line], rtl: bool = True) -> list[Line]:
    if not lines:
        return []
    vertical = is_vertical(lines)
    thickness = [line.width if vertical else line.height for line in lines]
    tolerance = (median(thickness) or 1.0) * SAME_BAND

    if vertical:
        ordered = sorted(lines, key=lambda line: -line.cx if rtl else line.cx)
        columns = _bands(ordered, lambda line: line.cx, tolerance)
        return [line for column in columns for line in sorted(column, key=lambda l: l.cy)]

    rows = _bands(sorted(lines, key=lambda line: line.cy), lambda line: line.cy, tolerance)
    return [line for row in rows for line in sorted(row, key=lambda l: l.cx)]


# --------------------------------------------------------------------------- xy-cut

def _split_on_gaps(lines: list[Line], axis: str) -> list[list[Line]]:
    """Group boxes into bands along ``axis`` ("y" = rows, "x" = columns), low -> high."""
    lo = (lambda l: l.y0) if axis == "y" else (lambda l: l.x0)
    hi = (lambda l: l.y1) if axis == "y" else (lambda l: l.x1)
    groups: list[list[Line]] = []
    reach = None
    for line in sorted(lines, key=lo):
        if reach is None or lo(line) >= reach:
            groups.append([line])
            reach = hi(line)
        else:
            groups[-1].append(line)
            reach = max(reach, hi(line))
    return groups


def order_lines_xycut(lines: Sequence[Line], rtl: bool = True) -> list[Line]:
    """Recursive XY-cut: horizontal gaps first, then vertical, right column first."""
    if len(lines) <= 1:
        return list(lines)

    for axis in ("y", "x"):
        groups = _split_on_gaps(list(lines), axis)
        if len(groups) > 1:
            if axis == "x" and rtl:
                groups.reverse()
            return [line for group in groups for line in order_lines_xycut(group, rtl)]

    # Overlapping on both axes (no clean cut): fall back to top-to-bottom, then
    # right-to-left by centre.
    sign = -1 if rtl else 1
    return sorted(lines, key=lambda l: (l.cy, sign * l.cx))


# --------------------------------------------------------------------------- join

def join_lines(texts: Sequence[str], paragraph: bool = False) -> str:
    """Join ordered line texts.

    CJK needs no space between wrapped lines. With ``paragraph=True`` a line that ends a
    sentence starts a new paragraph (blank line), which is what a prose page needs;
    comic bubbles are one line each, so they stay newline separated.
    """
    if not texts:
        return ""
    if not paragraph:
        return "\n".join(t for t in texts if t)

    out: list[str] = []
    for text in texts:
        if not text:
            continue
        if out and out[-1][-1:] in "。！？!?…」』":
            out.append("\n\n")
        out.append(text)
    return "".join(out).strip()
