#!/usr/bin/env python3
"""Regenerate the outlined icon font after adding icon names to src/.
Requires HarfBuzz with its subset library and the woff2 command-line tools.
"""
import ctypes as C
from ctypes.util import find_library
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'node_modules/material-symbols/material-symbols-outlined.woff2'
OUTPUT = ROOT / 'src/assets/material-symbols-outlined.woff2'

hb = C.CDLL(find_library('harfbuzz'))
subset = C.CDLL(find_library('harfbuzz-subset'))
pointer, uint = C.c_void_p, C.c_uint


def bind(library, name, result, *args):
    function = getattr(library, name)
    function.restype = result
    function.argtypes = args
    return function


blob_from_file = bind(hb, 'hb_blob_create_from_file_or_fail', pointer, C.c_char_p)
face_create = bind(hb, 'hb_face_create', pointer, pointer, uint)
font_create = bind(hb, 'hb_font_create', pointer, pointer)
buffer_create = bind(hb, 'hb_buffer_create', pointer)
buffer_destroy = bind(hb, 'hb_buffer_destroy', None, pointer)
buffer_add = bind(hb, 'hb_buffer_add_utf8', None, pointer, C.c_char_p, C.c_int, uint, C.c_int)
buffer_guess = bind(hb, 'hb_buffer_guess_segment_properties', None, pointer)
shape = bind(hb, 'hb_shape', None, pointer, pointer, pointer, uint)
glyph_infos = bind(hb, 'hb_buffer_get_glyph_infos', C.POINTER(uint), pointer, C.POINTER(uint))
set_add = bind(hb, 'hb_set_add', None, pointer, uint)
input_create = bind(subset, 'hb_subset_input_create_or_fail', pointer)
input_unicode_set = bind(subset, 'hb_subset_input_unicode_set', pointer, pointer)
input_glyph_set = bind(subset, 'hb_subset_input_glyph_set', pointer, pointer)
input_flags = bind(subset, 'hb_subset_input_set_flags', None, pointer, uint)
subset_face = bind(subset, 'hb_subset_or_fail', pointer, pointer, pointer)
face_blob = bind(hb, 'hb_face_reference_blob', pointer, pointer)
blob_data = bind(hb, 'hb_blob_get_data', pointer, pointer, C.POINTER(uint))


def icon_glyph(font, name):
    buffer = buffer_create()
    text = name.encode('ascii')
    buffer_add(buffer, text, len(text), 0, len(text))
    buffer_guess(buffer)
    shape(font, buffer, None, 0)
    count = uint()
    glyphs = glyph_infos(buffer, C.byref(count))
    glyph = glyphs[0] if count.value == 1 else 0
    buffer_destroy(buffer)
    return glyph


def main():
    # Include tokens from templates and TypeScript so computed icon names are
    # covered by their component literals as well as by literal HTML content.
    candidates = set()
    for file in (ROOT / 'src').rglob('*'):
        if file.suffix in ('.ts', '.html', '.scss') and not file.name.endswith('.spec.ts'):
            candidates.update(re.findall(r'\b[a-z][a-z0-9_]{1,}\b', file.read_text(encoding='utf-8')))

    with TemporaryDirectory() as directory:
        source = Path(directory) / SOURCE.name
        shutil.copyfile(SOURCE, source)
        subprocess.run(['woff2_decompress', source], check=True)
        face = face_create(blob_from_file(bytes(source.with_suffix('.ttf'))), 0)
        font = font_create(face)
        icons = {name: glyph for name in sorted(candidates) if (glyph := icon_glyph(font, name))}
        if not {'save', 'visibility', 'undo'} <= icons.keys():
            raise RuntimeError('The source font did not shape the expected icon ligatures')

        options = input_create()
        input_flags(options, 0x200)  # HB_SUBSET_FLAGS_NO_LAYOUT_CLOSURE
        for name, glyph in icons.items():
            set_add(input_glyph_set(options), glyph)
            for character in name:
                set_add(input_unicode_set(options), ord(character))
        face = subset_face(face, options)
        if not face:
            raise RuntimeError('HarfBuzz could not subset the icon font')
        subset_font = font_create(face)
        missing = [name for name in icons if not icon_glyph(subset_font, name)]
        if missing:
            raise RuntimeError(f'Missing icon ligatures: {missing}')

        length = uint()
        data = blob_data(face_blob(face), C.byref(length))
        result = Path(directory) / 'subset.ttf'
        result.write_bytes(C.string_at(data, length.value))
        subprocess.run(['woff2_compress', result], check=True)
        shutil.copyfile(result.with_suffix('.woff2'), OUTPUT)
        print(f'{len(icons)} ligatures, {OUTPUT.stat().st_size:,} bytes')


if __name__ == '__main__':
    main()
