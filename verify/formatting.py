"""The lines with the formats of a text, from the formats of each of its letters."""

import re
import unicodedata
from collections import Counter, defaultdict

ENOUGH = 10


class End:
    """Where a part of the document ends, with the title of its section."""

    def __init__(self, title=None):
        self.title = title


def is_any(letter):
    """Signs and emojis, which take the font from what is before them."""
    return letter.isspace() or 0x2000 <= ord(letter) < 0x2C00 or 0x1F000 <= ord(letter) < 0x1FC00 or 0xFE00 <= ord(letter) < 0xFE10


def is_asian(letter):
    ranges = ((0x1100, 0x11FF), (0x2E80, 0xA4CF), (0xAC00, 0xD7FF), (0xF900, 0xFAFF), (0xFF00, 0xFFEF), (0x20000, 0x3FFFF))
    return any(low <= ord(letter) <= high for low, high in ranges)


def is_seen(letter):
    return not letter.isspace() and letter != "\ufeff" and not unicodedata.category(letter).startswith("P")


def sections(paragraphs, order, of_paragraph, everywhere=()):
    """What most of the text has, and the lines of each part as (title, lines).

    A paragraph is (group, own, says, ignored, letters), and a letter is (letter, own, says, ignored).
    """
    usual = usual_of(paragraphs, order, of_paragraph, everywhere)
    common_lines, by_end = [], defaultdict(list)
    ends = [index for index, item in enumerate(paragraphs) if isinstance(item, End)]
    for group in sorted(usual, key=lambda name: name.encode("utf-16-be")):
        if usual[group]:
            common_lines.append(f"Most text{group and f' in {group}'}: {', '.join(usual[group][key] for key in order if key in usual[group])}")

    def shown(key, own, says, usual_value):
        return None if own.get(key) == usual_value else own.get(key) or says.get(key)

    # Where each value starts and ends, as (paragraph, first letter), with None for whole paragraphs.
    parts = []
    for key in order:
        whole = []
        for index, paragraph in enumerate(paragraphs):
            if isinstance(paragraph, End):
                whole.append((index, None, True))
                continue
            group, own, says, ignored, letters = paragraph
            common = usual["" if key in everywhere else group].get(key)
            if key in of_paragraph:
                if key not in ignored:
                    whole.append((index, shown(key, own, says, common), False))
                continue
            values = [(at, shown(key, item[1], item[2], common)) for at, item in enumerate(letters) if is_seen(item[0]) and key not in item[3]]
            if len({text for _, text in values}) == 1:
                whole.append((index, values[0][1], False))
            elif values:
                whole.append((index, None, True))
                start = 0
                for at in range(1, len(values) + 1):
                    if at == len(values) or values[at][1] != values[start][1]:
                        if values[start][1]:
                            parts.append((index, index, (values[start][0], values[at - 1][0]), key, values[start][1]))
                        start = at
        open_part = None
        for index, text, _ in [*whole, (None, None, True)]:
            if open_part and open_part[2] == text:
                open_part[1] = index
                continue
            if open_part:
                parts.append((open_part[0], open_part[1], None, key, open_part[2]))
            open_part = [index, index, text] if text else None

    places = defaultdict(dict)
    for first, last, letters, key, text in parts:
        places[first, last, letters][key] = text
    rows = {}
    for (first, last, letters), values in sorted(places.items(), key=in_order):
        text = ", ".join(values[key] for key in order if key in values)
        rows.setdefault((first, last, None) if letters is None else (first, None, text), (text, []))[1].append(letters)
    for (first, last, _), (text, words) in rows.items():
        whole = "".join(item[0] for item in paragraphs[first][4])
        end = next(index for index in ends if index > first)
        if last is not None:
            other = "" if last == first else f" to {quote(''.join(item[0] for item in paragraphs[last][4]))}"
            by_end[end].append(f"{quote(whole)}{other}: {text}")
            continue
        quotes = [whole[start : end + 1] for start, end in words]
        is_first = not any(is_seen(letter) for letter in whole[: words[0][0]])
        is_clear = len(quotes) == 1 and (is_first or len(quotes[0].encode("utf-16-le")) // 2 >= 15)
        by_end[end].append(f"{', '.join(map(quote, quotes))}{'' if is_clear else f' in {quote(whole)}'}: {text}")
    return common_lines, [(paragraphs[index].title, by_end[index]) for index in ends]


def usual_of(paragraphs, order, of_paragraph, everywhere):
    """What more than half of the paragraphs or letters of a style have."""
    sizes, totals, counts = Counter(), Counter(), Counter()
    for paragraph in (item for item in paragraphs if not isinstance(item, End)):
        group, own, _, ignored, letters = paragraph
        sizes.update([group, ""])
        for key in of_paragraph:
            if key not in ignored:
                totals["" if key in everywhere else group, key] += 1
                counts["" if key in everywhere else group, key, own.get(key)] += 1
        for piece in pieces(letters):
            size = sum(len(letter.encode("utf-16-le")) // 2 for letter, *_ in piece)
            for key in order[len(of_paragraph) :]:
                if key not in piece[0][3]:
                    totals[group, key] += size
                    counts[group, key, piece[0][1].get(key)] += size
    found = {group: {} for group in sizes}
    for (group, key, text), count in counts.items():
        if text and count * 2 > totals[group, key] and sizes[group] >= ENOUGH:
            found[group][key] = text
    return found


def pieces(letters):
    """The text cut where its formats change. The pieces with only spaces and commas do not count."""
    piece = []
    for item in [*letters, None]:
        if piece and (item is None or item[1:] != piece[0][1:]):
            if any(is_seen(letter) for letter, *_ in piece):
                yield piece
            piece = []
        piece.append(item)


def in_order(item):
    (first, last, letters), _ = item
    start, end = letters or (-1, 0)
    return first, start, -last, -end


def quote(text):
    text = re.sub(r"[\s\ufeff]+", " ", text).strip()
    units = text.encode("utf-16-le")
    if len(units) <= 80:
        return f'"{text}"'
    start = units[:80].decode("utf-16-le", "ignore")
    words = start.rpartition(" ")[0]
    return f'"{(words if len(words.encode("utf-16-le")) > 40 else start).rstrip()}…"'
