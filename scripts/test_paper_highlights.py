import unittest

from paper_highlights import PageText, Word, words_from_bbox


class PaperHighlights(unittest.TestCase):
    def test_pdf_quote_across_lines(self):
        xml = b'''<html xmlns="http://www.w3.org/1999/xhtml"><page width="200" height="400">
            <line><word xMin="10" yMin="20" xMax="30" yMax="30">Mean</word>
                  <word xMin="35" yMin="20" xMax="65" yMax="30">error</word></line>
            <line><word xMin="10" yMin="40" xMax="40" yMax="50">0.25</word></line>
            </page></html>'''
        page = PageText(words_from_bbox(xml))
        result = page.highlight({'file': 'paper.pdf', 'quote': 'mean error 0.25'})
        self.assertEqual(result['kind'], 'Passage')
        self.assertEqual(len(result['rects']), 2)
        self.assertAlmostEqual(result['rects'][0][2], 55 / 200)
        self.assertAlmostEqual(result['rects'][1][1], 40 / 400)
        self.assertIsNone(page.highlight({'file': 'paper.pdf', 'quote': 'mean error 0.2'}))

    def test_ellipsis_leaves_omitted_words_unmarked(self):
        page = PageText([Word(t, 1, i / 10, .1, i / 10 + .08, .12)
                         for i, t in enumerate('lr = 10 −5 with linear warmup'.split())])
        item = {'file': 'train.py', 'paper_ref': 'p. 4 (“lr = 10^-5 … warmup”)'}
        left, right = page.highlight(item)['rects']
        self.assertLess(left[0] + left[2], .4)
        self.assertEqual(right[0], .6)
        item['paper_ref'] = 'p. 4 (“lr = 10^-5 … decay”)'
        self.assertIsNone(page.highlight(item))

    def test_adjacent_captions_do_not_bleed_into_each_other(self):
        page = PageText([Word(t, 0, i / 10, .2, i / 10 + .09, .22)
                         for i, t in enumerate('Table 1: Accuracy Table 10: Error'.split())])
        item = {'file': 'train.py', 'paper_ref': 'p. 2, Table 1'}
        result = page.highlight(item)
        self.assertEqual(result['kind'], 'Caption')
        self.assertLess(result['rects'][0][2], .3)
        item['paper_ref'] = 'p. 2, Table 2'
        self.assertIsNone(page.highlight(item))
        self.assertIsNone(PageText(words_from_bbox(b'')).highlight(item))

    def test_table_row_must_share_baseline(self):
        page = PageText([Word('Ours', 1, .1, .1, .2, .12), Word('Other', 2, .1, .2, .2, .22),
                         Word('Test', 3, .3, .1, .4, .12), Word('Train', 4, .3, .2, .4, .22)])
        item = {'file': 'train.py', 'paper_ref': "p. 2, 'Ours / Test' row"}
        self.assertEqual(page.highlight(item)['kind'], 'Row')
        item['paper_ref'] = "p. 2, 'Ours / Train' row"
        self.assertIsNone(page.highlight(item))


if __name__ == '__main__':
    unittest.main()
