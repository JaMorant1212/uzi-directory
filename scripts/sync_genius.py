"""Refresh known Genius songs in the shared lyric index. Run from the repo root."""
import argparse
from collections import Counter
import base64
import hashlib
import json
import re
import struct
import time
import unicodedata
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen


class Lyrics(HTMLParser):
    """Read only visible lyrics containers, preserving annotation text and line breaks."""
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.parts = []
        self.ignore = 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'noscript'):
            self.ignore += 1
        if self.ignore:
            return
        if tag == 'div':
            if self.depth or dict(attrs).get('data-lyrics-container') == 'true':
                self.depth += 1
        if self.depth and tag == 'br':
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'noscript'):
            self.ignore = max(0, self.ignore - 1)
        elif tag == 'div' and self.depth and not self.ignore:
            self.depth -= 1
            if not self.depth:
                self.parts.append('\n')

    def handle_data(self, data):
        if self.depth and not self.ignore:
            self.parts.append(data)


def transcription(html):
    parser = Lyrics()
    parser.feed(html)
    parser.close()
    text = ''.join(parser.parts)
    if parser.depth or re.search(r'(?i)\b(lyrics from (a )?snipp?et|lyrics will be available|unreleased lyrics)\b', text):
        return []
    return tokenize_lines(text)


def tokenize_lines(text):
    text = re.sub(r'\[[^\]]*\]', '\n', text)
    lines = []
    for line in text.splitlines():
        normalized = unicodedata.normalize('NFKC', line).lower().replace('’', "'")
        words = re.findall(r"[a-z0-9]+(?:'[a-z0-9]+)*", normalized)
        if words:
            lines.append([re.sub(r'^pescetarian(?=s?$|ism$)', 'pescatarian', w) for w in words])
    return lines


def encode(lines, data, word_ids, hashes):
    tokens = []
    for line in lines:
        if tokens:
            tokens.append(0)
        for word in line:
            if word not in word_ids:
                key = hashlib.sha256(word.encode()).hexdigest()[:16]
                if key not in hashes:
                    if len(hashes) >= 65535:
                        raise ValueError('Index word limit reached')
                    data['vocabulary'].append(key)
                    hashes[key] = len(data['vocabulary'])
                word_ids[word] = hashes[key]
            tokens.append(word_ids[word])
    return base64.b64encode(struct.pack(f'<{len(tokens)}H', *tokens)).decode('ascii')


def read_page(page):
    url = f'https://genius.com/songs/{page}'
    request = Request(url, headers={'User-Agent': 'UziDirectory/1.0 (+https://uzi-directory.vercel.app)'})
    with urlopen(request, timeout=15) as response:
        final = urlparse(response.url)
        if final.scheme != 'https' or final.hostname not in ('genius.com', 'www.genius.com'):
            raise ValueError('Unexpected destination')
        return transcription(response.read(5_000_000).decode('utf-8'))


def update_counts(data):
    """Recount the site's featured terms against current primary transcriptions."""
    ids = dict(data['searchWords'])
    for n, rows in enumerate(data.get('rankings', []), 1):
        terms = {tuple(ids[w] for w in phrase.split()): phrase for phrase, *_ in rows}
        mentions, recordings = Counter(), Counter()
        for *_, encoded in data['songs']:
            words = [t for t, in struct.iter_unpack('<H', base64.b64decode(encoded)) if t]
            phrases = zip(*(words[i:] for i in range(n)))
            counts = Counter(terms[p] for p in phrases if p in terms)
            mentions.update(counts)
            recordings.update(counts.keys())
        for row in rows:
            row[1:] = [mentions[row[0]], recordings[row[0]]]
        rows.sort(key=lambda row: -row[1])


