import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { NotebookComponent } from './notebook.component';
import { FileService } from '../../services/file.service';
import { Entry, mentionOffset, validateNotebook } from '../../models/notebook';
import { BookStore } from '../../store/book.store';

describe('writing notebook', () => {
  let panel: NotebookComponent;
  let store: InstanceType<typeof BookStore>;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot(), NotebookComponent] });
    store = TestBed.inject(BookStore);
    store.createNewProject();
    panel = TestBed.createComponent(NotebookComponent).componentInstance;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });
  it('keeps research out of the manuscript and round-trips all pages', () => {
    const files = TestBed.inject(FileService);
    const initial = store.chapters();
    for (const page of panel.pages) panel.nb.add(page, { text: 'private ' + page });
    const doc = JSON.parse(files.documentContent());
    expect(doc.chapters).toEqual(initial);
    expect(doc.notebook).toHaveLength(5);
    store.createNewProject();
    expect(store.notebook()).toHaveLength(0);
    store.loadDocument(doc, files.assetService);
    expect(store.notebook()).toEqual(doc.notebook);
    delete doc.notebook;
    store.loadDocument(doc, files.assetService);
    expect(store.notebook()).toEqual([]);
  });
  it('copies sanitized rich snippets, shifts annotations and supports undo', () => {
    const c = store.chapters()[0];
    store.updateChapterBlock(c.id, 1, 'Base');
    store.addNote(c.id, 1, 'author', 'A', 'B');
    store.addFootnote(c.id, 1, 'foot', 'Footnote');
    panel.position.position.set({ chapterId: c.id, blockIndex: 0 });
    panel.nb.add('scrap', {
      text: 'Hola',
      parts: [{ text: 'Hola', html: '<b>Hola</b><script>alert(1)</script>' }],
    });
    const e = store.notebook()[0];
    const words = store.totalWords();
    panel.insert(e);
    expect(store.totalWords()).toBe(words + 1);
    expect(store.chapters()[0].body[1].html).toBe('<b>Hola</b>');
    expect(store.notes()[0].blockIndex).toBe(2);
    expect(store.chapters()[0].footnotes![0].blockIndex).toBe(2);
    store.undo();
    expect(store.notes()[0].blockIndex).toBe(1);
    expect(store.notebook()[0]).toEqual(e);
  });
  it('moves actual scene blocks with comments, footnotes and planning between chapters', () => {
    const first = store.chapters()[0];
    store.updateChapterBlock(first.id, 1, 'Uno');
    store.addNote(first.id, 1, 'author', 'A', 'B');
    store.addFootnote(first.id, 1, 'foot', 'Footnote');
    panel.editScene(panel.scenes()[0]);
    panel.patch(store.notebook()[0], { title: 'Escena', date: '1998-01-01' });
    store.addChapter('chapter');
    const second = store.activeChapter()!;
    store.updateChapterBlock(second.id, 1, 'Dos');
    const [source, destination] = panel.scenes();
    panel.move(source, destination);
    expect(store.chapters()[1].body.map((b) => b.text)).toContain('Uno');
    expect(store.chapters()[0].body.map((b) => b.text)).not.toContain('Uno');
    expect(store.notes()[0].chapterId).toBe(second.id);
    expect(store.chapters()[1].footnotes![0].content).toBe('Footnote');
    panel.switch('event');
    panel.nb.add('event', { date: '1980-01-01' });
    expect(panel.rows().map((e) => e.date)).toEqual(['1980-01-01', '1998-01-01']);
    expect(panel.anchor(panel.rows()[1])?.chapter.id).toBe(second.id);
    store.undo();
    expect(panel.anchor(panel.rows()[1])?.chapter.id).toBe(first.id);
  });
  it('renames explicit mentions only and restores offsets on undo and redo', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const c = store.chapters()[0];
    store.updateChapterBlock(c.id, 1, 'Ana Ana Ana', '<b>Ana</b> Ana Ana');
    for (const offset of [0, 8])
      panel.nb.add('mention', { text: 'Ana', blockId: c.body[1].id, entityId: 'ana', offset });
    panel.rename(store.notebook()[0], 'Elena');
    expect(store.chapters()[0].body[1].text).toBe('Elena Ana Elena');
    expect(store.notebook()[0].offset).toBe(10);
    store.undo();
    expect(store.notebook()[0].text).toBe('Ana');
    store.redo();
    expect(store.notebook()[0].text).toBe('Elena');
  });
  it('warns only for dated appearances after a recorded death', () => {
    store.addCharacter('Elena');
    const id = store.characters()[0].id;
    panel.nb.add('event', { deathOf: id, date: '1925-01-01' });
    const scene: Entry = { kind: 'scene', title: '', text: '', id: 's', cast: [id] };
    expect(panel.conflicts({ ...scene, date: '1924-01-01' })).toBe('');
    expect(panel.conflicts({ ...scene, date: '1926-01-01' })).toBe('Elena');
  });
  it('flags ambiguous anchors and rejects malformed notebook payloads', () => {
    const e: Entry = { id: 'm', kind: 'mention', text: 'Ana', title: '', offset: 0 };
    expect(mentionOffset('Soy Ana', e)).toBe(4);
    expect(mentionOffset('Soy Ana o Ana', e)).toBe(-1);
    expect(() => validateNotebook([e, e])).toThrow();
    expect(() => validateNotebook([{ ...e, parts: [null] }])).toThrow();
    expect(() => validateNotebook([{ ...e, image: 'https://example.org' }])).toThrow();
  });
});
