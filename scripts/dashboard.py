#!/usr/bin/env python3
"""Open a local PaperAudit review of an audit folder or findings JSON file."""

import argparse
from datetime import datetime, timezone
from functools import lru_cache
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
from textwrap import dedent
import threading
import webbrowser

from paper_highlights import PageText, labels, passages, words_from_bbox

ASSETS = Path(__file__).resolve().parent.parent / 'assets'
STATIC = {'': ('index.html', 'text/html'), 'review.css': ('review.css', 'text/css'),
          'prism.min.js': ('prism.min.js', 'text/javascript'),
          'theme.js': ('theme.js', 'text/javascript'),
          'review.js': ('review.js', 'text/javascript')}
DECISIONS = ('', 'confirmed', 'rejected', 'inconclusive')


def local_file(root, name):
    """Only serve regular files inside the selected root, including after symlinks."""
    if not root or Path(name).is_absolute():
        return None
    try:
        path = (root / name).resolve()
        if path.is_relative_to(root) and path.is_file():
            return path
    except (OSError, RuntimeError, ValueError):
        return None


def read_text(root, name):
    file = local_file(root, name)
    return file.read_text(encoding='utf-8', errors='replace') if file else ''


def locate_repo(root, explicit):
    if explicit:
        if not explicit.is_dir():
            raise ValueError(f'Not a directory: {explicit}')
        return explicit.resolve()
    code = root / 'code'
    if code.is_dir():
        repos = [p for p in code.iterdir() if p.is_dir() and not p.name.startswith('.')]
        if len(repos) == 1 and not (code / '.git').exists():
            return repos[0].resolve()
        return code.resolve()


def compare_quote(lines, start, quote):
    """Compare whole lines within the citation, preserving relative indentation."""
    quote = quote.replace('\r\n', '\n').removesuffix('\n')
    if not quote.strip():
        return {'kind': 'different'}
    size = quote.count('\n') + 1
    if size == len(lines):
        cited = '\n'.join(lines)
        if cited == quote:
            return {'kind': 'exact'}
        if dedent(cited) == dedent(quote):
            return {'kind': 'indentation'}
    elif size < len(lines):
        normalized = dedent(quote)
        first = quote.partition('\n')[0].lstrip(' \t')
        for offset in range(len(lines) - size + 1):
            if lines[offset].lstrip(' \t') != first:
                continue
            if dedent('\n'.join(lines[offset:offset + size])) == normalized:
                return {'kind': 'excerpt', 'start': start + offset, 'end': start + offset + size - 1}
    return {'kind': 'different'}


def source_context(root, repo, item):
    name = item['file']
    start = item.get('line_start') or item.get('csv_row')
    end = item.get('line_end') or start
    if not start or name.startswith(('http://', 'https://')) or name.endswith('.pdf'):
        return None
    if name.startswith('_audit_code/'):
        base = root / '_audit_code'
        name = name.removeprefix('_audit_code/')
    elif name.startswith('out/'):
        base = root / '_audit_code'
    else:
        base = repo
    path = local_file(base, name)
    if not path or path.stat().st_size > 8 * 1024 * 1024:
        return None
    first = max(1, start - 18)
    lines = []
    truncated = False
    with path.open(encoding='utf-8', errors='replace') as stream:
        for number, line in enumerate(stream, 1):
            if number > end + 18 or len(lines) >= 400:
                break
            if number >= first:
                line = line.removesuffix('\n')
                if start <= number <= end and len(line) > 4096:
                    truncated = True
                lines.append(line[:4096])
    if len(lines) <= start - first:
        return None
    if truncated or len(lines) <= end - first:
        comparison = {'kind': 'incomplete'}
    else:
        comparison = compare_quote(lines[start-first:end-first+1], start, item['quote'])
    return {'lines': lines, 'first': first, 'start': start, 'end': end, 'comparison': comparison}


def poppler(*args):
    try:
        return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              check=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return b''


