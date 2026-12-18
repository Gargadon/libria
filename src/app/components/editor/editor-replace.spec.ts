import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorComponent } from './editor.component';
import { BookStore } from '../../store/book.store';

/** Simula lo que hace el navegador al escribir sobre una selección. */
function replaceSelection(paragraph: HTMLElement, from: number, to: number, text: string) {
  const current = paragraph.textContent ?? '';
  paragraph.textContent = current.slice(0, from) + text + current.slice(to);
  paragraph.dispatchEvent(new InputEvent('input', { bubbles: true }));
}

function select(paragraph: HTMLElement, from: number, to: number) {
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.setStart(paragraph.firstChild!, from);
  range.setEnd(paragraph.firstChild!, to);
  selection.removeAllRanges();
  selection.addRange(range);
}

describe('reemplazar texto escribiendo', () => {
  let store: InstanceType<typeof BookStore>;
  let fixture: ComponentFixture<EditorComponent>;
  let paragraph: HTMLElement;
  let chapterId = '';

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [
        EditorComponent,
        TranslateModule.forRoot({
          loader: { provide: TranslateLoader, useValue: { getTranslation: () => of({}) } },
        }),
      ],
    });
    store = TestBed.inject(BookStore);
    store.createNewProject();
    // These tests set focus explicitly. Cancel the deferred new-project cursor request.
    store.clearFocusBlock();
    chapterId = store.activeChapterId();
    store.updateChapterBlock(chapterId, 1, 'Hola mundo cruel');
    fixture = TestBed.createComponent(EditorComponent);
    await fixture.whenStable();
    paragraph = fixture.nativeElement.querySelector('.bk-p') as HTMLElement;
    Object.defineProperty(paragraph, 'innerText', {
      configurable: true,
      get: () => paragraph.textContent,
    });
    paragraph.focus();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    delete (document as any).execCommand;
    window.getSelection()?.removeAllRanges();
  });

  it('guarda el texto reemplazado sin revertirlo al repintar', async () => {
    vi.useFakeTimers();
    replaceSelection(paragraph, 5, 10, 'bello');
    await vi.advanceTimersByTimeAsync(250);

    expect(store.activeChapter()!.body[1].text).toBe('Hola bello cruel');

    TestBed.tick();
    expect(paragraph.textContent).toBe('Hola bello cruel');
  });

  it('no pisa lo que se está escribiendo cuando el foco está en otra superficie', () => {
    paragraph.textContent = 'Hola bello cruel y más';
    (document.activeElement as HTMLElement | null)?.blur?.();
    select(paragraph, 10, 10);

    store.updateChapterBlock(chapterId, 1, 'Hola bello cruel');
    fixture.detectChanges();

    expect(paragraph.textContent).toBe('Hola bello cruel y más');
  });

  it.each([true, false])('replaces the previous chapter DOM when switching with focus=%s', focused => {
    const original = store.activeChapter()!;
    const destination = { ...original, id: 'destination', title: 'Destino', body: original.body.map((b, i) => ({
      ...b, id: `destination-${i}`, text: i === 1 ? 'Párrafo del destino' : b.text, html: undefined,
    })) };
    store.setChapters([...store.chapters(), destination]);
    if (!focused) paragraph.blur();
    select(paragraph, 5, 5);
    store.setActiveChapter(destination.id);
    fixture.detectChanges();
    const target = fixture.nativeElement.querySelector('.bk-p') as HTMLElement;
    expect(target.textContent).toBe('Párrafo del destino');
    expect(store.activeChapter()!.body[1].text).toBe('Párrafo del destino');
    expect(store.chapters().find(c => c.id === original.id)!.body[1].text).toBe('Hola mundo cruel');
    expect(target).not.toBe(paragraph);
  });

  it('keeps pending input in its original chapter when switching and immediately typing', async () => {
    const original = store.activeChapter()!;
    const destination = { ...original, id: 'destination', title: 'Destino', body: original.body.map((b, i) => ({
      ...b, id: `destination-${i}`, text: i === 1 ? 'Párrafo del destino' : b.text, html: undefined,
    })) };
    store.setChapters([...store.chapters(), destination]);
    paragraph.textContent = 'Edición del origen';
    paragraph.dispatchEvent(new InputEvent('input', { bubbles: true }));
    store.setActiveChapter(destination.id);
    fixture.detectChanges();
    const target = fixture.nativeElement.querySelector('.bk-p') as HTMLElement;
    Object.defineProperty(target, 'innerText', { configurable: true, get: () => target.textContent });
    target.textContent = 'Edición del destino';
    target.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(store.chapters().find(c => c.id === original.id)!.body[1].text).toBe('Edición del origen');
    expect(store.activeChapter()!.body[1].text).toBe('Edición del destino');
  });

  it('acepta una comilla escrita sobre una selección', () => {
    const execCommand = vi.fn(() => true);
    (document as any).execCommand = execCommand;
    select(paragraph, 5, 10);

    const event = new KeyboardEvent('keydown', { bubbles: true, key: '"', cancelable: true });
    paragraph.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('insertText', false, '«');
  });

  it('sustituye la selección al pulsar Enter', () => {
    select(paragraph, 5, 10);
    paragraph.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', cancelable: true }));

    const body = store.activeChapter()!.body;
    expect(body[1].text).toBe('Hola ');
    expect(body[2].text).toBe(' cruel');
  });

  it('does not apply a queued split to a replacement editor', async () => {
    vi.useFakeTimers();
    select(paragraph, 5, 10);
    paragraph.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', cancelable: true }));
    fixture.destroy();

    store.createNewProject();
    const id = store.activeChapterId();
    store.updateChapterBlock(id, 1, 'Primer párrafo.');
    store.insertBlock(id, 1, 'p', 'Segundo párrafo.');
    fixture = TestBed.createComponent(EditorComponent);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(16);

    expect(Array.from(fixture.nativeElement.querySelectorAll('.bk-p'),
      (element: HTMLElement) => element.textContent)).toEqual(['Primer párrafo.', 'Segundo párrafo.']);
  });

  it('keeps the following paragraph visible after cutting a paragraph and pressing Backspace', async () => {
    paragraph.blur();
    window.getSelection()!.removeAllRanges();
    store.updateChapterBlock(chapterId, 1, 'Primer párrafo.');
    store.insertBlock(chapterId, 1, 'p', 'Segundo párrafo.');
    store.insertBlock(chapterId, 2, 'p', 'Tercer párrafo.');
    await fixture.whenStable();
    const cutParagraph = fixture.nativeElement.querySelectorAll('.bk-p')[1] as HTMLElement;
    Object.defineProperty(cutParagraph, 'innerText', {
      configurable: true, get: () => cutParagraph.textContent,
    });
    cutParagraph.focus();
    const range = document.createRange();
    range.selectNodeContents(cutParagraph);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    // Apply the browser's native cut, leaving its input update pending.
    range.deleteContents();
    range.collapse(true);
    cutParagraph.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteByCut' }));
    cutParagraph.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true, key: 'Backspace', cancelable: true,
    }));
    await fixture.whenStable();

    expect(store.activeChapter()!.body.slice(1).map(block => block.text))
      .toEqual(['Primer párrafo.', 'Tercer párrafo.']);
    expect(Array.from(fixture.nativeElement.querySelectorAll('.bk-p'),
      (element: any) => element.textContent)).toEqual(['Primer párrafo.', 'Tercer párrafo.']);
  });

});
