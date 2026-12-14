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
    return filename, base64.b64encode(data).decode('ascii')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalog', type=Path, default=ROOT / 'data/atlas-face-catalog.json')
    parser.add_argument('--faces-dir', type=Path, help='Use local face images for a test pack')
    parser.add_argument('--output', type=Path)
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
            with sync_playwright() as playwright, ThreadPoolExecutor(max_workers=6) as pool:
                executable = os.environ.get('CHROMIUM_PATH')
                browser = playwright.chromium.launch(**({'executable_path': executable} if executable else {}))
                page = browser.new_page()
                page.goto(f'http://127.0.0.1:{server.server_port}/license.txt')
                faces = []
                for start in range(0, len(filenames), 48):
                    result = list(pool.map(
                        functools.partial(read_face, directory=args.faces_dir), filenames[start:start + 48]
                    ))
                    faces.extend(page.evaluate('''async rows => {
                        const {faceIconReference} = await import('./workflow-images.js');
                        return Promise.all(rows.map(async ([filename, base64]) => {
                            const raw = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
                            const {sourceSha256, feature} = await faceIconReference(new File([raw], filename), '1');
                            return {filename, sourceSha256, feature};
                        }));
                    }''', result))
                encoded = page.evaluate('''async ({catalogText, faces}) => {
                    const {encodeAtlasFacePack, decodeAtlasFacePack} = await import('./atlas-face-pack.js');
                    const pack = await encodeAtlasFacePack(catalogText, faces);
                    const decoded = await decodeAtlasFacePack(pack.buffer, catalogText, faces.map(face => face.filename));
                    if (JSON.stringify(decoded) !== JSON.stringify(faces)) {
                        throw new Error('Decoded references do not match the original references');
                    }
                    return btoa(Array.from(pack, byte => String.fromCharCode(byte)).join(''));
                }''', {'catalogText': catalog_text, 'faces': faces})
                browser.close()
        finally:
            server.shutdown()
    contents = base64.b64decode(encoded, validate=True)
    output.write_bytes(contents)
    print(f'{len(faces)} references verified, {len(contents):,} bytes')


if __name__ == '__main__':
    main()