class Paper:
    def __init__(self, root, name):
        self.pdf = local_file(root, name)
        text = read_text(root, Path(name).stem + '_text.txt')
        if self.pdf and '\f' not in text and shutil.which('pdftotext'):
            text = poppler('pdftotext', '-layout', str(self.pdf), '-').decode('utf-8', 'replace') or text
        self.pages = text.rstrip('\f').split('\f') if text else []
        self.preview = bool(self.pdf and shutil.which('pdftoppm'))
        self.count = len(self.pages)
        if self.pdf and shutil.which('pdfinfo'):
            info = poppler('pdfinfo', str(self.pdf))
            if found := re.search(rb'(?m)^Pages:\s+(\d+)', info):
                self.count = int(found[1])
        self.normalized = [' '.join(p.lower().split()) for p in self.pages]

    def locate(self, item):
        ref = item.get('paper_ref') or ''
        if found := re.search(r'\b(?:pp?\.|pages?\b)\s*(\d+)', ref, re.I):
            page = int(found[1])
            if 1 <= page <= self.count:
                return page, 'Cited page'
        terms = [*passages(item), ref, *(label + ':' for label in labels(ref)),
                 *re.findall(r'\b(?:table|fig(?:ure)?\.?|section)\s+[\w.]+', ref, re.I)]
        for term in terms:
            key = ' '.join(term.lower().split()).strip(' .,')
            if len(key) >= 4:
                for number, page in enumerate(self.normalized, 1):
                    if key in page:
                        return number, 'Possible match'
        return 1, 'No page match'

    @lru_cache(maxsize=8)
    def page_text(self, page):
        xml = poppler('pdftotext', '-bbox-layout', '-f', str(page), '-l', str(page), str(self.pdf), '-')
        return PageText(words_from_bbox(xml))

    @lru_cache(maxsize=4)
    def image(self, page):
        return poppler('pdftoppm', '-f', str(page), '-l', str(page), '-singlefile',
                       '-scale-to', '1800', '-png', str(self.pdf))


