import { resolveChapterHeadingImage } from '../../utils/chapter-heading-image';
import { AdaptiveLayout } from '../../services/adaptive-layout.service';
import { isAndroid, showAndroidKeyboard } from '../../../android';
import { NotebookService } from '../../services/notebook.service';
import { textRange } from '../../utils/notebook-text';
import { mentionOffset } from '../../models/notebook';
import { sanitizeRichHtml } from '../../utils/block-html';
import { DictationService } from './dictation.service';
import {
  contenteditableOf,
  getEditableBlock,
  placeCursorAt,
  getCaretOffset,
  constrainSelection,
  selectAllBlocks,
  selectedEditorContent,
  setEditorSelection,
  selectionRegionRange,
  getEditorSelectionSurface,
  restoreEditorSelectionSurface,
} from './editor-dom';
import { EditorTableService } from './tables.service';
import { EditorImageService } from './images.service';
import { EditorFootnoteService } from './footnotes.service';
import { EditorNotesState } from './notes.state';
import { EditorSpellingComponent, SpellingCorrection } from './editor-spelling.component';
import {
  Component,
  inject,
  computed,
  signal,
  HostListener,
  effect,
  untracked,
  ChangeDetectionStrategy,
  ElementRef,
  OnDestroy,
} from '@angular/core';
import { BookStore } from '../../store/book.store';
import { AssetService } from '../../services/asset.service';
import { FileService } from '../../services/file.service';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ContenteditableDirective } from './contenteditable.directive';
import { TableContentDirective } from './table-content.directive';
import { EditorPositionService } from '../../services/editor-position.service';
import { conversationFirstSender } from '../../utils/conversation';
import { Block, ConversationMessage, TocOptions, tocEntries, sortFootnotesByPosition } from '../../models/book.models';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { NotesChatModalComponent } from '../notes/notes-chat-modal.component';
import {
  sceneBreakGlyph as sbGlyph,
  imageTransform as imgTransform,
  ptToPx,
} from '../../utils/block-maps';

@Component({
  selector: 'app-editor',
  providers: [DictationService, EditorTableService, EditorImageService, EditorFootnoteService, EditorNotesState],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    TranslateModule,
    ContenteditableDirective,
    TableContentDirective,
    FormsModule,
    NotesChatModalComponent,
    EditorSpellingComponent,
  ],
  host: {
    style: 'display: flex; flex-direction: column; min-height: 0; flex: 1;',
  },
  templateUrl: './editor.component.html',
})
export class EditorComponent implements OnDestroy {
  readonly android = isAndroid();
  readonly layout = inject(AdaptiveLayout);
  readonly editingFocus = signal(false);

  updateEditingFocus(target: EventTarget | null) {
    this.editingFocus.set(target instanceof Element &&
      !!target.closest('.ed__doc [contenteditable="true"], .ed__bar'));
  }

  preserveTouchSelection(event: MouseEvent) {
    if (this.layout.compact() && event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
    }
  }
  readonly dictation = inject(DictationService);
  private touchInput = false;

  @HostListener('document:pointerdown', ['$event'])
  preparePointer(event: PointerEvent) {
    this.touchInput = event.pointerType === 'touch' || event.pointerType === 'pen';
    if (event.target instanceof Element && !event.target.closest('.ed__doc')) this._flushPendingInput();
  }

  @HostListener('window:pagehide')
  @HostListener('focusout')
  commitEdit() {
    this._flushPendingInput();
  }

  private readonly _dictationContext = effect(() => {
    this.store.activeChapterId();
    this.store.documentLang();
    this.dictation.abort();
  });

  private readonly _chapterEditingContext = effect(() => {
    this.store.activeChapterId();
    untracked(() => {
      // Pending input captures its original chapter; commit it before another
      // paragraph can replace the shared debounce slot after navigation.
      this._flushPendingInput();
      clearTimeout(this._inputTimeout);
      this._inputTimeout = null;
      this.lastFocusedIndex = -1;
      this.focusedBlockIndex.set(-1);
      this._savedSelection = null;
      this.stopDragSelection();
      this._suppressInput = false;
      this.selectionToolbar.set(null);
      this.hoverMention.set(null);
    });
  });

  @HostListener('document:pointerdown', ['$event'])
  @HostListener('document:keydown', ['$event'])
  @HostListener('document:beforeinput', ['$event'])
  interruptDictation(event: Event) {
    if (!(event.target instanceof Element) || event.target.closest('[data-dictation-control]')) return;
    this.dictation.abort();
  }

  @HostListener('document:visibilitychange')
  hideDictation() {
    if (document.hidden) {
      this._flushPendingInput();
      if (!this.android || this.dictation.state() !== 'starting') this.dictation.abort();
    }
  }

  toggleDictation() {
    if (this.dictation.state() !== 'idle') { this.dictation.stop(); return; }
    if (!this.dictation.supported) {
      this.dictation.message.set('dictation.unsupported');
      return;
    }
    this._flushPendingInput();
    const chapterId = this.store.activeChapterId();
    const selection = window.getSelection();
    const selected = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const editable = selected ? contenteditableOf(selected.startContainer) : null;
    if (!selected || !editable?.matches('[data-libria-spelling]') ||
        !editable.closest('.ed__doc') || contenteditableOf(selected.endContainer) !== editable) {
      this.dictation.message.set('dictation.choosePosition');
      return;
    }
    const range = selected.cloneRange();
    this.dictation.start(this.store.documentLang(), text => {
      if (this.store.activeChapterId() !== chapterId || !editable.isConnected ||
          !editable.contains(range.startContainer) || !editable.contains(range.endContainer)) {
        this.dictation.abort();
        return;
      }
      const container = editable.closest('.ed__block-container');
      const index = Array.from(document.querySelectorAll('.ed__block-container')).indexOf(container!);
      if (index < 0) { this.dictation.abort(); return; }
      this._flushPendingInput();
      this.store.saveSnapshot();
      const prefix = document.createRange();
      prefix.selectNodeContents(editable);
      prefix.setEnd(range.startContainer, range.startOffset);
      const suffix = document.createRange();
      suffix.selectNodeContents(editable);
      suffix.setStart(range.endContainer, range.endOffset);
      const before = prefix.toString();
      const after = suffix.toString();
      const leading = before && !/\s$/.test(before) && !/^[,.;:!?]/.test(text) ? ' ' : '';
      const trailing = after && !/^[\s,.;:!?]/.test(after) ? ' ' : '';
      range.deleteContents();
      const node = document.createTextNode(leading + text + trailing);
      range.insertNode(node);
      range.setStart(node, node.length - trailing.length);
      range.collapse(true);
      editable.focus();
      selection?.removeAllRanges();
      selection?.addRange(range);
      this.store.updateChapterBlock(chapterId!, index, editable.innerText.replace(/\n$/, ''), editable.innerHTML);
    });
  }

