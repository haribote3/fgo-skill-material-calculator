"""Generate the compact reference pack from the public JP Atlas Academy face catalog."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ASSET_ROOT = 'https://static.atlasacademy.io/JP/Faces/'
MAX_IMAGE_BYTES = 4 * 1024 * 1024
PUBLISHABLE_PACK = ROOT / 'data/atlas-face-pack.bin'


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def read_face(filename, directory):
    if directory is not None:
        with (directory / filename).open('rb') as response:
            data = response.read(MAX_IMAGE_BYTES + 1)
    else:
        with urlopen(ASSET_ROOT + filename, timeout=20) as response:
            data = response.read(MAX_IMAGE_BYTES + 1)
    if not data or len(data) > MAX_IMAGE_BYTES:
        raise ValueError(f'Invalid face image size: {filename}')
    return filename, data


def verify_gallery(browser, origin, catalog_text, directory, pack, count):
    """Compare the reference records returned by both routes in fresh browser contexts."""
    def load(use_pack, worker):
        requests = []
        context = browser.new_context()
        try:
            def face_route(route):
                filename = route.request.url.removeprefix(ASSET_ROOT)
                if not re.fullmatch(r'f_\d+(?:_group)?\.png', filename):
                    route.abort()
                    return
                requests.append(filename)
                route.fulfill(path=directory / filename, content_type='image/png',
                              headers={'access-control-allow-origin': '*'})

            context.route(origin + '/atlas-face-catalog.json',
                          lambda route: route.fulfill(body=catalog_text, content_type='application/json'))
            context.route(origin + '/atlas-face-pack.bin', lambda route: route.fulfill(
                status=200 if use_pack else 404, body=pack if use_pack else b'',
                content_type='application/octet-stream'))
            context.route(ASSET_ROOT + '*', face_route)
            page = context.new_page()
            page.goto(origin + '/license.txt')
            gallery = page.evaluate('''async worker => {
                const {atlasFaceGalleryInWorker, loadAtlasFaceGallery} = await import('./atlas-face-gallery.js');
                if (worker && (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined'))
                    throw new Error('Worker and OffscreenCanvas are required for the comparison');
                const load = worker ? atlasFaceGalleryInWorker : loadAtlasFaceGallery;
                return load(() => {}, new AbortController().signal);
            }''', worker)
        finally:
            context.close()
        if gallery['partial'] or gallery['missing']:
            raise ValueError('The gallery did not load every face')
        expected = 0 if use_pack else count
        if len(requests) != expected or len(set(requests)) != expected:
            raise ValueError(f'Expected {expected} face image requests, received {len(requests)}')
        return gallery['references']

    original = load(False, False)
    for worker in (False, True):
        packed = load(True, worker)
        legacy = load(False, worker) if worker else original
        if original != legacy or legacy != packed:
            raise ValueError('The packed gallery or Worker differs from the image-based gallery')
    print(f'Gallery parity (main thread and Worker): {len(original):,} matching references; PNG requests {count:,} -> 0')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalog', type=Path, default=ROOT / 'data/atlas-face-catalog.json')
    parser.add_argument('--faces-dir', type=Path, help='Use local face images for a test pack')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--verify-legacy', action='store_true', help='Compare gallery results with individual PNG loading')
    args = parser.parse_args()
    output = (args.output or PUBLISHABLE_PACK).resolve()
    if args.faces_dir is not None and (
        output == PUBLISHABLE_PACK.resolve() or output.is_relative_to((ROOT / 'dist').resolve())
    ):
        parser.error('--faces-dir requires a test --output outside the build directory')
    catalog_text = args.catalog.read_bytes().decode('utf-8')
    catalog = json.loads(catalog_text)
    filenames = sorted({name for group in catalog['servants'].values() for name in group})
    if catalog['schemaVersion'] != 1 or not filenames or any(
        not re.fullmatch(r'f_\d+(?:_group)?\.png', name) for name in filenames
    ):
        raise ValueError('Invalid JP face catalog')
    dist = ROOT / 'dist'
    if not (dist / 'atlas-face-pack.js').is_file():
        raise FileNotFoundError('Run npm run build before generating the face pack')
    with ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(dist))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright, ThreadPoolExecutor(max_workers=6) as pool, TemporaryDirectory() as temporary:
                executable = os.environ.get('CHROMIUM_PATH')
                browser = playwright.chromium.launch(**({'executable_path': executable} if executable else {}))
                page = browser.new_page()
                origin = f'http://127.0.0.1:{server.server_port}'
                page.goto(origin + '/license.txt')
                faces = []
                comparison_directory = args.faces_dir or Path(temporary)
                for start in range(0, len(filenames), 48):
                    result = list(pool.map(
                        functools.partial(read_face, directory=args.faces_dir), filenames[start:start + 48]
                    ))
                    if args.verify_legacy and args.faces_dir is None:
                        for filename, raw in result:
                            (comparison_directory / filename).write_bytes(raw)
                    faces.extend(page.evaluate('''async rows => {
                        const {faceIconReference} = await import('./workflow-images.js');
                        return Promise.all(rows.map(async ([filename, base64]) => {
                            const raw = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
                            const {sourceSha256, feature} = await faceIconReference(new File([raw], filename), '1');
                            return {filename, sourceSha256, feature};
                        }));
                    }''', [[filename,base64.b64encode(raw).decode('ascii')] for filename,raw in result]))
                encoded = page.evaluate('''async ({catalogText, faces}) => {
                    const {encodeAtlasFacePack, decodeAtlasFacePack} = await import('./atlas-face-pack.js');
                    const pack = await encodeAtlasFacePack(catalogText, faces);
                    const decoded = await decodeAtlasFacePack(pack.buffer, catalogText, faces.map(face => face.filename));
                    if (JSON.stringify(decoded) !== JSON.stringify(faces)) {
                        throw new Error('Decoded references do not match the original references');
                    }
                    return btoa(Array.from(pack, byte => String.fromCharCode(byte)).join(''));
                }''', {'catalogText': catalog_text, 'faces': faces})
                contents = base64.b64decode(encoded, validate=True)
                if args.verify_legacy:
                    verify_gallery(browser, origin, catalog_text, comparison_directory, contents, len(faces))
                browser.close()
        finally:
            server.shutdown()
    output.write_bytes(contents)
    print(f'{len(faces)} references verified, {len(contents):,} bytes')


if __name__ == '__main__':
    main()
