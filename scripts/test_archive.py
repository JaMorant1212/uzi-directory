"""Run with python -m unittest discover -s scripts from the repository root."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import sync_genius as sync


class ArchiveImport(unittest.TestCase):
    def setUp(self):
        self.data = dict(songs=[], vocabulary=[], searchWords=[], rankings=[])
        self.tracks = [dict(id='song', title='Trial', status='Unreleased')]
        self.state = dict(pending=[], partial=[], geniusCursor=7)
        self.pages = {'song': 17}
        self.entry = dict(id=17, url='https://genius.com/songs/17',
                          lyrics='[Test]\n' + ' '.join('term%d' % i for i in range(60)))

    def apply(self, **kwargs):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'export.json'
            path.write_text(json.dumps({'songs': [{**self.entry, **kwargs}]}))
            with patch.object(sync, 'urlopen', side_effect=AssertionError('Network access')):
                return sync.refresh(self.data, self.pages, self.state, 20, None,
                                    self.tracks, sync.read_archive(path))[1]

    def test_offline_repeat_and_extension(self):
        self.assertEqual(self.apply(), [17])
        self.assertEqual(self.apply(), [])
        old = self.data['songs'][0][-1]
        self.assertEqual(self.apply(lyrics=self.entry['lyrics'] + ' extra example'), [17])
        self.assertEqual(len(self.data['songs']), 1)
        self.assertEqual(self.data['previousLyrics'][0][-1], old)
        self.assertEqual(self.state['geniusCursor'], 7)
        self.assertNotIn('geniusRefresh', self.data)

    def test_reject_missing_or_mismatched_data(self):
        for text in ('Lyrics not found', 'Lyrics from snippets ', 'Access denied'):
            self.assertEqual(self.apply(lyrics=text + self.entry['lyrics']), [])
        self.assertEqual(self.apply(track_id='wrong'), [])
        self.assertEqual(self.data['songs'], [])
        with self.assertRaises(ValueError):
            self.apply(url='https://genius.com/songs/18')
        self.assertEqual(self.apply(), [17])
        self.assertEqual(self.apply(lyrics='unrelated recording ' * 50), [])
        self.assertEqual(self.apply(lyrics='shorter text'), [])

    def test_missing_correction_or_ambiguous_page(self):
        self.data['corrections'] = [dict(id='song', word='pescatarian')]
        self.assertEqual(self.apply(), [])
        self.tracks.append(dict(id='demo', title='Trial (demo)', status='Unreleased'))
        self.pages['demo'] = 17
        self.assertEqual(self.apply(lyrics=self.entry['lyrics'] + ' pescatarian'), [])
        self.assertEqual(self.data['songs'], [])
