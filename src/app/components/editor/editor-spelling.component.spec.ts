import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import nspell from 'nspell';
import { EditorSpellingComponent } from './editor-spelling.component';
import { BookStore } from '../../store/book.store';
import { ThesaurusService } from '../../services/thesaurus.service';
import { SpellCheckService } from '../../services/spell-check.service';
import { PersonalConfigService } from '../../services/personal-config.service';
import { EditorComponent } from './editor.component';

@Component({ imports: [EditorSpellingComponent], template: `
  <section><app-editor-spelling />
    <p contenteditable="true" spellcheck="false" data-libria-spelling>holaa mundo</p>
    <p contenteditable="true" spellcheck="false" data-libria-spelling>otrooo</p>
    <code contenteditable="true" spellcheck="false">codigoerroneo</code>
    <div class="dropcap-spelling-overlay"></div>
  </section>` })
class Host {}

describe('editor spelling', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function setup() {
    const engine = nspell('SET UTF-8\n', '2\nhola\nmundo\n');
    const highlights = new Map<string, Set<Range>>();
    vi.stubGlobal('Highlight', class extends Set<Range> { constructor(...ranges: Range[]) { super(ranges); } });
    vi.stubGlobal('CSS', { highlights });
    const spelling = { revision: signal(0), loadDictionary: vi.fn(async () => engine),
      addWord: vi.fn(async (word: string) => { engine.add(word); return true; }) };
    TestBed.configureTestingModule({ imports: [Host, TranslateModule.forRoot()],
      providers: [{ provide: SpellCheckService, useValue: spelling }] });
    const preferences = TestBed.inject(PersonalConfigService);
    vi.spyOn(preferences, 'load').mockReturnValue({ ...preferences.load(), spellcheck: true });
    vi.spyOn(preferences, 'save').mockImplementation(() => {});
    const store = TestBed.inject(BookStore);
    store.createNewProject();
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const component = fixture.debugElement.query(By.directive(EditorSpellingComponent)).componentInstance as EditorSpellingComponent;
    // The dictionary is loaded outside Angular's fixture stability checks.
    await vi.waitFor(() => {
      component.refresh();
      expect(highlights.get('libria-spelling')?.size).toBe(2);
    });
    return { fixture, component, store, spelling, highlights };
  }

  it('highlights all editable blocks while leaving code, text, and markup intact', async () => {
    const { fixture, component, store, highlights } = await setup();
    const before = fixture.nativeElement.querySelector('section').innerHTML;
    expect([...highlights.get('libria-spelling')!].map(range => range.toString())).toEqual(['holaa', 'otrooo']);
    expect(fixture.nativeElement.querySelector('section').innerHTML).toBe(before);
    store.updateTweak('spellcheck', false);
    await fixture.whenStable();
    component.refresh();
    expect(highlights.get('libria-spelling')!.size).toBe(0);
  });

  it('updates a changed block without replacing highlights in other blocks', async () => {
    const { fixture, component, highlights } = await setup();
    const highlight = highlights.get('libria-spelling')!;
    const [, untouched] = highlight;
    const first = fixture.nativeElement.querySelector('p') as HTMLElement;
    first.textContent = 'hola';
    component.refresh();
    expect(highlights.get('libria-spelling')).toBe(highlight);
    expect([...highlight]).toEqual([untouched]);
    first.nextElementSibling!.remove();
    component.refresh();
    expect(highlight.size).toBe(0);
  });

  it('places drop-cap underlines at the laid-out text and restores ordinary highlights when disabled', async () => {
    const { fixture, component, highlights } = await setup();
    const element: HTMLElement = fixture.nativeElement.querySelector('p');
    const overlay: HTMLElement = fixture.nativeElement.querySelector('.dropcap-spelling-overlay');
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 300, 200));
    const [range] = highlights.get('libria-spelling')!;
    range.getClientRects = () => [new DOMRect(90, 50, 45, 18)] as unknown as DOMRectList;

    element.classList.add('bk-first', 'has-dropcap');
    component.refresh();
    await vi.waitFor(() => expect(component.dropCapMarks()).toEqual([{ left: 70, top: 37, width: 45 }]));
    expect([...highlights.get('libria-spelling')!].map(item => item.toString())).toEqual(['otrooo']);

    element.classList.remove('has-dropcap');
    component.refresh();
    await vi.waitFor(() => expect(component.dropCapMarks()).toEqual([]));
    expect(highlights.get('libria-spelling')!.has(range)).toBe(true);
  });

  it('offers dictionary suggestions on right click and supports ignoring and adding words', async () => {
    const { fixture, component, spelling, highlights } = await setup();
    const [range, otherRange] = highlights.get('libria-spelling')!;
    const element = fixture.nativeElement.querySelector('p') as HTMLElement;
    range.getClientRects = () => [{ left: 10, right: 50, top: 10, bottom: 30 }] as unknown as DOMRectList;
    const event = new MouseEvent('contextmenu', { clientX: 20, clientY: 20, cancelable: true });
    Object.defineProperty(event, 'target', { value: element, configurable: true });
    component.contextMenu(event);
    expect(event.defaultPrevented).toBe(true);
    expect(component.suggestions()).toContain('hola');
    await component.addWord();
    expect(spelling.addWord).toHaveBeenCalledWith('holaa');
    expect(component.menu()).toBeNull();
    expect([...highlights.get('libria-spelling')!].map(item => item.toString())).toEqual(['otrooo']);
    const [remaining] = highlights.get('libria-spelling')!;
    remaining.getClientRects = range.getClientRects;
    Object.defineProperty(event, 'target', { value: otherRange.startContainer.parentElement });
    component.contextMenu(event);
    component.ignore();
    component.refresh();
    expect(highlights.get('libria-spelling')!.size).toBe(0);
    expect(component.menu()).toBeNull();
    fixture.destroy();
    expect(highlights.has('libria-spelling')).toBe(false);
  });

  it('looks up selected text and replaces it even when spellcheck is off', async () => {
    const { fixture, component, store } = await setup();
    store.updateTweak('spellcheck', false);
    await fixture.whenStable();
    const lookup = vi.spyOn(TestBed.inject(ThesaurusService), 'lookup').mockResolvedValue([
      { label: '', synonyms: [{ label: 'universo (figurado)', replacement: 'universo' }] },
    ]);
    const correction = vi.fn();
    component.correction.subscribe(correction);

    const element = fixture.nativeElement.querySelector('p') as HTMLElement;
    const range = document.createRange();
    range.setStart(element.firstChild!, 5);
    range.setEnd(element.firstChild!, 11);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);

    const shortcut = new KeyboardEvent('keydown', { key: 'F7', ctrlKey: true, bubbles: true, cancelable: true });
    element.dispatchEvent(shortcut);
    await fixture.whenStable();
    expect(shortcut.defaultPrevented).toBe(true);
    expect(lookup).toHaveBeenCalledWith(store.documentLang(), ' mundo');
    const dialog: HTMLElement = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(dialog.querySelector('input')?.value).toBe(' mundo');
    dialog.querySelector<HTMLButtonElement>('.thesaurus-results button')!.click();
    expect(correction).toHaveBeenCalledWith(expect.objectContaining({ word: ' mundo', replacement: ' universo' }));
    window.getSelection()!.removeAllRanges();
  });

  it('lets Android select natively and opens spelling and synonyms for that selection', async () => {
    const { fixture, component, store } = await setup();
    vi.stubGlobal('isTauri', true);
    vi.stubGlobal('__TAURI_OS_PLUGIN_INTERNALS__', { platform: 'android' });
    const lookup = vi.spyOn(TestBed.inject(ThesaurusService), 'lookup').mockResolvedValue([]);
    const element = fixture.nativeElement.querySelector('p') as HTMLElement;
    const press = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    element.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(false);

    const range = document.createRange();
    range.setStart(element.firstChild!, 0);
    range.setEnd(element.firstChild!, 5);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const spelling = new CustomEvent('libria-word-action', { detail: 'spelling', cancelable: true });
    window.dispatchEvent(spelling);
    expect(spelling.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(component.suggestions()).toContain('hola'));
    expect(component.menu()?.mobile).toBe(true);
    component.dismiss();
    // Android can update or collapse the selection as its native toolbar closes.
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    window.dispatchEvent(new CustomEvent('libria-word-action', { detail: 'synonyms', cancelable: true }));
    expect(lookup).toHaveBeenCalledWith(store.documentLang(), 'holaa');
    window.getSelection()!.removeAllRanges();
  });

  it('corrects only the clicked occurrence, preserves emphasis, and supports undo', async () => {
    const engine = nspell('SET UTF-8\n', '2\nhola\nmundo\n');
    TestBed.configureTestingModule({ imports: [EditorComponent, TranslateModule.forRoot()],
      providers: [{ provide: SpellCheckService, useValue: {
        revision: signal(0), isAvailable: false, loadDictionary: vi.fn(async () => engine),
      } }] });
    const store = TestBed.inject(BookStore);
    store.createNewProject();
    store.updateChapterBlock(store.activeChapterId(), 1, 'holaa holaa', '<em>holaa</em> holaa');
    const fixture = TestBed.createComponent(EditorComponent);
    await fixture.whenStable();
    const element = fixture.nativeElement.querySelector('[data-libria-spelling].bk-p') as HTMLElement;
    Object.defineProperty(element, 'innerText', { configurable: true, get: () => element.textContent });
    const range = document.createRange();
    range.selectNodeContents(element.querySelector('em')!);
    fixture.componentInstance.applySpellingCorrection({ word: 'holaa', element, range, replacement: 'hola' });
    expect(store.activeChapter()!.body[1].text).toBe('hola holaa');
    expect(store.activeChapter()!.body[1].html).toContain('<em>hola</em> holaa');
    fixture.componentInstance.onKeyDown(store.activeChapterId(), 1,
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true }), element);
    expect(store.activeChapter()!.body[1].text).toBe('holaa holaa');
  });
});