def read_archive(path):
    """Read a local LyricsGenius artist/song export or reviewed Genius records.

    Each record has id, url (the Genius page), lyrics and optionally source
    (a permanent link to the archive) and track_id (a stricter catalog check).
    No network requests, including when a page is absent from the export.
    """
    raw = json.loads(path.read_text(encoding='utf-8-sig'))
    records = raw.get('songs', [raw]) if isinstance(raw, dict) else raw
    pages = {}
    for entry in records:
        page = int(entry['id'])
        url = urlparse(entry['url'])
        if page <= 0 or url.scheme != 'https' or url.netloc not in ('genius.com', 'www.genius.com'):
            raise ValueError(f'Invalid Genius URL for {page}')
        if url.path != f'/songs/{page}' and not re.fullmatch(r'/[^/]+-lyrics', url.path):
            raise ValueError(f'Invalid Genius song path for {page}')
        source = entry.get('source') or f'https://genius.com/songs/{page}'
        link = urlparse(source)
        if link.scheme != 'https' or not link.hostname or link.username or link.password:
            raise ValueError(f'Invalid archive citation for {page}')
        text = entry.get('lyrics') or ''
        if re.search(r'(?i)lyrics not found|no lyrics available|access denied|verify you are human|'
                     r'just a moment|captcha|tickets as low as|lyrics from (?:a )?snipp?et|'
                     r'lyrics will be available|unreleased lyrics|<html|<script', text):
            continue
        text = re.sub(r'(?i)^\s*\d+\s*contributors?[^\n]*?lyrics(?=\s|\[)', '', text)
        text = re.sub(r'(?i)you might also like|\d*embed\s*$', '\n', text)
        lines = tokenize_lines(text)
        if page in pages:
            raise ValueError(f'Duplicate page in export: {page}')
        if lines:
            pages[page] = (lines, source, entry.get('track_id'))
    return pages


def same_recording(old, lines, dictionary):
    """Require overlap across the existing text before extending a recording."""
    def triples(words):
        normalized = [w.replace("'", "") for w in words]
        return set(zip(normalized, normalized[1:], normalized[2:]))
    known = triples(dictionary.get(t, '?') for t, in struct.iter_unpack('<H', old) if t)
    proposed = triples(word for line in lines for word in line)
    return len(known) >= 8 and len(known & proposed) >= 0.55 * len(known)


