import tempfile
import unittest
from pathlib import Path

from dashboard import source_context


class QuoteComparison(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.path = self.root / 'evaluate.py'
        self.path.write_text('before()\n    if valid:\n        score(2)\n    save()\nafter()\n', encoding='utf-8')

    def compare(self, quote, start=2, end=4):
        item = {'file': self.path.name, 'line_start': start, 'line_end': end, 'quote': quote}
        return source_context(self.root, self.root, item)['comparison']

    def test_exact_and_common_indentation(self):
        self.assertEqual(self.compare('    if valid:\r\n        score(2)\r\n    save()\r\n')['kind'], 'exact')
        self.assertEqual(self.compare('if valid:\n    score(2)\nsave()\n')['kind'], 'indentation')

    def test_excerpt_uses_its_own_indent_and_absolute_line_numbers(self):
        self.assertEqual(self.compare('if valid:\n    score(2)\n', 1, 5),
                         {'kind': 'excerpt', 'start': 2, 'end': 3})
        self.assertEqual(self.compare('save()'), {'kind': 'excerpt', 'start': 4, 'end': 4})

    def test_drift_does_not_match(self):
        for quote in ('if valid:\n    score(1)\nsave()', 'if valid:\n    score(2)\n    save()',
                      'save()\nscore(2)', 'if valid:\nsave()', 'score', 'after()', '  '):
            with self.subTest(quote=quote):
                self.assertEqual(self.compare(quote)['kind'], 'different')

    def test_incomplete_citation_cannot_confirm_a_partial_match(self):
        self.assertEqual(self.compare('save()', end=6)['kind'], 'incomplete')
        self.path.write_text('a' * 4097, encoding='utf-8')
        self.assertEqual(self.compare('a' * 4096, 1, 1)['kind'], 'incomplete')


if __name__ == '__main__':
    unittest.main()