class Audit:
    def __init__(self, path, repo):
        if path.is_dir():
            verified = path / 'findings_verified.json'
            path = verified if verified.is_file() else path / 'findings.json'
        root = path.parent
        data = json.loads(path.read_text(encoding='utf-8'))
        items = data.get('findings') if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise ValueError('Expected a findings JSON object with a findings array')
        title = re.search(r'(?im)^title:[ \t]*(.+)$', read_text(root, 'metadata.txt'))
        repo = locate_repo(root, repo)
        self.review_file = root / 'review.json'
        if self.review_file.is_symlink() or self.review_file == path:
            raise ValueError('review.json must be a separate, non-symlink review file')
        self.saved = {'version': 1, 'reviews': {}}
        if self.review_file.exists():
            self.saved = json.loads(self.review_file.read_text(encoding='utf-8'))
            if self.saved.get('version') != 1 or not isinstance(self.saved.get('reviews'), dict):
                raise ValueError('Unrecognized review.json; will not overwrite it')
        self.lock = threading.Lock()
        self.signatures = {}
        self.papers = {'paper': Paper(root, 'paper.pdf')}
        if any(i.get('file') == 'supplement.pdf' for i in items):
            self.papers['supplement'] = Paper(root, 'supplement.pdf')
        for item in items:
            key = item.get('id')
            if not isinstance(key, str) or not key or key in self.signatures:
                raise ValueError(f'Missing or duplicate finding id: {key!r}')
            for field in ('file', 'title', 'quote', 'claim', 'concern', 'resolution', 'severity', 'confidence'):
                if not isinstance(item.get(field), str):
                    raise ValueError(f'{key}: expected string {field}')
            signature = sha256(json.dumps(item, sort_keys=True).encode()).hexdigest()
            self.signatures[key] = signature
            item['source'] = source_context(root, repo, item)
            doc = 'supplement' if item['file'] == 'supplement.pdf' else 'paper'
            item['doc'] = doc
            paper = self.papers[doc]
            item['page'], item['match'] = paper.locate(item)
            item['highlight'] = None
            if paper.preview and item['match'] != 'No page match':
                item['highlight'] = paper.page_text(item['page']).highlight(item)
        self.payload = {
            'title': title[1].strip() if title else data.get('audit') or root.name,
            'input': path.name, 'repo': repo.name if repo else None, 'findings': items,
            'audit': read_text(root, 'audit.md'),
            'papers': {k: {'pdf': bool(v.pdf), 'preview': v.preview, 'count': v.count}
                       for k, v in self.papers.items()},
        }

    def snapshot(self):
        with self.lock:
            reviews = {key: entry for key, entry in self.saved['reviews'].items()
                       if key in self.signatures and entry['signature'] == self.signatures[key]}
            return {**self.payload, 'reviews': reviews}

    def save(self, update):
        key = update['id']
        decision = update['decision']
        note = update['note']
        if key not in self.signatures or decision not in DECISIONS or not isinstance(note, str):
            raise ValueError('Invalid review')
        entry = {'decision': decision, 'note': note, 'signature': self.signatures[key],
                 'updated': datetime.now(timezone.utc).isoformat()}
        with self.lock:
            pending = {**self.saved, 'reviews': {**self.saved['reviews'], key: entry}}
            with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=self.review_file.parent,
                                             delete=False) as tmp:
                json.dump(pending, tmp, ensure_ascii=False, indent=2)
                tmp.write('\n')
            Path(tmp.name).replace(self.review_file)
            self.saved = pending


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Keep the private URL and paper paths out of access logs.

    def route(self):
        if self.headers.get('Host') == self.server.host and self.path.startswith(self.server.prefix):
            return self.path[len(self.server.prefix):]

    def send(self, body, mime, status=200):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        route = self.route()
        audit = self.server.audit
        if route in STATIC:
            file, mime = STATIC[route]
            return self.send((ASSETS / file).read_bytes(), mime + '; charset=utf-8')
        if route == 'data':
            return self.send(json.dumps(audit.snapshot()).encode(), 'application/json')
        if found := re.fullmatch(r'(paper|supplement)(?:\.pdf|/(\d{1,6})\.(png|txt))', route or ''):
            paper = audit.papers.get(found[1])
            if paper and not found[2] and paper.pdf:
                return self.send(paper.pdf.read_bytes(), 'application/pdf')
            if paper and found[2] and 1 <= (page := int(found[2])) <= paper.count:
                if found[3] == 'txt' and page <= len(paper.pages):
                    return self.send(paper.pages[page-1].encode(), 'text/plain; charset=utf-8')
                if found[3] == 'png' and paper.preview and (image := paper.image(page)):
                    return self.send(image, 'image/png')
        self.send_error(404)

    def do_POST(self):
        if (self.route() != 'review' or self.headers.get('Origin') != 'http://' + self.server.host
                or self.headers.get('Content-Type') != 'application/json'):
            return self.send_error(403)
        try:
            length = int(self.headers['Content-Length'])
            if not 0 < length <= 256 * 1024:
                return self.send_error(413)
            self.server.audit.save(json.loads(self.rfile.read(length)))
        except (ValueError, KeyError, TypeError):
            return self.send_error(400)
        except OSError:
            return self.send_error(500, 'Cannot write review.json')
        self.send(b'{}', 'application/json')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('audit', type=Path, help='Paper workspace or findings JSON')
    parser.add_argument('--repo', type=Path, help='Checkout root for repo-relative citations')
    parser.add_argument('--port', type=int, default=0, help='Loopback port (default: auto)')
    parser.add_argument('--no-open', action='store_true', help='Print the URL without opening a browser')
    args = parser.parse_args()
    try:
        audit = Audit(args.audit.resolve(), args.repo)
        server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    except (OSError, ValueError, OverflowError) as exc:
        parser.error(str(exc))
    with server:
        server.host = f'127.0.0.1:{server.server_port}'
        server.prefix = '/' + secrets.token_urlsafe(24) + '/'
        server.audit = audit
        url = 'http://' + server.host + server.prefix
        print(f'PaperAudit · {audit.payload["input"]} · stop with Ctrl-C\n{url}', flush=True)
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