  applySpellingCorrection(item: SpellingCorrection) {
    this._flushPendingInput();
    const chapter = this.store.activeChapter();
    const container = item.element.closest('.ed__block-container');
    const index = Array.from(document.querySelectorAll('.ed__block-container')).indexOf(container!);
    if (!chapter || index < 0 || !item.element.isConnected || item.range.toString() !== item.word) return;
    this.store.saveSnapshot();
    item.element.focus();
    item.range.deleteContents();
    const replacement = document.createTextNode(item.replacement);
    item.range.insertNode(replacement);
    item.range.setStartAfter(replacement);
    item.range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(item.range);
    this.store.updateChapterBlock(chapter.id, index,
      item.element.innerText.replace(/\n$/, ''), item.element.innerHTML);
  }
  readonly tables = inject(EditorTableService);
  readonly images = inject(EditorImageService);
  readonly footnotes = inject(EditorFootnoteService);
  readonly notes = inject(EditorNotesState);
  readonly store = inject(BookStore);
  private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyed = false;
  readonly shortcutModifier = (window.desktopAPI?.platform === 'darwin' ||
    (!window.desktopAPI && /Mac|iPhone|iPad/.test(navigator.platform))) ? 'Cmd' : 'Ctrl';
  readonly fileService = inject(FileService);
  readonly assetService = inject(AssetService);
  readonly headingImage = computed(() => {
    const chapter = this.store.activeChapter();
    return chapter && resolveChapterHeadingImage(this.store.book(), chapter, this.assetService.assets());
  });
  readonly translate = inject(TranslateService);
  readonly notebook = inject(NotebookService);

  captureSelection(kind: 'mention' | 'scrap') {
    this._flushPendingInput();
    const range = this._savedSelection;
    const chapter = this.store.activeChapter();
    if (!range || !chapter) return;
    const containers = Array.from(this.hostElement.nativeElement.querySelectorAll('.ed__block-container'));
    const first = containers.findIndex(el => el.contains(range.startContainer));
    const last = containers.findIndex(el => el.contains(range.endContainer));
    const start = this._getEditableBlock(first);
    if (!start?.contains(range.startContainer) || !this._getEditableBlock(last)?.contains(range.endContainer)
        || (first !== last && kind === 'mention')) {
      window.alert(this.translate.instant('nb.select'));
      return;
    }
    const prefix = document.createRange();
    prefix.selectNodeContents(start);
    prefix.setEnd(range.startContainer, range.startOffset);
    const parts: {text:string;html:string}[] = [];
    for (let i=first; i<=last; i++) {
      const el = this._getEditableBlock(i);
      if (!el) continue;
      const slice = document.createRange();
      slice.selectNodeContents(el);
      if (i === first) slice.setStart(range.startContainer,range.startOffset);
      if (i === last) slice.setEnd(range.endContainer,range.endOffset);
      const box = document.createElement('div');
      box.append(slice.cloneContents());
      if (kind === 'scrap') box.querySelectorAll('[data-fn]').forEach(node => node.remove());
      parts.push({text:box.textContent ?? '',html:sanitizeRichHtml(box.innerHTML)});
    }
    const text = parts.map(p=>p.text).join('\n');
    if (!text.trim()) return;
    this.notebook.add(kind, {
      chapterId:chapter.id, blockId:chapter.body[first].id, text,
      ...(kind==='scrap'?{parts,title:text.trim().slice(0,48)}:{offset:prefix.toString().length}),
    });
    this.selectionToolbar.set(null);
    window.getSelection()?.removeAllRanges();
  }

