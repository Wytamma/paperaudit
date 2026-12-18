"""Map findings' paper references to Poppler word boxes, without modifying the PDF."""

from dataclasses import dataclass
import re
import unicodedata
from xml.etree import ElementTree


@dataclass(frozen=True)
class Word:
    text: str
    line: int
    left: float
    top: float
    right: float
    bottom: float


def words_from_bbox(xml):
    if not xml:
        return []
    try:
        page = ElementTree.fromstring(xml).find('.//{*}page')
    except ElementTree.ParseError:
        return []
    if page is None:
        return []
    width, height = float(page.get('width')), float(page.get('height'))
    if not width or not height:
        return []
    return [Word(word.text, line_no, float(word.get('xMin')) / width, float(word.get('yMin')) / height,
                 float(word.get('xMax')) / width, float(word.get('yMax')) / height)
            for line_no, line in enumerate(page.iterfind('.//{*}line'))
            for word in line.findall('{*}word') if word.text]


def tokens(text):
    text = unicodedata.normalize('NFKC', text).casefold().replace('−', '-').replace('‑', '-')
    return re.findall(r'\w+(?:\.\w+)*|[=+×%<>-]', text)


def passages(item):
    if item['file'].endswith('.pdf'):
        yield item['quote']
    ref = item.get('paper_ref') or ''
    for match in re.finditer(r'''["“]([^"”]+)["”]|(?<!\w)['‘]([^'’]+)['’](?!\w)''', ref):
        yield match[1] or match[2]


def labels(ref):
    for match in re.finditer(r'\b(tables?|fig(?:ure)?s?)\.?\s*(\d+[a-z]?)(?:\s*(?:and|&|,|–|-)\s*(\d+[a-z]?))?\b', ref, re.I):
        name = 'Table' if match[1].lower().startswith('t') else 'Figure'
        yield f'{name} {match[2]}'
        if match[3]:
            yield f'{name} {match[3]}'


def boxes(words):
    """One rectangle per matched line, in fractions of the rendered page."""
    result = []
    for line in dict.fromkeys(w.line for w in words):
        group = [w for w in words if w.line == line]
        x, y = min(w.left for w in group), min(w.top for w in group)
        result.append([x, y, max(w.right for w in group) - x, max(w.bottom for w in group) - y])
    return result


class PageText:
    def __init__(self, words):
        self.words = words
        self.tokens = []
        self.indices = []
        for index, word in enumerate(words):
            for token in tokens(word.text):
                self.tokens.append(token)
                self.indices.append(index)

    def spans(self, phrase, start=0, stop=None):
        """Find complete token sequences, retaining their original word coordinates."""
        if not phrase:
            return
        end = len(self.tokens) - len(phrase) + 1
        for pos in range(start, min(end, stop) if stop is not None else end):
            if self.tokens[pos] == phrase[0] and self.tokens[pos:pos + len(phrase)] == phrase:
                last = pos + len(phrase) - 1
                yield last + 1, self.words[self.indices[pos]:self.indices[last] + 1]

    def passage(self, text):
        parts = [tokens(s) for s in re.split(r'…|\.{3,}', text) if s.strip()]
        if not parts or not all(parts):
            return []
        for end, first in self.spans(parts[0]):
            result = boxes(first)
            for part in parts[1:]:
                # An ellipsis can omit nearby words, not unrelated paragraphs.
                found = next(self.spans(part, end, end + 25), None)
                if not found:
                    break
                end, span = found
                result.extend(boxes(span))
            else:
                return result
        return []

    def rows(self, text):
        # Poppler often orders table cells by column. Join named cells by baseline.
        cells = [tokens(s) for s in re.split(r'\s+[/|]\s+', text)]
        if len(cells) != 2:
            return []
        right = [span for _, span in self.spans(cells[1])]
        result = []
        for _, left in self.spans(cells[0]):
            anchor = left[-1]
            neighbors = [span for span in right if span[0].left >= anchor.right and
                         abs(span[0].bottom - anchor.bottom) < (anchor.bottom - anchor.top) / 2]
            if neighbors:
                cell = min(neighbors, key=lambda span: span[0].left)
                result.extend(boxes(left + cell))
        return result

    def caption(self, label):
        for end, span in self.spans(tokens(label)):
            if ':' not in span[-1].text and span[-1].text[-1] != '.':
                continue
            # Stop before the next caption in side-by-side tables.
            index = self.indices[end - 1] + 1
            while index < len(self.words):
                word = self.words[index]
                if word.line != span[0].line or word.text.lower() in ('table', 'figure'):
                    break
                span.append(word)
                if word.text.endswith('.'):
                    break
                index += 1
            return boxes(span)
        return []

    def highlight(self, item):
        ref = item.get('paper_ref') or ''
        for text in passages(item):
            if re.search(r'\brows?\b', ref, re.I) and (rects := self.rows(text)):
                return {'kind': 'Row', 'rects': rects}
            if rects := self.passage(text):
                return {'kind': 'Passage', 'rects': rects}
        rects = [rect for label in labels(ref) for rect in self.caption(label)]
        if rects:
            return {'kind': 'Caption', 'rects': rects}
        for section in re.findall(r'(?:§|\bsection\s+)\s*([A-Z\d]+(?:\.\d+)*)\b', ref, re.I):
            for _, span in self.spans(tokens(section)):
                word = span[0]
                if word.text.rstrip('.') != section or word.left > .3:
                    continue
                heading = [w for w in self.words if w.left >= word.left and
                           abs(w.bottom - word.bottom) < (word.bottom - word.top) / 3]
                if len(heading) > 1:
                    return {'kind': 'Section', 'rects': boxes(heading)}
        return None
