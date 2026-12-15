import { isAndroid } from '../../../android';
import { Component, ElementRef, HostListener, afterNextRender, afterRenderEffect, computed, effect, inject, output, signal, viewChild, DestroyRef } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import type NSpell from 'nspell';
import { BookStore } from '../../store/book.store';
import { ThesaurusSense, ThesaurusService } from '../../services/thesaurus.service';
import { SpellCheckService } from '../../services/spell-check.service';
import { SpellingRange, spellingAtPoint, spellingRanges } from './spelling-ranges';

export interface SpellingCorrection extends SpellingRange { replacement: string }

@Component({
  selector: 'app-editor-spelling',
  imports: [TranslateModule],
  template: `
    @if (menu(); as menu) {
      @if (lookupOpen()) {
        <section class="spelling-menu thesaurus" role="dialog" [attr.aria-label]="'thesaurus.title' | translate"
          [class.spelling-menu--mobile]="menu.mobile" [style.left.px]="menu.mobile ? null : menu.x" [style.top.px]="menu.mobile ? null : menu.y" (click)="$event.stopPropagation()">
          <header>
            <h2>{{ 'thesaurus.title' | translate }}</h2>
            <button type="button" (click)="closeLookup()">{{ 'thesaurus.close' | translate }}</button>
          </header>
          <form (submit)="$event.preventDefault(); search(query.value)">
            <input #query type="search" spellcheck="false" [value]="menu.item.word"
              [attr.aria-label]="'thesaurus.word' | translate">
            <button type="submit">{{ 'thesaurus.search' | translate }}</button>
          </form>
          @if (lookupState(); as state) {
            @if (state.status === 'ready' && state.senses.length) {
              <div class="thesaurus-results" role="region" [attr.aria-label]="'thesaurus.results' | translate">
                @for (sense of state.senses; track $index) {
                  <div class="thesaurus-sense">
                    @if (sense.label) { <p>{{ sense.label }}</p> }
                    @for (synonym of sense.synonyms; track synonym.replacement) {
                      <button type="button" [attr.aria-label]="'thesaurus.replace' | translate: { word: synonym.label }"
                        (click)="replace(synonym.replacement)">{{ synonym.label }}</button>
                    }
                  </div>
                }
              </div>
            } @else {
              <p class="thesaurus-status" role="status">{{ ('thesaurus.' + state.status) | translate }}</p>
            }
          }
        </section>
      } @else {
        <div class="spelling-menu" role="group" [attr.aria-label]="menu.item.word"
          [class.spelling-menu--mobile]="menu.mobile" [style.left.px]="menu.mobile ? null : menu.x" [style.top.px]="menu.mobile ? null : menu.y"
          (mousedown)="$event.preventDefault(); $event.stopPropagation()" (click)="$event.stopPropagation()">
          <strong>{{ menu.item.word }}</strong>
          @if (menu.checking) {
            <span role="status">{{ 'spellcheck.loading' | translate }}</span>
          } @else if (menu.misspelled) {
            @for (suggestion of suggestions(); track suggestion) {
              <button type="button" (click)="replace(suggestion)">{{ suggestion }}</button>
            } @empty { <span>{{ 'spellcheck.noSuggestions' | translate }}</span> }
            <button type="button" (click)="ignore()">{{ 'spellcheck.ignoreAll' | translate }}</button>
            <button type="button" (click)="addWord()">{{ 'spellcheck.addToDictionary' | translate }}</button>
          }
          @if (menu.mobile && !menu.checking && !menu.misspelled && !error()) {
            <span>{{ 'spellcheck.noErrors' | translate }}</span>
          }
          <button #lookupButton type="button" (click)="openLookup()">{{ 'thesaurus.open' | translate }}</button>
        </div>
      }
    }
    @if (error()) { <span class="spelling-error" role="status">{{ 'spellcheck.error' | translate }}</span> }
  `,
  styles: `
    .spelling-menu { position: fixed; z-index: 2200; box-sizing: border-box;
      width: min(240px, calc(100vw - 16px)); max-height: min(400px, 90vh); overflow: auto;
      display: flex; flex-direction: column; padding: 6px; border: 1px solid var(--rule); border-radius: 6px;
      background: var(--paper); color: var(--ink); box-shadow: 0 6px 24px #0003; }
    .spelling-menu--mobile {
      inset-inline-start: 8px;
      bottom: clamp(56px, 18dvh, 122px);
      max-height: min(400px, 55dvh);
    }
    .spelling-menu--mobile button { min-height: 44px; }
    strong, span { padding: 6px 10px; }
    button { text-align: left; padding: 8px 10px; cursor: pointer; background: transparent; border: 0; color: inherit; }
    button:hover, button:focus-visible { background: var(--paper-2); }
    .thesaurus { box-sizing: border-box; width: min(360px, calc(100vw - 16px));
      max-height: min(400px, calc(100vh - 16px)); padding: 10px; overflow: hidden; }
    header, form { display: flex; align-items: center; gap: 6px; }
    header { justify-content: space-between; }
    h2 { font-size: 1em; margin: 0; }
    form { margin-block: 6px; }
    input { min-width: 0; flex: 1; padding: 6px 8px; font: inherit; color: inherit;
      background: var(--paper-2); border: 1px solid var(--rule); border-radius: 4px; }
    .thesaurus-results { overflow: auto; overscroll-behavior: contain; }
    .thesaurus-sense { display: flex; flex-wrap: wrap; gap: 2px 4px; padding-block: 4px; }
    .thesaurus-sense + .thesaurus-sense { border-top: 1px solid var(--rule); }
    .thesaurus-sense p { flex-basis: 100%; margin: 4px 0; font-size: .85em; color: var(--ink-mute); }
    .thesaurus-sense button { max-width: 100%; overflow-wrap: anywhere; padding: 5px 7px; }
    .thesaurus-status { margin: 8px 0 4px; }
    .spelling-error { display: block; font-size: 12px; color: var(--ink-mute); }
  `,
})
export class EditorSpellingComponent {
  private readonly store = inject(BookStore);
  private readonly spelling = inject(SpellCheckService);
  private readonly thesaurus = inject(ThesaurusService);
  private readonly queryInput = viewChild<ElementRef<HTMLInputElement>>('query');
  private readonly lookupButton = viewChild<ElementRef<HTMLButtonElement>>('lookupButton');
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroy = inject(DestroyRef);
  private readonly chapterId = computed(() => this.store.activeChapter()?.id);
  private readonly engine = signal<NSpell | null>(null);
  private readonly ignored = signal(new Set<string>());
  private ranges = new WeakMap<HTMLElement, SpellingRange[]>();
  private observer?: MutationObserver;
  private highlight?: Highlight;
  private readonly highlighted = new Map<HTMLElement, SpellingRange[]>();
  private readonly dirty = new Set<HTMLElement>();
  private readonly dropCapRanges = new Map<HTMLElement, SpellingRange[]>();
  private layoutObserver?: ResizeObserver;
  private overlay?: HTMLElement;
  private layoutFrame?: number;
  readonly dropCapMarks = signal<{ left: number; top: number; width: number }[]>([]);
  private refreshAll = true;
  private checkedEngine: NSpell | null = null;
  private checkedIgnored?: Set<string>;
  private timer?: ReturnType<typeof setTimeout>;
  private request = 0;
  private destroyed = false;
  readonly error = signal(false);
  readonly correction = output<SpellingCorrection>();
  readonly menu = signal<{ item: SpellingRange; misspelled: boolean; x: number; y: number; mobile?: boolean; checking?: boolean } | null>(null);
  readonly lookupOpen = signal(false);
  readonly lookupState = signal<{ status: 'loading' | 'ready' | 'error' | 'empty' | 'prompt'; senses: ThesaurusSense[] } | null>(null);
  private lookupRequest = 0;
  readonly suggestions = computed(() => {
    const menu = this.menu();
    return menu?.misspelled ? this.engine()?.suggest(menu.item.word).slice(0, 8) || [] : [];
  });