  private selectMention(el:HTMLElement, id:string) {
    const entry=this.store.notebook().find(e=>e.id===id);
    if (!entry) return;
    const from = mentionOffset(el.textContent ?? '', entry);
    const range = textRange(el, from, entry.text.length);
    if (range) {
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
  }

  readonly hoverMention = signal<{ id:string; name:string; content:string; x:number; y:number } | null>(null);
  private readonly mentionsByBlock = computed(() => {
    const map = new Map<string, import('../../models/notebook').Entry[]>();
    for (const e of this.store.notebook()) {
      if (e.kind !== 'mention' || !e.blockId || !e.entityId) continue;
      if (!map.has(e.blockId)) map.set(e.blockId, []);
      map.get(e.blockId)!.push(e);
    }
    return map;
  });

  inspectMention(event: MouseEvent) {
    if (!this.mentionsByBlock().size || event.buttons) { this.hoverMention.set(null); return; }
    const current = this.hoverMention();
    if (current && Math.abs(current.x - event.clientX) < 5 && Math.abs(current.y - event.clientY) < 5) return;
    this.hoverMention.set(null);
    const el = (event.target as Element).closest<HTMLElement>('[contenteditable=true]');
    const container = el?.closest('.ed__block-container');
    if (!el || !container) return;
    const index = Array.from(this.hostElement.nativeElement.querySelectorAll('.ed__block-container')).indexOf(container);
    const id = this.store.activeChapter()?.body[index]?.id;
    const mentions = id && this.mentionsByBlock().get(id);
    if (!mentions) return;
    for (const entry of mentions) {
      const range = textRange(el, mentionOffset(el.textContent ?? '', entry), entry.text.length);
      if (!range || !Array.from(range.getClientRects()).some(r =>
        r.left <= event.clientX && r.right >= event.clientX && r.top <= event.clientY && r.bottom >= event.clientY)) continue;
      const sheet = [...this.store.characters(), ...this.store.locations()].find(s => s.id === entry.entityId);
      if (sheet) this.hoverMention.set({id:entry.id, name:sheet.name, content:sheet.content.slice(0,180),
        x:event.clientX, y:event.clientY});
      return;
    }
  }

  private readonly _focusBlockWatch = effect(() => {
    const blockIndex = this.store.ui.focusBlockIndex();
    if (blockIndex === null) return;
    const chapter = this.store.activeChapter();
    if (!chapter) return;
    const newProject = this.store.ui.focusNewProject();
    const session = this.store.documentSession();
    this.afterEditorDelay(() => {
      if (this.store.documentSession() !== session || this.store.activeChapterId() !== chapter.id ||
          this.store.ui.focusBlockIndex() !== blockIndex) return;
      const el = this._getEditableBlock(blockIndex);
      if (el) {
        if (!newProject) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
        if (newProject) {
          placeCursorAt(el, 0);
          if (this.android && document.activeElement === el) showAndroidKeyboard();
        }
        const mention = this.notebook.focusMention();
        if (mention) this.selectMention(el, mention);
        this.notebook.focusMention.set('');
        this.lastFocusedIndex = blockIndex;
        this.focusedBlockIndex.set(blockIndex);
      }
      this.store.clearFocusBlock();
    }, newProject ? 0 : 100);
  });

  readonly environment = environment;
  readonly sortFootnotesByPosition = sortFootnotesByPosition;

  ptToPx(pt: number): number {
    return (pt * 96) / 72;
  }
  sceneBreakGlyph(t: string): string {
    return sbGlyph(t);
  }
  imageTransform(b: Block): string {
    return imgTransform(b);
  }

  readonly tocChapters = computed(() =>
    tocEntries(this.store.chapters(), this.store.activeChapter()?.tocOptions),
  );

  setTocOption(key: keyof TocOptions, value: boolean): void {
    const chapter = this.store.activeChapter();
    if (chapter) this.store.updateChapterMeta(chapter.id, {
      tocOptions: { ...chapter.tocOptions, [key]: value },
    });
  }

  readonly currentLang = computed(() => {
    const lang = this.store.personalConfig().language;
    const localeMap: Record<string, string> = { en: 'en-US', fr: 'fr-FR', it: 'it-IT' };
    return localeMap[lang] || 'es-ES';
  });

  readonly status = computed(() => {
    const chapter = this.store.activeChapter();
    const status = chapter?.status;
    return status === 'ok' || status === 'draft' || status === 'outline' ? status : 'draft';
  });

  readonly statusLabel = computed(() => {
    const s = this.status();
    const map: Record<string, string> = {
      ok: 'editor.statusOk',
      draft: 'editor.statusDraft',
      outline: 'editor.statusOutline',
      front: 'editor.statusFront',
      back: 'editor.statusBack',
    };
    return this.translate.instant(map[s!] || '');
  });

  toggleReviewed(chapterId: string): void {
    this._flushPendingInput();
    this.store.saveSnapshot();
    this.store.updateChapterMeta(chapterId, { status: this.status() === 'ok' ? 'draft' : 'ok' });
  }

  // --- Note Dialog ---

  // --- Note Status & Replies ---

  lastFocusedIndex = -1;
  private _savedCaretOffset = 0;
  readonly focusedBlockIndex = signal(-1);
  private readonly editorPosition = inject(EditorPositionService);
  readonly selectionToolbar = signal<{ top: number; left: number } | null>(null);
  private _savedSelection: Range | null = null;
  /** Prevents onInput from firing during programmatic splits/merges */
  private _suppressInput = false;
  private _inputTimeout: any;
  private _storeUpdateTimeout: any;
  private _pendingStoreUpdate: (() => void) | null = null;

  // ─── Drag selection across blocks ────────────────────────────────────────────
  private _anchorCaret: { node: Node; offset: number; bounds: Range | null; body: Block[] | undefined } | null = null;
  private dragMoved = false;
  private dragFrame?: number;
  private dragPoint?: { x: number; y: number };

  readonly activeBlockType = computed(() => {
    const chapter = this.store.activeChapter();
    const idx = this.focusedBlockIndex();
    if (!chapter || idx < 0 || idx >= chapter.body.length) return null;
    return chapter.body[idx].type;
  });

  onFocus(index: number) {
    this._flushPendingInput();
    this.editorPosition.position.set({
      chapterId: this.store.activeChapterId(),
      blockIndex: index,
    });
    this.lastFocusedIndex = index;
    this.focusedBlockIndex.set(index);
  }

  @HostListener('document:selectionchange')
  onDocumentSelectionChange() {
    const current = window.getSelection();
    const surface = getEditorSelectionSurface();
    if (
      surface &&
      (!current?.anchorNode ||
        !current.focusNode ||
        current.isCollapsed ||
        !surface.contains(current.anchorNode) ||
        !surface.contains(current.focusNode) ||
        contenteditableOf(current.anchorNode) === contenteditableOf(current.focusNode))
    ) {
      restoreEditorSelectionSurface(true);
    }
    if (this._anchorCaret) return;
    this._constrainSelection();
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      this.selectionToolbar.set(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const container =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as Element)
        : range.commonAncestorContainer.parentElement;
    if (!container?.closest('.ed__doc') || !range.toString().trim()) {
      this.selectionToolbar.set(null);
      return;
    }

    this._savedSelection = range.cloneRange();
    if (this.android) {
      this.selectionToolbar.set({ top: 0, left: 0 });
      return;
    }
    const rect = range.getBoundingClientRect();
    const toolbarWidth = this.touchInput ? 294 : 210;
    const left = Math.max(
      8,
      Math.min(window.innerWidth - toolbarWidth - 8, rect.left + rect.width / 2 - toolbarWidth / 2),
    );
    const clearance = this.touchInput ? 62 : 46;
    const top = rect.top >= clearance + 8 ? rect.top - clearance :
      Math.min(rect.bottom + 8, window.innerHeight - clearance);
    this.selectionToolbar.set({ top, left });
  }

  applyInlineFormat(command: 'bold' | 'italic' | 'underline' | 'removeFormat') {
    if (!this._savedSelection) return;
    const selection = window.getSelection();
    if (!selection) return;

    this._flushPendingInput();
    const saved = this._savedSelection;
    const surface = getEditorSelectionSurface();
    const chapter = this.store.activeChapter();
    const affected =
      surface && chapter
        ? Array.from(surface.querySelectorAll<HTMLElement>('.ed__block-container'))
            .map((block, index) => ({
              index,
              element: block.querySelector<HTMLElement>('[contenteditable="true"]'),
            }))
            .filter((item) => item.element && saved.intersectsNode(item.element))
        : [];
    const editable = contenteditableOf(saved.startContainer);
    if (!editable) return;
    (surface ?? editable).focus({ preventScroll: true });
    setEditorSelection(
      saved.startContainer,
      saved.startOffset,
      saved.endContainer,
      saved.endOffset,
    );
    this.store.saveSnapshot();
    document.execCommand(command, false);
    if (surface && chapter) {
      for (const item of affected)
        this.store.updateChapterBlock(
          chapter.id,
          item.index,
          item.element!.innerText.replace(/\n$/, ''),
          item.element!.innerHTML,
        );
    } else editable.dispatchEvent(new Event('input', { bubbles: true }));
    this.selectionToolbar.set(null);
    this._savedSelection = null;
  }

  onPaste(chapterId: string, blockIndex: number, event: ClipboardEvent) {
    this._flushPendingInput();
    const pastedText = event.clipboardData?.getData('text/plain');
    if (pastedText && this._replaceCrossBlockSelection(pastedText)) {
      event.preventDefault();
      return;
    }
    const chapter = this.store.activeChapter();
    if (!chapter) return;
    if (chapter.body[blockIndex] && this._nativeBlocks.has(chapter.body[blockIndex].type)) return;

    const items = event.clipboardData?.items;
    if (items && this.images.pasteImages(chapterId, items, () => this.lastFocusedIndex)) {
      event.preventDefault();
      return;
    }

    const text = event.clipboardData?.getData('text/plain');
    if (!text || !text.includes('\n')) return; // Let default behavior handle single lines

    event.preventDefault();
    const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
    if (lines.length === 0) return;

    this.store.saveSnapshot();
    const el = event.target as HTMLElement;
    const currentText = el.innerText.replace(/\n$/, '');
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    const preRange = document.createRange();
    preRange.selectNodeContents(el);
    preRange.setEnd(range.startContainer, range.startOffset);
    const cursor = preRange.toString().length;

    const textBefore = currentText.substring(0, cursor);
    const textAfter = currentText.substring(cursor);

    const firstLine = lines[0];
    const lastLine = lines[lines.length - 1];
    const middleLines = lines.slice(1, lines.length - 1);

    const updatedFirstText = textBefore + firstLine;
    const following = [...middleLines, lastLine + textAfter];
    this.store.updateChapterBlock(chapterId, blockIndex, updatedFirstText, undefined, {
      endIndex: blockIndex,
      paragraphs: following.map(text => ({ text })),
    });
    el.textContent = updatedFirstText;

    this._suppressInput = true;
    const currentIdx = blockIndex + following.length;

    this.afterEditorDelay(() => {
      this._suppressInput = false;
      const lastEl = this._getEditableBlock(currentIdx);
      if (lastEl) {
        lastEl.focus();
        this._placeCursorAt(lastEl, lastLine.length);
      }
    }, 50);
  }

  onInput(chapterId: string, blockIndex: number, event: Event) {
    if (this._suppressInput) return;
    const element = event.target as HTMLElement;

    if (!this._inputTimeout) {
      this.store.saveSnapshot();
    }
    clearTimeout(this._inputTimeout);
    this._inputTimeout = setTimeout(() => {
      this._inputTimeout = null;
    }, 1000);

    clearTimeout(this._storeUpdateTimeout);
    // Capture before a split/merge can clear or reuse this DOM element.
    const child = element.firstChild;
    const plain = child && !child.nextSibling && child.nodeType === Node.TEXT_NODE &&
      element.classList.contains('bk-p') ? child.textContent : null;
    // A simple paragraph needs no layout read. Use the rendered text for
    // formatting, line breaks and whitespace that CSS can collapse.
    const text = plain !== null && plain.trim() === plain && !/[\t\r\n\f]| {2}/.test(plain)
      ? plain
      : (element.innerText ?? element.textContent ?? '').replace(/\n$/, '');
    const html = element.innerHTML;
    this._pendingStoreUpdate = () => {
      this.store.updateChapterBlock(chapterId, blockIndex, text, html);
    };
    this._storeUpdateTimeout = setTimeout(() => this._flushPendingInput(), 200);
  }

  private _flushPendingInput() {
    clearTimeout(this._storeUpdateTimeout);
    this._storeUpdateTimeout = null;
    const update = this._pendingStoreUpdate;
    this._pendingStoreUpdate = null;
    update?.();
  }

  // ─── Mouse handlers for cross-block drag selection ─────────────────────────

  @HostListener('click', ['$event'])
  onEditorClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    const sup = target.closest('.fn-ref') as HTMLElement | null;
    if (sup) {
      event.preventDefault();
      const panel = document.querySelector('.ed__fnpanel');
      if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  selectInlineImage(event: MouseEvent) {
    restoreEditorSelectionSurface();
    window.getSelection()?.removeAllRanges();
    this._savedSelection = null;
    this.selectionToolbar.set(null);
    (event.currentTarget as HTMLButtonElement).focus({ preventScroll: true });
  }

  onImageKeyDown(chapterId: string, index: number, event: KeyboardEvent) {
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    const chapter = this.store.activeChapter();
    const block = chapter?.body[index];
    if (chapter?.id !== chapterId || block?.type !== 'image') return;

    event.preventDefault();
    event.stopPropagation();
    this._flushPendingInput();
    this.store.saveSnapshot();
    if (chapter.body.length === 1) {
      this.store.replaceBlock(chapterId, index, { id: block.id, type: 'p', text: '' });
    } else {
      this.store.deleteBlock(chapterId, index);
    }

    const next = this._nextEditableIndex(index - 1);
    const targetIndex = next >= 0 ? next : this._prevEditableIndex(index);
    this.afterEditorDelay(() => {
      if (this.store.activeChapterId() !== chapterId) return;
      const target = this._getEditableBlock(targetIndex);
      if (target) {
        target.focus({ preventScroll: true });
        this._placeCursorAt(target, next >= 0 ? 0 : Infinity);
      }
    }, 16);
  }

  @HostListener('document:mousedown', ['$event'])
  onEditorMouseDown(event: MouseEvent) {
    const target = event.target as HTMLElement;
    this.hoverMention.set(null);
    if (target.closest('app-notebook')) this._flushPendingInput();
    if (this.android || this.touchInput || target.closest('.ed__selection-toolbar')) return;
    this.stopDragSelection();
    restoreEditorSelectionSurface();
    if (event.button !== 0 || event.detail > 1) return;
    const editor = target.closest('.ed__doc');
    if (!editor || target.closest('button, input, textarea, select, [data-conversation]')) return;
    const end = editor.querySelector('.ed__end');
    const blocks = editor.querySelectorAll(':scope > .ed__block-container');
    const lastBlock = blocks.item(blocks.length - 1);
    if (end && lastBlock &&
        (end.contains(target) ||
          (target === editor && event.clientY >= lastBlock.getBoundingClientRect().bottom &&
            event.clientY <= end.getBoundingClientRect().bottom))) {
      const lastParagraph = lastBlock.querySelector<HTMLElement>('.bk-p[contenteditable="true"], .bk-first[contenteditable="true"]');
      if (lastParagraph) {
        event.preventDefault();
        lastParagraph.focus({ preventScroll: true });
        this._placeCursorAt(lastParagraph, Infinity);
        this._savedSelection = null;
        this.selectionToolbar.set(null);
        return;
      }
    }

    const range = document.caretRangeFromPoint(event.clientX, event.clientY);
    if (!range) return;
    const editable = contenteditableOf(range.startContainer);
    if (!editable || !editor.contains(editable)) return;

    const selection = window.getSelection();
    const anchor =
      event.shiftKey && selection?.anchorNode && editor.contains(selection.anchorNode)
        ? { node: selection.anchorNode, offset: selection.anchorOffset }
        : { node: range.startContainer, offset: range.startOffset };

    // WebKit's native drag would clamp the range back to the initial paragraph
    // on mouseup. Own the gesture from mousedown, not just its intermediate range.
    event.preventDefault();
    editable.focus({ preventScroll: true });
    this._anchorCaret = {
      ...anchor, bounds: selectionRegionRange(anchor.node), body: this.store.activeChapter()?.body,
    };
    this.selectionToolbar.set(null);
    this.updateDragSelection(event.clientX, event.clientY, range);
  }

  @HostListener('document:mousemove', ['$event'])
  onEditorMouseMove(event: MouseEvent) {
    if (!this._anchorCaret) return;
    if (event.buttons !== 1) {
      this.stopDragSelection();
      return;
    }
    event.preventDefault();
    if (!this.dragMoved) {
      this.dragMoved = true;
      this.updateDragSelection(event.clientX, event.clientY);
      return;
    }
    this.dragPoint = { x: event.clientX, y: event.clientY };
    this.dragFrame ??= requestAnimationFrame(() => {
      this.dragFrame = undefined;
      const point = this.dragPoint;
      if (point) this.updateDragSelection(point.x, point.y);
    });
  }

  private updateDragSelection(clientX: number, clientY: number, caret?: Range) {
    const anchor = this._anchorCaret;
    if (!anchor || !anchor.node.isConnected) return;
    const range = caret ?? document.caretRangeFromPoint(clientX, clientY);
    if (!range) return;
    let node = range.startContainer;
    let offset = range.startOffset;
    const body = this.store.activeChapter()?.body;
    if (anchor.body !== body) {
      anchor.body = body;
      anchor.bounds = selectionRegionRange(anchor.node);
    }
    const bounds = anchor.bounds;
    if (bounds) {
      const side = bounds.comparePoint(node, offset);
      if (side !== 0) {
        node = side < 0 ? bounds.startContainer : bounds.endContainer;
        offset = side < 0 ? bounds.startOffset : bounds.endOffset;
      }
    }
    setEditorSelection(anchor.node, anchor.offset, node, offset);
  }

  @HostListener('document:mouseup', ['$event'])
  onEditorMouseUp(event: MouseEvent) {
    if (!this._anchorCaret || event.button !== 0) return;
    event.preventDefault();
    // Commit the release position synchronously; no queued frame can be lost.
    this.updateDragSelection(event.clientX, event.clientY);
    this.stopDragSelection();
    this.onDocumentSelectionChange();
  }

  @HostListener('window:blur')
  onEditorWindowBlur() {
    this.stopDragSelection();
  }

  private stopDragSelection() {
    if (this.dragFrame !== undefined) cancelAnimationFrame(this.dragFrame);
    this.dragFrame = undefined;
    this.dragPoint = undefined;
    this.dragMoved = false;
    this._anchorCaret = null;
  }

  @HostListener('keydown', ['$event'])
  onEditorKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented ||
        (event.target instanceof Element && event.target.closest('[data-conversation]')) ||
        this.handleFormattingShortcut(event)) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectAllBlocks();
      return;
    }
    if (event.target === getEditorSelectionSurface() && !event.defaultPrevented) {
      const selection = window.getSelection();
      const editable = selection?.anchorNode ? contenteditableOf(selection.anchorNode) : null;
      const chapter = this.store.activeChapter();
      const container = editable?.closest('.ed__block-container');
      const index = Array.from(document.querySelectorAll('.ed__block-container')).indexOf(
        container!,
      );
      const isHistory =
        (event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase());
      const isEdit =
        ['Backspace', 'Delete', 'Enter'].includes(event.key) ||
        (!event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.isComposing &&
          Array.from(event.key).length === 1);
      if (chapter && editable && index >= 0 && (isHistory || isEdit))
        this.onKeyDown(chapter.id, index, event, editable);
    }
  }

  private handleFormattingShortcut(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || event.isComposing || event.altKey ||
        !(event.ctrlKey || event.metaKey)) return false;
    const target = event.target;
    if (!(target instanceof HTMLElement) ||
        (!target.closest('[contenteditable="true"]') && target !== getEditorSelectionSurface()) ||
        target.closest('input, textarea, select, button')) return false;
    const selection = window.getSelection();
    if (!selection?.rangeCount) return false;
    const range = selection.getRangeAt(0);
    const editable = contenteditableOf(range.startContainer);
    const editor = editable?.closest('.ed__doc');
    if (!editor || contenteditableOf(range.endContainer)?.closest('.ed__doc') !== editor) return false;
    const key = event.key.toLowerCase();
    const inline = !event.shiftKey
      ? ({ b: 'bold', i: 'italic', u: 'underline', '\\': 'removeFormat' } as const)[key as 'b' | 'i' | 'u' | '\\']
      : undefined;
    let action: (() => void) | undefined;
    if (inline) action = () => {
      this._savedSelection = range.cloneRange();
      this.applyInlineFormat(inline);
    };
    else if (key === 'enter') action = () => event.shiftKey ? this.insertSceneBreak() : this.insertPageBreak();
    else if (event.shiftKey) {
      const digit = event.code || `Digit${key}`;
      action = ({ Digit7: () => this.insertOrderedList(), Digit8: () => this.insertUnorderedList(),
        Digit9: () => this.toggleQuote() } as Record<string, () => void>)[digit];
    }
    if (!action) return false;
    event.preventDefault();
    this._flushPendingInput();
    const container = editable!.closest('.ed__block-container');
    this.lastFocusedIndex = Array.from(editor.querySelectorAll('.ed__block-container')).indexOf(container!);
    action();
    return true;
  }

  @HostListener('copy', ['$event'])
  onEditorCopy(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    const content = selectedEditorContent();
    if (!content) return;
    event.clipboardData.setData('text/plain', content.text);
    event.clipboardData.setData('text/html', content.html);
    event.preventDefault();
  }

  @HostListener('paste', ['$event'])
  onSelectionSurfacePaste(event: ClipboardEvent) {
    if (event.target !== getEditorSelectionSurface()) return;
    const selection = window.getSelection();
    const editable = selection?.anchorNode ? contenteditableOf(selection.anchorNode) : null;
    const container = editable?.closest('.ed__block-container');
    const index = Array.from(document.querySelectorAll('.ed__block-container')).indexOf(container!);
    if (index >= 0) this.onPaste(this.store.activeChapterId(), index, event);
  }

  @HostListener('compositionstart', ['$event'])
  onSelectionSurfaceComposition(event: CompositionEvent) {
    if (event.target === getEditorSelectionSurface()) this._replaceCrossBlockSelection('');
  }

  // ─── Key handler ────────────────────────────────────────────────────────────

  private _nativeBlocks = new Set(['list-ordered', 'list-unordered', 'table']);

  @HostListener('beforeinput', ['$event'])
  onBeforeInput(event: InputEvent) {
    if (!event.cancelable || event.isComposing) return;
    const replacement = event.inputType.startsWith('delete')
      ? ''
      : event.inputType === 'insertText'
        ? event.data
        : ['insertParagraph', 'insertLineBreak'].includes(event.inputType)
          ? '\n'
          : null;
    if (replacement !== null && this._replaceCrossBlockSelection(replacement)) {
      event.preventDefault();
      return;
    }
    // Android IMEs often emit beforeinput with no usable keydown (keyCode 229).
    const key = event.inputType === 'insertParagraph' ? 'Enter'
      : event.inputType === 'deleteContentBackward' ? 'Backspace' : null;
    if (!key || !(event.target instanceof HTMLElement) ||
        !event.target.matches('[contenteditable=true]') || event.target.closest('[data-conversation]')) return;
    const chapter = this.store.activeChapter();
    const index = this.focusedBlockIndex();
    if (!chapter || index < 0 || this._getEditableBlock(index) !== event.target) return;
    const action = new KeyboardEvent('keydown', { key, cancelable: true });
    this.onKeyDown(chapter.id, index, action, event.target);
    if (action.defaultPrevented) event.preventDefault();
  }

  private _replaceCrossBlockSelection(replacement: string): boolean {
    this._constrainSelection();
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
    const range = selection.getRangeAt(0);
    const start = contenteditableOf(range.startContainer);
    const end = contenteditableOf(range.endContainer);
    if (!start || !end || start === end) return false;
    const containers = Array.from(document.querySelectorAll('.ed__block-container'));
    const first = containers.indexOf(start.closest('.ed__block-container')!);
    const last = containers.indexOf(end.closest('.ed__block-container')!);
    const chapter = this.store.activeChapter();
    if (!chapter || first < 0 || last <= first || last >= chapter.body.length) return false;
    // Only the primary editable of a block belongs to the paragraph selection.
    if (this._getEditableBlock(first) !== start || this._getEditableBlock(last) !== end)
      return false;

    const prefix = range.cloneRange();
    prefix.selectNodeContents(start);
    prefix.setEnd(range.startContainer, range.startOffset);
    const suffix = range.cloneRange();
    suffix.selectNodeContents(end);
    suffix.setStart(range.endContainer, range.endOffset);
    const before = document.createElement('div');
    before.append(prefix.cloneContents());
    const after = document.createElement('div');
    after.append(suffix.cloneContents());
    const offset = before.textContent!.length;
    const lines = replacement.replace(/\r\n?/g, '\n').split('\n');
    const parts = lines.map((line, index) => {
      const part = document.createElement('div');
      if (index === 0) part.innerHTML = before.innerHTML;
      part.append(document.createTextNode(line));
      if (index === lines.length - 1) part.insertAdjacentHTML('beforeend', after.innerHTML);
      return part;
    });

    this._flushPendingInput();
    this.store.saveSnapshot();
    restoreEditorSelectionSurface();
    this.store.updateChapterBlock(chapter.id, first, parts[0].textContent ?? '', parts[0].innerHTML, {
      endIndex: last,
      paragraphs: parts.slice(1).map(part => ({ text: part.textContent ?? '', html: part.innerHTML })),
    });
    start.innerHTML = parts[0].innerHTML;
    start.focus();
    this._placeCursorAt(start, offset + lines[0].length);
    if (parts.length > 1) {
      this.afterEditorDelay(() => {
        const target = this._getEditableBlock(first + parts.length - 1);
        if (target) {
          target.focus();
          this._placeCursorAt(target, lines[lines.length - 1].length);
        }
      }, 16);
    }
    return true;
  }

  onKeyDown(
    chapterId: string,
    blockIndex: number,
    event: KeyboardEvent,
    sourceElement?: HTMLElement,
  ) {
    if (this.handleFormattingShortcut(event)) return;
    // Structural edits and history must see the latest text, with no delayed
    // writes left pointing at indices that can change during the operation.
    if (
      ['Backspace', 'Delete', 'Enter'].includes(event.key) ||
      ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase()))
    ) {
      this._flushPendingInput();
    }
    if (this._suppressInput) {
      event.preventDefault();
      return;
    }

    const replacement = ['Backspace', 'Delete'].includes(event.key)
      ? ''
      : event.key === 'Enter'
        ? '\n'
        : !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.isComposing &&
            Array.from(event.key).length === 1
          ? event.key
          : null;
    if (replacement !== null && this._replaceCrossBlockSelection(replacement)) {
      event.preventDefault();
      return;
    }

    const chapter = this.store.activeChapter();
    const blockType = chapter?.body[blockIndex]?.type;
    const isNative = blockType && this._nativeBlocks.has(blockType);

    if (
      (event.ctrlKey || event.metaKey) &&
      (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')
    ) {
      event.preventDefault();
      const el = sourceElement ?? (event.target as HTMLElement);
      restoreEditorSelectionSurface();
      this._savedCaretOffset = this._getCaretOffset(el);
      el?.blur();
      window.getSelection()?.removeAllRanges();
      if (event.key.toLowerCase() === 'y' || event.shiftKey) {
        this.store.redo();
      } else {
        this.store.undo();
      }
      this._focusAfterHistory();
      return;
    }
    const el = sourceElement ?? (event.target as HTMLElement);

    switch (event.key) {
      // ── Quotes: convert " to smart quotes ──────────────────────────────
      case '"': {
        if (!this.store.tweaks.smartQuotes()) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        // La comilla sustituye a la selección: `insertText` reemplaza el rango activo.
        event.preventDefault();

        const offset = this._getCaretOffset(el);
        const text = el.innerText.replace(/\n$/, '');
        const prevChar = offset > 0 ? text.charAt(offset - 1) : '';
        const isOpening = offset === 0 || /\s|[([<{¡¿]/.test(prevChar);

        const lang = this.store.domLang();
        const quote = lang === 'es' ? (isOpening ? '«' : '»') : isOpening ? '“' : '”';

        document.execCommand('insertText', false, quote);
        break;
      }

      // ── Apostrophe: convert ' to smart apostrophe ────────────────────────
      case "'": {
        if (!this.store.tweaks.smartQuotes()) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        event.preventDefault();

        const offset = this._getCaretOffset(el);
        const text = el.innerText.replace(/\n$/, '');
        const prevChar = offset > 0 ? text.charAt(offset - 1) : '';
        const isOpening = offset === 0 || /\s|[([<{¡¿]/.test(prevChar);

        const apostrophe = isOpening ? '‘' : '’';

        document.execCommand('insertText', false, apostrophe);
        break;
      }

      // ── Hyphen: convert -- to — or - at start to — ────────────────────────
      case '-': {
        const sel = window.getSelection();
        if (!sel || !sel.isCollapsed) return;

        const offset = this._getCaretOffset(el);
        const text = el.innerText.replace(/\n$/, '');

        // 1. Double hyphen to em-dash
        if (this.store.tweaks.smartDashes() && offset > 0 && text.charAt(offset - 1) === '-') {
          event.preventDefault();
          document.execCommand('delete', false);
          document.execCommand('insertText', false, '—');
          return;
        }

        // 2. Hyphen at start of paragraph to em-dash (Spanish dialogue style)
        if (this.store.tweaks.smartDashes() && offset === 0 && this.store.domLang() === 'es') {
          event.preventDefault();
          document.execCommand('insertText', false, '—');
          return;
        }
        break;
      }

      // ── Dot: convert ... to … ───────────────────────────────────────────
      case '.': {
        if (!this.store.tweaks.smartEllipsis()) return;
        const sel = window.getSelection();
        if (!sel || !sel.isCollapsed) return;

        const offset = this._getCaretOffset(el);
        const text = el.innerText.replace(/\n$/, '');

        if (offset >= 2 && text.charAt(offset - 1) === '.' && text.charAt(offset - 2) === '.') {
          event.preventDefault();
          document.execCommand('delete', false);
          document.execCommand('delete', false);
          document.execCommand('insertText', false, '…');
        }
        break;
      }

      // ── Opening Signs (Spanish): ?? -> ¿ and !! -> ¡ ────────────────────
      case '?':
      case '!': {
        if (!this.store.tweaks.smartOpeningSigns() || this.store.domLang() !== 'es') return;
        const sel = window.getSelection();
        if (!sel || !sel.isCollapsed) return;

        const offset = this._getCaretOffset(el);
        const text = el.innerText.replace(/\n$/, '');

        if (offset > 0 && text.charAt(offset - 1) === event.key) {
          event.preventDefault();
          document.execCommand('delete', false);
          const sign = event.key === '?' ? '¿' : '¡';
          document.execCommand('insertText', false, sign);
        }
        break;
      }

      // ── Enter: split block ────────────────────────────────────────────────
      case 'Enter': {
        if (isNative) return; // browser handles list/table natively
        event.preventDefault();
        const sel = window.getSelection();
        if (!sel?.rangeCount) return;
        const caret = sel.getRangeAt(0);
        if (!el.contains(caret.startContainer) || !el.contains(caret.endContainer)) return;
        this.store.saveSnapshot();

        // WebKit may normalize a caret at the end to the last text node.
        const remainingText = caret.cloneRange();
        remainingText.setEnd(el, el.childNodes.length);
        if (sel.isCollapsed && remainingText.toString() === '') {
          this.store.insertBlock(chapterId, blockIndex, 'p');
          this.afterEditorDelay(() => {
            if (this.store.activeChapterId() !== chapterId || document.activeElement !== el) return;
            const next = this._getEditableBlock(blockIndex + 1);
            next?.focus();
            if (next) this._placeCursorAt(next, 0);
          }, 16);
          break;
        }

        // Escribir un salto sobre una selección la sustituye, como cualquier tecla.
        if (!sel.isCollapsed) {
          sel.deleteFromDocument();
          sel.collapseToStart();
        }

        const range = sel.getRangeAt(0);
        const currentText = el.innerText.replace(/\n$/, '');
        this.store.updateChapterBlock(chapterId, blockIndex, currentText);

        const preRange = document.createRange();
        preRange.selectNodeContents(el);
        preRange.setEnd(range.startContainer, range.startOffset);
        const cursor = preRange.toString().length;

        const textBefore = currentText.substring(0, cursor);
        const textAfter = currentText.substring(cursor);

        // SYNC DOM MUTATION to prevent race condition before Angular re-renders
        el.textContent = textBefore;

        this._suppressInput = true;
        this.store.splitBlock(chapterId, blockIndex, cursor);

        this.afterEditorDelay(() => {
          this._suppressInput = false;
          const cur = this._getEditableBlock(blockIndex);
          if (cur && cur.textContent !== textBefore) cur.textContent = textBefore;

          const next = this._getEditableBlock(blockIndex + 1);
          if (next) {
            if (next.textContent !== textAfter) next.textContent = textAfter;
            next.focus();
            this._placeCursorAt(next, 0);
          }
        }, 16);
        break;
      }

      // ── Backspace at start: merge with previous ───────────────────────────
      case 'Backspace': {
        if (isNative) return; // browser handles list/table natively
        const sel = window.getSelection();
        if (!sel || !sel.isCollapsed) return;
        if (this._getCaretOffset(el) !== 0 || blockIndex <= 0) return;

        event.preventDefault();
        this.store.saveSnapshot();
        const chapter = this.store.chapters().find((c) => c.id === chapterId);
        const prevData = chapter?.body[blockIndex - 1];

        if (prevData?.type === 'conversation') return;

        if (prevData?.type === 'scene-break' || prevData?.type === 'image') {
          // Delete the non-editable block instead of merging into it
          this._suppressInput = true;
          this.store.deleteBlock(chapterId, blockIndex - 1);
          this.afterEditorDelay(() => {
            this._suppressInput = false;
            // After deletion, current block is now at blockIndex - 1
            const cur = this._getEditableBlock(blockIndex - 1);
            if (cur) {
              cur.focus();
              this._placeCursorAt(cur, 0);
            }
          }, 16);
        } else {
          const prevText = prevData?.text ?? '';
          const curText = chapter?.body[blockIndex]?.text ?? '';
          const mergedText = prevText + curText;

          // This element is reused for the following block after the merge.
          // Release its editing ownership so the directive can render that block.
          el.blur();
          sel.removeAllRanges();
          // SYNC DOM MUTATION to prevent ghosting or rapid double-backspace cascade
          el.textContent = '';

          this._suppressInput = true;
          this.store.mergeWithPrevious(chapterId, blockIndex);

          this.afterEditorDelay(() => {
            this._suppressInput = false;
            const merged = this._getEditableBlock(blockIndex - 1);
            if (merged) {
              if (merged.textContent !== mergedText) merged.textContent = mergedText;
              merged.focus();
              this._placeCursorAt(merged, prevText.length);
            }
          }, 16);
        }
        break;
      }

      // ── Delete at end: merge with next ────────────────────────────────────
      case 'Delete': {
        if (isNative) return; // browser handles list/table natively
        const sel = window.getSelection();
        if (!sel || !sel.isCollapsed) return;

        const textLen = el.textContent?.length ?? 0;
        if (this._getCaretOffset(el) < textLen) return; // not at end

        const chapter = this.store.chapters().find((c) => c.id === chapterId);
        const nextData = chapter?.body[blockIndex + 1];
        if (!nextData || nextData.type === 'conversation') return;

        event.preventDefault();
        this.store.saveSnapshot();

        if (nextData.type === 'scene-break' || nextData.type === 'image') {
          // Delete the non-editable block
          this._suppressInput = true;
          this.store.deleteBlock(chapterId, blockIndex + 1);
          this.afterEditorDelay(() => {
            this._suppressInput = false;
            const cur = this._getEditableBlock(blockIndex);
            if (cur) {
              cur.focus();
              this._placeCursorAt(cur, textLen);
            }
          }, 16);
        } else {
          const curText = el.innerText.replace(/\n$/, '');
          const nextText = nextData.text ?? '';
          const mergedText = curText + nextText;

          // SYNC DOM MUTATION to prevent cascade if multiple deletes are fired
          el.textContent = mergedText;

          this._suppressInput = true;
          this.store.updateChapterBlock(chapterId, blockIndex, curText);
          this.store.mergeBlockWithNext(chapterId, blockIndex);

          this.afterEditorDelay(() => {
            this._suppressInput = false;
            const cur = this._getEditableBlock(blockIndex);
            if (cur) {
              if (cur.textContent !== mergedText) cur.textContent = mergedText;
              cur.focus();
              this._placeCursorAt(cur, curText.length);
            }
          }, 16);
        }
        break;
      }

      // ── Arrow Left / Up: jump to previous editable block ─────────────────
      case 'ArrowLeft':
      case 'ArrowUp': {
        if (this._getCaretOffset(el) !== 0) return;
        const prevIdx = this._prevEditableIndex(blockIndex);
        if (prevIdx < 0) return;
        event.preventDefault();
        const prev = this._getEditableBlock(prevIdx);
        if (prev) {
          prev.focus();
          this._placeCursorAt(prev, prev.textContent?.length ?? 0);
        }
        break;
      }

      // ── Arrow Right / Down: jump to next editable block ───────────────────
      case 'ArrowRight':
      case 'ArrowDown': {
        const textLen = el.textContent?.length ?? 0;
        if (this._getCaretOffset(el) < textLen) return;
        const nextIdx = this._nextEditableIndex(blockIndex);
        if (nextIdx < 0) return;
        event.preventDefault();
        const next = this._getEditableBlock(nextIdx);
        if (next) {
          next.focus();
          this._placeCursorAt(next, 0);
        }
        break;
      }
    }
  }

  /** Returns the nearest [contenteditable="true"] ancestor of a node, if any. */

  // ─── DOM helpers ────────────────────────────────────────────────────────────

  /**
   * Returns the contenteditable element for the block at store index `i`.
   * Uses the container position so scene-breaks don't shift the index.
   */
  private _getEditableBlock(index: number) {
    return getEditableBlock(index, this.hostElement.nativeElement);
  }

  private readonly _nonEditableTypes = new Set(['scene-break', 'image', 'page-break', 'conversation']);

  /** Returns the store index of the nearest editable block before `fromIndex`. */
  private _prevEditableIndex(fromIndex: number): number {
    const body = this.store.activeChapter()?.body ?? [];
    for (let i = fromIndex - 1; i >= 0; i--) {
      if (!this._nonEditableTypes.has(body[i].type)) return i;
    }
    return -1;
  }

  /** Returns the store index of the nearest editable block after `fromIndex`. */
  private _nextEditableIndex(fromIndex: number): number {
    const body = this.store.activeChapter()?.body ?? [];
    for (let i = fromIndex + 1; i < body.length; i++) {
      if (!this._nonEditableTypes.has(body[i].type)) return i;
    }
    return -1;
  }

  /** Places the caret at a character offset within a contenteditable element. */
  private _placeCursorAt(el: HTMLElement, offset: number) {
    placeCursorAt(el, offset);
  }

  /** Returns the caret offset (in characters) from the start of the element. */
  private _getCaretOffset(el: HTMLElement) {
    return getCaretOffset(el);
  }

  /** Selects all text across every contenteditable block in the chapter. */

  isTitleBlock(type: string): boolean {
    return ['halftitle', 'title', 'subtitle', 'chapter-num', 'chapter-title', 'h1'].includes(type);
  }

  /** The contiguous title or body region containing the selection anchor. */

  private _constrainSelection() {
    constrainSelection();
  }

  // ─── Other handlers ─────────────────────────────────────────────────────────

  onTypeChange(chapterId: string, blockIndex: number, event: Event) {
    this.store.saveSnapshot();
    const select = event.target as HTMLSelectElement;
    this.store.setBlockType(chapterId, blockIndex, select.value);
  }

  private _insertIndex() {
    return this.lastFocusedIndex >= 0
      ? this.lastFocusedIndex
      : this.store.activeChapter()!.body.length - 1;
  }

  insertConversation() {
    this._flushPendingInput();
    this.store.saveSnapshot();
    const chapterId = this.store.activeChapterId();
    const index = this._insertIndex() + 1;
    this.store.insertBlock(chapterId, index - 1, 'conversation');
    this.focusConversationField(index, '[data-chat-sender]');
  }

  readonly firstConversationSender = conversationFirstSender;

  removeConversation(chapterId: string, blockIndex: number) {
    const body = this.store.activeChapter()?.body;
    if (!body || this.store.activeChapterId() !== chapterId) return;
    this.store.saveSnapshot();
    if (body.length === 1) {
      this.store.replaceBlock(chapterId, blockIndex, { id: body[blockIndex].id, type: 'p', text: '' });
    } else {
      this.store.deleteBlock(chapterId, blockIndex);
    }
    this.lastFocusedIndex = -1;
    this.focusedBlockIndex.set(-1);
    this.afterEditorDelay(() => {
      const next = this._nextEditableIndex(blockIndex - 1);
      const previous = this._prevEditableIndex(blockIndex);
      this._getEditableBlock(next >= 0 ? next : previous)?.focus();
    }, 16);
  }

  onConversationKeyDown(chapterId: string, blockIndex: number,
                        messageIndex: number, event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey ||
        event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    this.addConversationMessage(chapterId, blockIndex, messageIndex);
  }

  private conversationAt(chapterId: string, blockIndex: number) {
    const chapter = this.store.activeChapter();
    return chapter?.id === chapterId ? chapter.body[blockIndex]?.conversation : undefined;
  }

  setConversationStyle(chapterId: string, blockIndex: number, value: string) {
    const chat = this.conversationAt(chapterId, blockIndex);
    if (!chat || chat.style === value) return;
    if (value !== 'classic' && value !== 'bubbles') return;
    this.store.saveSnapshot();
    this.store.updateConversation(chapterId, blockIndex, { ...chat, style: value });
  }

  private conversationEditField: EventTarget | null = null;

  focusConversationMessage(blockIndex: number) {
    this.onFocus(blockIndex);
    this.conversationEditField = null;
  }

  updateConversationMessage(chapterId: string, blockIndex: number, messageIndex: number,
                            field: keyof ConversationMessage, event: Event) {
    const chat = this.conversationAt(chapterId, blockIndex);
    if (!chat?.messages[messageIndex]) return;
    const input = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (this.conversationEditField !== input) {
      this.store.saveSnapshot();
      this.conversationEditField = input;
    }
    const value = input.value;
    const messages = chat.messages.map((message, index) =>
      index === messageIndex ? { ...message, [field]: value } : message,
    );
    this.store.updateConversation(chapterId, blockIndex, { ...chat, messages });
  }

  addConversationMessage(chapterId: string, blockIndex: number, after: number) {
    const chat = this.conversationAt(chapterId, blockIndex);
    if (!chat) return;
    const participants = [...new Set(chat.messages.map(message => message.sender.trim()).filter(Boolean))];
    const previous = chat.messages[after]?.sender.trim();
    const sender = participants.length === 2 ? participants.find(name => name !== previous) ?? '' : '';
    const messages = [...chat.messages];
    messages.splice(after + 1, 0, { sender, text: '', time: '' });
    this.store.saveSnapshot();
    this.store.updateConversation(chapterId, blockIndex, { ...chat, messages });
    this.focusConversationField(blockIndex, `[data-message-index="${after + 1}"] [data-chat-${sender ? 'text' : 'sender'}]`);
  }

  removeConversationMessage(chapterId: string, blockIndex: number, index: number) {
    const chat = this.conversationAt(chapterId, blockIndex);
    if (!chat?.messages[index]) return;
    this.store.saveSnapshot();
    const messages = chat.messages.length > 1
      ? chat.messages.filter((_, i) => i !== index)
      : [{ sender: '', text: '', time: '' }];
    this.store.updateConversation(chapterId, blockIndex, { ...chat, messages });
    this.focusConversationField(blockIndex, `[data-message-index="${Math.min(index, messages.length - 1)}"] [data-chat-sender]`);
  }

  pasteConversation(chapterId: string, blockIndex: number, index: number, event: ClipboardEvent) {
    const chat = this.conversationAt(chapterId, blockIndex);
    const current = chat?.messages[index];
    if (!chat || !current || current.sender || current.text || current.time) return;
    const lines = event.clipboardData?.getData('text/plain').trim().split(/\r?\n/).filter(line => line.trim()) ?? [];
    const matches = lines.map(line => /^([^:]{1,80}?)(?:\s+·\s+(\d{1,2}:\d{2}))?:[ \t]+(.+)$/.exec(line));
    if (matches.length < 2 || !matches.every(match => match && match[1].trim())) return;
    event.preventDefault();
    this.store.saveSnapshot();
    const messages = [...chat.messages];
    messages.splice(index, 1, ...matches.map(match => ({
      sender: match![1].trim(), time: match![2] ?? '', text: match![3],
    })));
    this.store.updateConversation(chapterId, blockIndex, { ...chat, messages });
    this.focusConversationField(blockIndex, `[data-message-index="${index + matches.length - 1}"] [data-chat-text]`);
  }

  private focusConversationField(blockIndex: number, selector: string) {
    const chapterId = this.store.activeChapterId();
    this.afterEditorDelay(() => {
      if (chapterId !== this.store.activeChapterId()) return;
      document.querySelectorAll('.ed__block-container')[blockIndex]?.querySelector<HTMLElement>(selector)?.focus();
    }, 16);
  }

  insertSceneBreak() {
    this.store.saveSnapshot();
    const chapterId = this.store.activeChapterId();
    const index = this._insertIndex();
    this.store.insertBlock(chapterId, index, 'scene-break');
    this.store.insertBlock(chapterId, index + 1, 'p', '');
  }

  insertPageBreak() {
    this.store.saveSnapshot();
    const chapterId = this.store.activeChapterId();
    const index = this._insertIndex();
    this.store.insertBlock(chapterId, index, 'page-break');
    this.store.insertBlock(chapterId, index + 1, 'p', '');
  }

  insertOrderedList() {
    this.store.saveSnapshot();
    const chapterId = this.store.activeChapterId();
    const index = this._insertIndex();
    this.store.insertBlock(chapterId, index, 'list-ordered', '', '<ol><li></li></ol>');
  }

  insertUnorderedList() {
    this.store.saveSnapshot();
    const chapterId = this.store.activeChapterId();
    const index = this._insertIndex();
    this.store.insertBlock(chapterId, index, 'list-unordered', '', '<ul><li></li></ul>');
  }

  insertTable() {
    this.store.saveSnapshot();
    const chapterId = this.store.activeChapterId();
    const index = this._insertIndex();
    this.store.insertBlock(
      chapterId,
      index,
      'table',
      '',
      '<table><tbody><tr><td></td><td></td><td></td></tr><tr><td></td><td></td><td></td></tr><tr><td></td><td></td><td></td></tr></tbody></table>',
    );
  }

  onTableInput(chapterId: string, blockIndex: number, event: Event) {
    this.tables.onTableInput(chapterId, blockIndex, event, this._suppressInput);
  }

  execCommand(command: string) {
    document.execCommand(command, false);
  }

  toggleQuote() {
    const chapter = this.store.activeChapter();
    if (!chapter) return;
    const idx = this.lastFocusedIndex >= 0 ? this.lastFocusedIndex : 0;
    const block = chapter.body[idx];
    if (!block) return;
    const newType = block.type === 'blockquote' ? 'p' : 'blockquote';
    this.store.saveSnapshot();
    this.store.setBlockType(chapter.id, idx, newType);
  }

  onAttributionInput(chapterId: string, blockIndex: number, event: Event) {
    const el = event.target as HTMLElement;
    this.store.updateBlockAttribution(chapterId, blockIndex, el.innerText);
  }

  insertImage() {
    this.images.insertImage(() => this.lastFocusedIndex);
  }

  private _focusAfterHistory() {
    const savedOffset = this._savedCaretOffset;
    this.afterEditorDelay(() => {
      let idx = this.lastFocusedIndex;
      if (idx < 0) idx = 0;
      const el = this._getEditableBlock(idx) || this._getEditableBlock(0);
      if (el) {
        el.focus();
        this._placeCursorAt(el, Math.min(savedOffset, el.textContent?.length ?? 0));
      }
    }, 50);
  }

  private afterEditorDelay(callback: () => void, delay: number) {
    const chapterId = this.store.activeChapter()?.id;
    setTimeout(() => {
      if (!this.destroyed && this.store.activeChapter()?.id === chapterId) callback();
    }, delay);
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.stopDragSelection();
    restoreEditorSelectionSurface();
    clearTimeout(this._inputTimeout);
    clearTimeout(this._storeUpdateTimeout);
  }
}