def refresh(data, pages, state, limit, requested, tracks=(), archive=None):
    catalog = {row[0]: row for row in data['songs']}
    targets = {pages[key]: row for key, row in catalog.items() if key in pages}
    targets.update({row[0]: row for row in data.get('geniusSongs', [])})
    # Only add an absent recording on a unique, already matched catalog page.
    # Archive copies and unmatched versions must never create duplicate hits.
    active = [t for t in tracks if t.get('status') in ('Released', 'Unreleased')
              and t['id'] in pages]
    page_counts = Counter(pages[t['id']] for t in active)
    missing = {}
    for track in active:
        key = track['id']
        page = pages[key]
        if key not in catalog and page not in targets and page_counts[page] == 1:
            missing[page] = [key, track['title'], None, '']
    targets.update(missing)
    priority = [pages[x['id']] for x in state['pending'] if x['id'] in pages]
    priority += [pages[key] for key in state['partial'] if key in pages]
    priority += sorted(missing)
    if not targets:
        return 0, []
    queue = list(dict.fromkeys([p for p in priority if p in targets] + sorted(targets)))
    if archive is not None:
        queue = [p for p in queue if p in archive and (not requested or p == requested)]
        if requested and not queue:
            print(f'Genius {requested}: no matching archived transcription')
        queue = queue[:limit]
    elif requested:
        if requested not in targets:
            raise ValueError('Unknown Genius page')
        queue = [requested]
    else:
        # Rotate across the entire catalog, even when some pages stay unavailable.
        start = state.get('geniusCursor', 0) % len(queue)
        queue = (queue[start:] + queue[:start])[:limit]
    word_ids = dict(data['searchWords'])
    hashes = {key: i+1 for i, key in enumerate(data['vocabulary'])}
    changed = []
    dictionary = {i: w for w, i in data['searchWords']}
    checked = 0
    for page in queue:
        row = targets[page]
        if checked and archive is None:
            time.sleep(1.5)
        source = f'https://genius.com/songs/{page}'
        try:
            if archive is None:
                lines = read_page(page)
            else:
                lines, source, expected_id = archive[page]
                if expected_id is not None and expected_id != row[0]:
                    print(f'Genius {page}: different recording, skipped')
                    continue
        except HTTPError as error:
            if error.code in (401, 403, 429) or error.code >= 500:
                print(f'Genius {page}: HTTP {error.code}. Batch stopped.')
                break
            print(f'Genius {page}: HTTP {error.code}')
            checked += 1
            continue
        except (TimeoutError, URLError, ValueError) as error:
            print(f'Genius {page}: {error}. Batch stopped.')
            break
        checked += 1
        # Preserve longer transcriptions and never splice a fragment into another version.
        old = base64.b64decode(row[3])
        count = sum(map(len, lines))
        previous = sum(bool(token) for token, in struct.iter_unpack('<H', old))
        if count < max(previous, 40):
            print(f'Genius {page}: insufficient text, kept existing record')
            continue
        if archive is not None and previous:
            if count == previous or str(page) in data.get('geniusRefresh', {}):
                continue
            if not same_recording(old, lines, dictionary):
                print(f'Genius {page}: text differs from current recording, skipped')
                continue
        track_id = row[0]
        coverage = data.get('coverage', {}).get(track_id, {})
        if coverage.get('coverage') == 'guest verse':
            print(f'Genius {page}: requires individual vocal attribution')
            continue
        correction_words = {entry['word'] for entry in data.get('corrections', []) if entry['id'] == track_id}
        if not correction_words.issubset({word for line in lines for word in line}):
            print(f'Genius {page}: owner correction absent, review required')
            continue
        encoded = encode(lines, data, word_ids, hashes)
        if encoded == row[3] and str(page) in data.get('geniusRefresh', {}):
            continue
        if page in missing:
            data['songs'].append(row)
            catalog[track_id] = row
        if previous and row[3] != encoded:
            # Keep the older wording searchable separately, never concatenate verses.
            alternate = [track_id, page, row[2] if isinstance(track_id, str) else None, row[3]]
            prior = data.setdefault('previousLyrics', [])
            if alternate not in prior:
                prior.append(alternate)
        row[3] = encoded
        if isinstance(track_id, str):
            row[2] = source
            # Keep coverage conservative until a full-song / vocal review.
            data.setdefault('coverage', {})[track_id] = {
                **coverage, 'vocals': 'recording including featured artists',
                'attributionSource': row[2]
            }
        if archive is None:
            data.setdefault('geniusRefresh', {})[str(page)] = {
                'checkedOn': date.today().isoformat(), 'words': count, 'lines': len(lines)
            }
        else:
            data.setdefault('geniusArchive', {})[str(page)] = {
                'source': source, 'words': count, 'lines': len(lines)
            }
        changed.append(page)
    if archive is None and checked and not requested:
        state['geniusCursor'] = (start + checked) % len(targets)
    if changed:
        data['searchWords'] = sorted(word_ids.items())
        update_counts(data)
    return checked, changed


def write(path, data, pretty=False):
    temp = path.with_suffix('.tmp')
    options = {'indent': 2} if pretty else {'separators': (',', ':')}
    temp.write_text(json.dumps(data, ensure_ascii=False, **options) + ('\n' if pretty else ''))
    temp.replace(path)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--limit', type=int, help='Page limit (default 20 live or all offline)')
    parser.add_argument('--page', type=int)
    parser.add_argument('--archive', type=Path, help='Import a local Genius JSON export offline')
    args = parser.parse_args()
    index = Path('lyric-index.json')
    checkpoint = Path('lyric-sync-state.json')
    data = json.loads(index.read_text())
    pages = json.loads(Path('genius-links.json').read_text())
    state = json.loads(checkpoint.read_text())
    tracks = json.loads(Path('tracks.json').read_text())
    archive = read_archive(args.archive) if args.archive else None
    limit = args.limit if args.limit is not None else (20 if archive is None else len(archive))
    if limit < 1:
        parser.error('No pages to check')
    checked, changed = refresh(data, pages, state, limit, args.page, tracks, archive)
    if changed:
        write(index, data)
    if not args.archive and checked and not args.page:
        write(checkpoint, state, pretty=True)
    print('Checked', checked, 'updated', changed)
    if not checked:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