  constructor() {
    afterRenderEffect(() => {
      const query = this.queryInput()?.nativeElement;
      if (query) {
        query.focus();
        query.select();
      } else {
        this.lookupButton()?.nativeElement.focus({ preventScroll: true });
      }
    });
    effect(() => {
      const language = this.store.domLang();
      const enabled = this.store.tweaks.spellcheck();
      this.spelling.revision();
      const request = ++this.request;
      this.engine.set(null);
      this.error.set(false);
      if (enabled) void this.spelling.loadDictionary(language).then(engine => {
        if (!this.destroyed && request === this.request) this.engine.set(engine);
      }).catch(() => { if (!this.destroyed && request === this.request) this.error.set(true); });
    });
    effect(() => {
      this.chapterId();
      this.store.documentLang();
      this.store.tweaks.spellcheck();
      this.dismiss();
    });
    effect(() => {
      this.store.activeChapter();
      this.store.tweaks.spellcheck();
      this.engine();
      this.ignored();
      this.spelling.revision();
      this.schedule();
    });
    afterNextRender(() => {
      const root = this.root;
      const observer = this.observer = new MutationObserver(records => {
        const changes = records.filter(({ target, type }) => {
          if (this.overlay?.contains(target) || this.element.nativeElement.contains(target)) return false;
          return type !== 'attributes' || (target instanceof Element &&
            target.matches('.ed__doc, .bk-first[data-libria-spelling]'));
        });
        if (!changes.length) return;
        this.invalidate(changes);
        this.schedule();
        this.scheduleDropCapLayout();
      });
      observer.observe(root, { childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ['class', 'style'] });
      if (typeof ResizeObserver !== 'undefined') this.layoutObserver = new ResizeObserver(this.scheduleDropCapLayout);
      document.fonts?.addEventListener('loadingdone', this.scheduleDropCapLayout);
      root.addEventListener('contextmenu', this.contextMenu);
      root.addEventListener('input', this.onInput);
      document.addEventListener('pointerdown', this.outside);
      document.addEventListener('keydown', this.keyboard);
      document.addEventListener('scroll', this.onScroll, true);
      window.addEventListener('resize', this.onResize);
      this.schedule();
      this.destroy.onDestroy(() => {
        observer.disconnect();
        this.layoutObserver?.disconnect();
        if (this.layoutFrame !== undefined) cancelAnimationFrame(this.layoutFrame);
        document.fonts?.removeEventListener('loadingdone', this.scheduleDropCapLayout);
        root.removeEventListener('contextmenu', this.contextMenu);
        root.removeEventListener('input', this.onInput);
        document.removeEventListener('pointerdown', this.outside);
        document.removeEventListener('keydown', this.keyboard);
        document.removeEventListener('scroll', this.onScroll, true);
        window.removeEventListener('resize', this.onResize);
      });
    });
    this.destroy.onDestroy(() => {
      this.destroyed = true;
      clearTimeout(this.timer);
      globalThis.CSS?.highlights?.delete('libria-spelling');
    });
  }

