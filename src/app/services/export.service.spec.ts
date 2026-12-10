import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import JSZip from 'jszip';
import { TranslateService } from '@ngx-translate/core';
import { ExportService } from './export.service';
import { BookStore } from '../store/book.store';
import { AssetService } from './asset.service';
import { HyphenService } from './hyphen.service';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDPsAAAAASUVORK5CYII=';

describe('export format regression', () => {
  let store: InstanceType<typeof BookStore>;
  let service: ExportService;
  let saved: { filename: string; bytes: Uint8Array };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );
    TestBed.configureTestingModule({
      providers: [
        { provide: TranslateService, useValue: { instant: (key: string) => key } },
        { provide: HyphenService, useValue: { hyphenateHtml: (html: string) => html } },
      ],
    });
    window.desktopAPI = {
      setSpellCheckerLanguage: vi.fn(async () => {}),
      saveExport: vi.fn(async (filename, bytes) => {
        saved = { filename, bytes };
      }),
      printFromHTML: vi.fn(async () => true),
    } as unknown as DesktopAPI;
    store = TestBed.inject(BookStore);
    store.createNewProject();
    store.loadDocument(
      {
        libriaVersion: '2.0.0',
        metadata: {
          ...store.book()!,
          title: 'Libro de prueba',
          author: 'Autora',
          authors: ['Autora'],
          isbn: '123',
          lang: 'es-MX',
        },
        preferences: { ...store.tweaks(), hyphenation: false },
        session: { lastActiveChapterId: 'one' },
        chapters: [
          {
            id: 'one',
            kind: 'chapter',
            title: 'Primero',
            number: 1,
            words: 10,
            forceOddPage: true,
            body: [
              { type: 'chapter-title', text: 'Primero' },
              {
                type: 'first-p',
                text: 'Texto con estilo',
                html: '<strong>Texto</strong> con <em>estilo</em>',
              },
              { type: 'p', text: 'Nota', html: 'Nota<sup data-fn="fn-one">[1]</sup>' },
              { type: 'scene-break' },
              { type: 'list-unordered', text: 'Uno Dos', html: '<li>Uno</li><li>Dos</li>' },
              { type: 'table', text: 'Celda', html: '<table><tr><td>Celda</td></tr></table>' },
              {
                type: 'image',
                src: 'img-test',
                width: 80,
                height: 80,
                caption: 'Imagen',
                rotation: 90,
                flipH: true,
              },
              { type: 'page-break' },
            ],
            footnotes: [{ id: 'fn-one', blockIndex: 2, content: 'Texto de nota' }],
          },
          {
            id: 'two',
            kind: 'chapter',
            title: 'Segundo',
            number: 2,
            words: 1,
            body: [{ type: 'p', text: 'Final' }],
          },
        ],
        assets: { 'img-test': png, cover: png },
      },
      TestBed.inject(AssetService),
    );
    service = TestBed.inject(ExportService);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    delete window.desktopAPI;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps the print composition used by preview and PDF', () => {
    const html = service.buildPrintHtml(
      store.book(),
      store.chapters(),
      store.tweaks(),
      store.bookFontFamily(),
      store.titleFontFamily(),
      undefined,
      TestBed.inject(AssetService).getAll(),
    );
    expect(html).toMatchSnapshot();
  });

  it.each(['epub', 'docx', 'odt'] as const)('keeps the %s archive contents', async (format) => {
    await {
      epub: () => service.exportEpub(),
      docx: () => service.exportDocx(),
      odt: () => service.exportOdt(),
    }[format]();
    expect(saved.filename).toBe(`Libro de prueba.${format}`);
    const zip = await JSZip.loadAsync(saved.bytes, { checkCRC32: true });
    const contents: Record<string, string> = {};
    for (const path of Object.keys(zip.files).sort()) {
      if (!zip.files[path].dir && /\.(?:xml|xhtml|opf|css)$/.test(path)) {
        const content = await zip.file(path)!.async('string');
        if (!path.endsWith('.css')) {
          const xml = new DOMParser().parseFromString(content, 'application/xml');
          expect(xml.querySelector('parsererror')?.textContent, path).toBeUndefined();
        }
        contents[path] = content.replace(/rId[a-zA-Z0-9_-]+/g, 'rId-STABLE');
      }
    }
    expect(contents).toMatchSnapshot();
    expect(store.isExporting()).toBe(false);
  });

  it('preserves both conversation styles and escaped message text in every export', async () => {
    store.insertBlock('one', 2, 'conversation');
    store.insertBlock('two', 0, 'conversation');
    const messages = [
      { sender: 'Nora <3', time: '23:48', text: '¿Estás ahí?\nEsto es importante.' },
      { sender: 'Iván', time: '', text: 'Sí & claro.' },
    ];
    store.updateConversation('one', 3, { style: 'classic', messages });
    store.updateConversation('two', 1, { style: 'bubbles', messages });
    expect(store.chapters()[0].words).toBeGreaterThan(10);

    await service.exportPdf();
    const [html] = vi.mocked(window.desktopAPI!.printFromHTML).mock.calls[0];
    const document = new DOMParser().parseFromString(html, 'text/html');
    expect(document.querySelectorAll('.kp-chat')).toHaveLength(2);
    expect(document.querySelector('.kp-chat--bubbles .kp-chat__message--outgoing')?.textContent).toContain('Nora <3 · 23:48');
    expect(document.querySelector('.kp-chat:not(.kp-chat--bubbles)')?.textContent).toContain('Sí & claro.');

    for (const [exportBook, file, style] of [
      [() => service.exportEpub(), 'OEBPS/chapters/two.xhtml', 'kp-chat--bubbles'],
      [() => service.exportDocx(), 'word/document.xml', 'w:shd'],
      [() => service.exportOdt(), 'content.xml', 'Chat_Outgoing'],
    ] as const) {
      await exportBook();
      const zip = await JSZip.loadAsync(saved.bytes);
      const content = await zip.file(file)!.async('string');
      const xml = new DOMParser().parseFromString(content, 'application/xml');
      expect(xml.querySelector('parsererror')).toBeNull();
      expect(content).toContain(style);
      expect(content).toContain('Nora &lt;3 · 23:48');
      expect(content).toContain('Sí &amp; claro.');
    }
  });

  it('sends the composed HTML and options to the native PDF engine', async () => {
    await service.exportPdf();
    expect(window.desktopAPI!.printFromHTML).toHaveBeenCalledWith(
      expect.stringContaining('Texto'),
      expect.objectContaining({ printBackground: true, displayHeaderFooter: false, author: 'Autora', title: 'Libro de prueba' }),
      'Libro de prueba.pdf',
    );
    expect(window.desktopAPI!.saveExport).not.toHaveBeenCalled();
    expect(store.isExporting()).toBe(false);
  });

  it('composes document choices for small caps and first-page furniture', () => {
    const compose = () => service.buildPrintHtml(store.book(), store.chapters(), store.tweaks(), store.bookFontFamily(), store.titleFontFamily());
    const original = compose();
    expect(original).toContain('font-variant: small-caps;');
    expect(original).toContain('@page :first');
    expect(original).toContain('.has-dropcap { display: block; orphans: 3; }');
    expect(original).toMatch(/\.kp-first \{[^}]*break-inside: auto;[^}]*widows: 2; orphans: 2;/);
    store.updateTweak('firstParagraphSmallCaps', false);
    store.updateTweak('hideFirstPageHeaderFooter', false);
    const changed = compose();
    expect(changed).toContain('font-variant: normal;');
    expect(changed).not.toContain('@page :first');
    expect(changed).toContain('content: counter(page)');
    // Loading an older document must restore its historical appearance,
    // rather than inheriting the previously opened document's switches.
    const legacyDocument = { libriaVersion: '2.1.0', metadata: store.book(), preferences: {}, chapters: store.chapters() };
    store.loadDocument(legacyDocument as any, TestBed.inject(AssetService));
    expect(store.tweaks.firstParagraphSmallCaps()).toBe(true);
    expect(store.tweaks.hideFirstPageHeaderFooter()).toBe(true);
  });

  it.each([
    { name: 'PDF', fontsHref: undefined, pagedPreview: false, display: 'block' },
    { name: 'Vivliostyle preview', fontsHref: 'https://libria.test/fonts.css', pagedPreview: true, display: 'block' },
    { name: 'browser columns', fontsHref: 'https://libria.test/fonts.css', pagedPreview: false, display: 'flow-root' },
  ])('keeps first-line styling compatible with $name', ({ fontsHref, pagedPreview, display }) => {
    const html = service.buildPrintHtml(
      store.book(), store.chapters(), store.tweaks(),
      store.bookFontFamily(), store.titleFontFamily(), fontsHref, {}, undefined, pagedPreview,
    );
    expect(html).toContain(`.has-dropcap { display: ${display}; orphans: 3; }`);
    expect(html).toContain('.kp-first::first-line {\n  font-variant: small-caps;');
    expect(html).toContain('.has-dropcap::first-letter {');
    expect(html).toContain('class="kp-first has-dropcap"');
  });

  it('passes all authors to PDF export and falls back to the legacy author field', async () => {
    store.updateBookMetadata({ authors: ['Autora', 'Coautor'] });
    await service.exportPdf();
    expect(window.desktopAPI!.printFromHTML).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ author: 'Autora, Coautor' }), 'Libro de prueba.pdf');
    expect(window.desktopAPI!.printFromHTML).toHaveBeenLastCalledWith(expect.stringContaining('<meta name="author" content="Autora, Coautor">'), expect.anything(), 'Libro de prueba.pdf');
    store.updateBookMetadata({ authors: [], author: 'Autor antiguo' });
    await service.exportPdf();
    expect(window.desktopAPI!.printFromHTML).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ author: 'Autor antiguo' }), 'Libro de prueba.pdf');
    expect(window.desktopAPI!.printFromHTML).toHaveBeenLastCalledWith(expect.stringContaining('<meta name="author" content="Autor antiguo">'), expect.anything(), 'Libro de prueba.pdf');
  });

  it('exports an inherited chapter illustration once and respects explicit opt-outs', async () => {
    const assets = TestBed.inject(AssetService);
    assets.set('heading-book', png);
    store.updateBookMetadata({ headingImage: { assetId: 'heading-book', width: 100, height: 40 } });
    store.updateChapterPlanning('two', { headingImage: null });

    const html = service.buildPrintHtml(
      store.book(), store.chapters(), store.tweaks(),
      store.bookFontFamily(), store.titleFontFamily(), undefined, assets.getAll(),
    );
    expect(html.match(/class="chapter-heading-image"/g)).toHaveLength(1);
    expect(html).toContain('width="100" height="40"');
    expect(html).toContain('data-libria-block="0:0"');

    await service.exportEpub();
    const epub = await JSZip.loadAsync(saved.bytes);
    expect(await epub.file('OEBPS/chapters/one.xhtml')?.async('string')).toContain('../images/img-heading-book.png');
    expect(await epub.file('OEBPS/chapters/two.xhtml')?.async('string')).not.toContain('chapter-heading-image');
    expect(await epub.file('OEBPS/content.opf')?.async('string')).toContain('href="images/img-heading-book.png"');
    expect(epub.file('OEBPS/images/img-heading-book.png')).not.toBeNull();

    await service.exportOdt();
    const odt = await JSZip.loadAsync(saved.bytes);
    expect(odt.file('Pictures/heading-book.png')).not.toBeNull();
    expect(await odt.file('content.xml')?.async('string')).toContain('xlink:href="Pictures/heading-book.png"');

    await service.exportDocx();
    const docx = await JSZip.loadAsync(saved.bytes);
    expect(await docx.file('word/document.xml')?.async('string')).toContain('cx="952500" cy="381000"');
  });

  it('honors chapter selection', async () => {
    store.updateExportPrefs({ exportMode: 'selection', selectedChapterIds: ['two'] });
    await service.exportEpub();
    const zip = await JSZip.loadAsync(saved.bytes);
    expect(zip.file('OEBPS/chapters/one.xhtml')).toBeNull();
    expect(zip.file('OEBPS/chapters/two.xhtml')).not.toBeNull();
  });
});