  private get root() { return this.element.nativeElement.parentElement!; }
  readonly dismiss = () => {
    this.menu.set(null);
    this.lookupOpen.set(false);
    this.lookupState.set(null);
    this.lookupRequest++;
  };
  private readonly outside = (event: Event) => {
    if (!this.element.nativeElement.contains(event.target as Node)) this.dismiss();
  };
  private readonly onResize = () => {
    if (!this.menu()?.mobile) this.dismiss();
  };
  private readonly onScroll = (event: Event) => {
    const element = this.menu()?.item.element;
    if (!this.lookupOpen() && !this.menu()?.mobile && element && event.target instanceof Node && event.target.contains(element)) {
      this.dismiss();
    }
  };
  private readonly keyboard = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.menu()) {
      event.preventDefault();
      this.closeLookup();
    } else if (event.key === 'F7' && event.ctrlKey && !event.altKey && !event.shiftKey) {
      const target = this.editableTarget(event.target);
      const item = target && this.selectionItem(target);
      if (item) {
        event.preventDefault();
        const rect = item.range.getBoundingClientRect?.() ?? item.element.getBoundingClientRect();
        this.showMenu(item, false, rect.left, rect.bottom);
        this.openLookup();
      }
    } else if (!this.element.nativeElement.contains(event.target as Node)) {
      this.dismiss();
    }
  };
  private readonly onInput = (event: Event) => {
    if (this.element.nativeElement.contains(event.target as Node)) return;
    this.invalidateTarget(event.target);
    this.dismiss();
    this.schedule();
  };

  private invalidateTarget(target: EventTarget | null) {
    const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    const editable = element?.closest<HTMLElement>('[data-libria-spelling]');
    if (editable) this.markDirty(editable);
  }

  private invalidate(records: MutationRecord[]) {
    for (const record of records) {
      if (record.type === 'attributes') {
        // The class switches between the browser highlight and our layout-based marks.
        if (record.attributeName === 'class' && record.target instanceof HTMLElement &&
            record.target.matches('.bk-first[data-libria-spelling]')) this.dirty.add(record.target);
        continue;
      }
      this.invalidateTarget(record.target);
      // Reconcile both removals and reinsertion after off-DOM edits.
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches('[data-libria-spelling]')) this.markDirty(node);
        node.querySelectorAll<HTMLElement>('[data-libria-spelling]').forEach(element => this.markDirty(element));
      }
    }
  }

  private markDirty(element: HTMLElement) {
    this.ranges.delete(element);
    this.dirty.add(element);
  }

  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), 250);
  }

  private prepare() {
    this.invalidate(this.observer?.takeRecords() ?? []);
    const engine = this.engine();
    const ignored = this.ignored();
    if (engine !== this.checkedEngine || ignored !== this.checkedIgnored) {
      this.ranges = new WeakMap();
      this.refreshAll = true;
      this.checkedEngine = engine;
      this.checkedIgnored = ignored;
    }
    return engine && this.store.tweaks.spellcheck()
      ? (word: string) => ignored.has(word) || engine.correct(word)
      : null;
  }

  private rangesFor(element: HTMLElement, correct: (word: string) => boolean) {
    let ranges = this.ranges.get(element);
    if (!ranges) {
      ranges = spellingRanges(element, correct);
      this.ranges.set(element, ranges);
    }
    return ranges;
  }

  refresh() {
    const correct = this.prepare();
    if (typeof Highlight === 'undefined' || !globalThis.CSS?.highlights) return;
    if (this.refreshAll || !this.highlight || !correct) {
      this.highlight = new Highlight();
      CSS.highlights.set('libria-spelling', this.highlight);
      this.highlighted.clear();
      this.dropCapRanges.clear();
      this.dirty.clear();
      if (correct) {
        for (const element of this.root.querySelectorAll<HTMLElement>('[data-libria-spelling]')) {
          this.dirty.add(element);
        }
      }
      this.refreshAll = false;
    }
    if (!correct) {
      this.dropCapMarks.set([]);
      return;
    }

    const results = new Map<string, boolean>();
    const check = (word: string) => {
      if (!results.has(word)) results.set(word, correct(word));
      return results.get(word)!;
    };
    for (const element of this.dirty) {
      for (const item of this.highlighted.get(element) ?? []) this.highlight.delete(item.range);
      this.highlighted.delete(element);
      this.dropCapRanges.delete(element);
      if (!this.root.contains(element)) continue;
      const ranges = this.rangesFor(element, check);
      if (!ranges.length) continue;
      if (element.matches('.bk-first.has-dropcap')) {
        this.dropCapRanges.set(element, ranges);
      } else {
        this.highlighted.set(element, ranges);
        for (const item of ranges) this.highlight.add(item.range);
      }
    }
    this.dirty.clear();
    this.scheduleDropCapLayout();
  }

  private readonly scheduleDropCapLayout = () => {
    if (this.layoutFrame !== undefined || (!this.dropCapRanges.size && !this.dropCapMarks().length)) return;
    this.layoutFrame = requestAnimationFrame(() => {
      this.layoutFrame = undefined;
      this.drawDropCapMarks();
    });
  };

  private drawDropCapMarks() {
    const overlay = this.root.querySelector<HTMLElement>('.dropcap-spelling-overlay') ?? undefined;
    if (this.overlay !== overlay) {
      this.layoutObserver?.disconnect();
      if (overlay) this.layoutObserver?.observe(overlay);
      this.overlay = overlay;
    }
    const origin = overlay?.getBoundingClientRect();
    const marks: ReturnType<typeof this.dropCapMarks> = [];
    if (origin && overlay?.parentElement) {
      for (const [element, ranges] of this.dropCapRanges) {
        if (!overlay.parentElement.contains(element) || !element.classList.contains('has-dropcap')) continue;
        for (const { range } of ranges) {
          // CSS highlights can paint in the pre-float position beside a ::first-letter.
          for (const rect of range.getClientRects()) {
            if (rect.width > 0 && rect.height > 0) {
              marks.push({ left: rect.left - origin.left, top: rect.bottom - origin.top - 1, width: rect.width });
            }
          }
        }
      }
    }
    this.dropCapMarks.set(marks);
  }

  private editableTarget(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element) || target.closest('[contenteditable="false"], [data-fn]')) return null;
    const editable = target.closest<HTMLElement>('[data-libria-spelling]');
    return editable && this.root.contains(editable) ? editable : null;
  }

  private selectionItem(element: HTMLElement, point?: MouseEvent): SpellingRange | undefined {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!element.contains(range.commonAncestorContainer)) return;
    if (range.collapsed) {
      if (point) return;
      return spellingRanges(element, () => false).find(item => item.range.isPointInRange(range.startContainer, range.startOffset));
    }
    const word = range.toString();
    if (!/\p{L}/u.test(word) || word.length > 160 || /[\r\n]/.test(word) ||
        range.cloneContents().querySelector('br, [contenteditable="false"], [data-fn], p, li, td, th')) return;
    const item = { word, range: range.cloneRange(), element };
    return point ? spellingAtPoint([item], point.clientX, point.clientY) : item;
  }

  private showMenu(item: SpellingRange, misspelled: boolean, x: number, y: number) {
    this.dismiss();
    this.menu.set({ item, misspelled,
      x: Math.max(8, Math.min(x, window.innerWidth - 368)),
      y: Math.max(8, Math.min(y, window.innerHeight - 410)) });
  }

  readonly contextMenu = (event: MouseEvent) => {
    if (isAndroid() && this.editableTarget(event.target)) return;
    event.preventDefault();
    this.dismiss();
    const target = this.editableTarget(event.target);
    if (!target) return;
    const correct = this.prepare();
    this.schedule();
    const { clientX: x, clientY: y } = event;
    const selected = this.selectionItem(target, event);
    const misspelling = correct && spellingAtPoint(this.rangesFor(target, correct), x, y);
    const item = selected || misspelling || spellingAtPoint(spellingRanges(target, () => false), x, y);
    if (item) this.showMenu(item, !!misspelling && misspelling.word === item.word, x, y);
  };

  @HostListener('window:libria-word-action', ['$event'])
  onAndroidWordAction(event: Event) {
    if (!(event instanceof CustomEvent)) return;
    if (event.detail !== 'spelling' && event.detail !== 'synonyms') return;
    if (this.openSelectedWord(event.detail === 'synonyms')) event.preventDefault();
  }

  openSelectedWord(synonyms: boolean): boolean {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return false;
    const anchor = selection.anchorNode;
    const element = this.editableTarget(anchor instanceof Element ? anchor : anchor?.parentElement ?? null);
    const item = element && this.selectionItem(element);
    if (!item) return false;
    this.dismiss();
    this.error.set(false);
    this.menu.set({ item, misspelled: false, x: 0, y: 0, mobile: true, checking: !synonyms });
    if (synonyms) {
      this.openLookup();
    } else {
      void this.spelling.loadDictionary(this.store.domLang()).then(engine => {
        const menu = this.menu();
        if (menu?.item !== item) return;
        this.engine.set(engine);
        const word = item.word.trim();
        const misspelled = /^\p{L}+(?:[-’']\p{L}+)*$/u.test(word) &&
          !this.ignored().has(word) && !engine.correct(word);
        this.menu.set({ ...menu, checking: false, misspelled });
      }).catch(() => {
        const menu = this.menu();
        if (menu?.item !== item) return;
        this.error.set(true);
        this.menu.set({ ...menu, checking: false });
      });
    }
    return true;
  }

  openLookup() {
    const item = this.menu()?.item;
    if (!item) return;
    this.lookupOpen.set(true);
    void this.search(item.word);
  }

  closeLookup() {
    const element = this.menu()?.item.element;
    this.dismiss();
    if (element?.isConnected) element.focus({ preventScroll: true });
  }

  async search(query: string) {
    const request = ++this.lookupRequest;
    if (!query.trim()) {
      this.lookupState.set({ status: 'prompt', senses: [] });
      return;
    }
    this.lookupState.set({ status: 'loading', senses: [] });
    try {
      const senses = await this.thesaurus.lookup(this.store.documentLang(), query);
      if (!this.destroyed && request === this.lookupRequest) {
        this.lookupState.set({ status: senses.length ? 'ready' : 'empty', senses });
      }
    } catch {
      if (!this.destroyed && request === this.lookupRequest) this.lookupState.set({ status: 'error', senses: [] });
    }
  }

  replace(replacement: string) {
    const item = this.menu()?.item;
    this.dismiss();
    if (item && item.element.isConnected && item.range.toString() === item.word) {
      const leading = item.word.match(/^\s*/)?.[0] ?? '';
      const trailing = item.word.match(/\s*$/)?.[0] ?? '';
      this.correction.emit({ ...item, replacement: leading + replacement + trailing });
      this.schedule();
    }
  }
  ignore() {
    const word = this.menu()?.item.word;
    if (word) this.ignored.update(words => new Set([...words, word]));
    this.dismiss();
  }
  async addWord() {
    const word = this.menu()?.item.word;
    this.dismiss();
    if (!word) return;
    try {
      if (!await this.spelling.addWord(word)) throw new Error('Dictionary write failed');
      this.ranges = new WeakMap();
      this.refreshAll = true;
      this.refresh();
    } catch { this.error.set(true); }
  }
}
