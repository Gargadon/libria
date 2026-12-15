import { computed, effect, inject } from '@angular/core';
import { signalStore, withState, withMethods, withComputed, patchState, watchState, withHooks } from '@ngrx/signals';
import { Book, BookTheme, Block, Chapter, ChapterKind, ChapterTemplateId, Tweaks, LibriaDocument, Note, NoteRole, NoteStatus, Reply, SearchResult, PersonalConfig, WritingGoals, Footnote, CharacterSheet, LocationSheet, ReviewRound, ReviewState } from '../models/book.models';
import { PersonalConfigService } from '../services/personal-config.service';
import { SpellCheckService } from '../services/spell-check.service';
import { AssetService } from '../services/asset.service';
import { CustomThemesService } from '../services/custom-themes.service';
import { environment } from '../../environments/environment';
import { migrateLibriaDocument, validateLibriaDocument, withBlockIds } from '../utils/document-validator';
import { AdaptiveLayout } from '../services/adaptive-layout.service';
import { Entry } from '../models/notebook';
import { createId } from '../utils/ids';
import { localWritingDate } from '../utils/writing-date';

interface ManuscriptSnapshot {
  chapters: Chapter[];
  notes: Note[];
  mentions?: Entry[];
}

// Restore only text anchors affected by a rename. Keep later notebook edits intact.
function restoreMentions(entries: Entry[], snapshot: ManuscriptSnapshot) {
  if (!snapshot.mentions) return entries;
  const saved = new Map(snapshot.mentions.map(e => [e.id,e]));
  return entries.map(e => {
    const old = saved.get(e.id);
    return old ? { ...e, text: old.text, offset: old.offset } : e;
  });
}

export interface BookState {
  documentSession: number;
  /** Contador monótono de guardados con contenido; base de las revisiones del documento. */
  documentRevision: number;
  modifiedAt: string;
  modifiedBy: string;
  book: Book | null;
  chapters: Chapter[];
  notes: Note[];
  activeChapterId: string;
  tweaks: Tweaks;
  past: ManuscriptSnapshot[];
  future: ManuscriptSnapshot[];
  isDirty: boolean;
  ui: {
    showStyles: boolean;
    showTweaks: boolean;
    sidebarOpen: boolean;
    previewOpen: boolean;
    zenMode: boolean;
    activeNav: 'manuscript' | 'styles' | 'layout' | 'export' | 'metadata' | 'search' | 'outline' | 'dictionary' | 'attachments' | 'productivity' | 'worldbuilding' | 'notebook';
    focusBlockIndex: number | null;
    focusNewProject: boolean;
  };
  exportPrefs: {
    includeCover: boolean;
    includeNotes: boolean;
    includeReviewMarks: boolean;
    exportMode: 'all' | 'selection';
    selectedChapterIds: string[];
  };
  searchQuery: string;
  searchResults: SearchResult[];
  replaceQuery: string;
  personalConfig: PersonalConfig;
  isSaving: boolean;
  isExporting: boolean;
  exportStatus: string;
  writingGoals: WritingGoals;
  // Measured start pages from the print preview DOM (1-indexed); empty until preview is opened
  printPageMap: Record<string, number>;
  customThemes: BookTheme[];
  notebook: Entry[];
  characters: CharacterSheet[];
  locations: LocationSheet[];
  /** Ronda de revisión abierta y estado aceptado de referencia. */
  review: ReviewState | null;
}

const initialState: BookState = {
  documentSession: 0,
  documentRevision: 0,
  modifiedAt: '',
  modifiedBy: '',
  book: null,
  chapters: [],
  notes: [],
  activeChapterId: '',
  notebook: [],
  characters: [],
  locations: [],
  review: null,
  tweaks: {
    sidebar: 'right',
    mode: 'light',
    bookFont: 'lora',
    customBookFont: null,
    spellcheck: true,
    fontSize: 12,
    lineHeight: 1.6,
    paragraphSpacing: 4,
    indentFirstLine: true,
    indentSize: 0.5,
    justifyText: false,
    marginTop: 20,
    marginBottom: 20,
    marginInner: 25,
    marginOuter: 15,
    showPageNumbers: true,
    hideBlankPageNumbers: false,
    pageNumberingStart: 'document',
    showHeader: true,
    hideFirstPageHeaderFooter: true,
    headerText: '',
    sceneBreakType: 'asterisks3',
    titleAlignment: 'center',
    titleFontSize: 16,
    titleFont: 'spectral',
    customTitleFont: null,
    titleBold: true,
    titleItalic: false,
    titleUnderline: false,
    pageNumberPosition: 'bottom-center',
    dropCap: true,
    dropCapLines: 3,
    firstParagraphSmallCaps: true,
    hyphenation: true,
    smartQuotes: true,
    smartDashes: true,
    smartEllipsis: true,
    smartOpeningSigns: true,
    pdfxCompliant: false
  },
  past: [],
  future: [],
  isDirty: false,
  ui: {
    showStyles: false,
    showTweaks: false,
    sidebarOpen: true,
    previewOpen: true,
    zenMode: false,
    activeNav: 'manuscript' as 'manuscript' | 'styles' | 'layout' | 'metadata' | 'export' | 'search' | 'outline' | 'dictionary' | 'attachments' | 'productivity' | 'worldbuilding' | 'notebook',
    focusBlockIndex: null,
    focusNewProject: false,
  },
  exportPrefs: {
    includeCover: true,
    includeNotes: false,
    includeReviewMarks: false,
    exportMode: 'all' as 'all' | 'selection',
    selectedChapterIds: [] as string[],
  },
  searchQuery: '',
  searchResults: [],
  replaceQuery: '',
  personalConfig: { avatar: '', userName: '', previewWidth: 460, language: 'es', mode: 'light' },
  isSaving: false,
  isExporting: false,
  exportStatus: '',
  writingGoals: { targetWords: 0, deadline: '', dailyTargetWords: 0, dailyProgress: {} },
  printPageMap: {},
  customThemes: [],
};

function uiLocale(lang: string): string {
  const map: Record<string, string> = { en: 'en-US', fr: 'fr-FR', it: 'it-IT', pt: 'pt-BR' };
  return map[lang] || 'es-ES';
}

function untitledLabel(lang: string): string {
  const map: Record<string, string> = { en: 'Untitled', fr: 'Sans titre', it: 'Senza titolo', pt: 'Sem título' };
  return map[lang] || 'Sin título';
}

const blockWordCounts = new WeakMap<object, { text: string | undefined; count: number }>();

function literalSearchPattern(query: string): RegExp {
  return new RegExp(query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'giu');
}

const bodyWordCounts = new WeakMap<Chapter['body'], number>();

function calculateWords(body: Chapter['body']): number {
  const cachedTotal = bodyWordCounts.get(body);
  if (cachedTotal !== undefined) return cachedTotal;
  const total = body.reduce((sum, b) => {
    const cached = blockWordCounts.get(b);
    if (cached && cached.text === b.text) return sum + cached.count;
    const text = (b.type === 'conversation'
      ? b.conversation?.messages.map(message => message.text).join(' ') ?? ''
      : b.text ?? '').trim();
    const count = text ? text.split(/\s+/).length : 0;
    blockWordCounts.set(b, { text: b.text, count });
    return sum + count;
  }, 0);
  bodyWordCounts.set(body, total);
  return total;
}

function calculateReadMin(words: number): number {
  return Math.max(1, Math.ceil(words / 200));
}

const sectionOrder: Record<ChapterKind, number> = { front: 0, chapter: 1, back: 2 };

function sectionEnd(chapters: Chapter[], kind: ChapterKind): number {
  for (let index = chapters.length - 1; index >= 0; index--) {
    if (sectionOrder[chapters[index].kind] <= sectionOrder[kind]) return index + 1;
  }
  return 0;
}

export const BookStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withComputed((state, layout = inject(AdaptiveLayout)) => ({
    previewVisible: computed(() => layout.compact() ? layout.pane() === 'preview' : state.ui.previewOpen()),
    zenMode: computed(() => !layout.compact() && state.ui.zenMode()),
    sidebarVisible: computed(() => layout.compact() ? layout.pane() === 'sidebar' : state.ui.sidebarOpen()),
    activeChapter: computed(() => 
      state.chapters().find(c => c.id === state.activeChapterId())
    ),
    activeNotes: computed(() => 
      state.notes().filter(n => n.chapterId === state.activeChapterId())
        .sort((a, b) => a.blockIndex - b.blockIndex)
    ),
    totalWords: computed(() => 
      state.chapters().reduce((sum, c) => sum + (c.words || 0), 0)
    ),
    totalReadMin: computed(() => 
      state.chapters()
        .filter(c => c.kind === 'chapter')
        .reduce((sum, c) => sum + (c.readMin || 0), 0)
    ),
    mainChaptersCount: computed(() => 
      state.chapters().filter(c => c.kind === 'chapter').length
    ),
    maxWords: computed(() => 
      state.chapters().reduce((max, c) => Math.max(max, c.words || 0), 0)
    ),
    pageSize: computed(() => {
      const size = state.book()?.paperSize || '5x8';
      switch (size) {
        case '5x8': return '5in 8in';
        case '6x9': return '6in 9in';
        case 'Letter': return '8.5in 11in';
        case 'A5': return '148mm 210mm';
        case 'A4': return '210mm 297mm';
        case 'A6': return '105mm 148mm';
        default: return '5in 8in';
      }
    }),
    bookFontFamily: computed(() => {
      const custom = state.tweaks.customBookFont();
      if (custom) return `"${custom}", serif`;
      const font = state.tweaks.bookFont();
      switch (font) {
        case 'eb-garamond': return "'EB Garamond', serif";
        case 'crimson-pro': return "'Crimson Pro', serif";
        case 'lora': return "'Lora', serif";
        case 'spectral': return "'Spectral', serif";
        case 'inter': return "'Inter', sans-serif";
        case 'montserrat': return "'Montserrat', sans-serif";
        default: return "serif";
      }
    }),
    titleFontFamily: computed(() => {
      const custom = state.tweaks.customTitleFont();
      if (custom) return `"${custom}", serif`;
      const font = state.tweaks.titleFont();
      switch (font) {
        case 'eb-garamond': return "'EB Garamond', serif";
        case 'crimson-pro': return "'Crimson Pro', serif";
        case 'lora': return "'Lora', serif";
        case 'spectral': return "'Spectral', serif";
        case 'inter': return "'Inter', sans-serif";
        case 'montserrat': return "'Montserrat', sans-serif";
        default: return "serif";
      }
    }),
    wordsProgress: computed(() => {
      const target = state.writingGoals.targetWords();
      if (!target) return 0;
      return Math.min(100, Math.round((state.chapters().reduce((s, c) => s + (c.words || 0), 0) / target) * 100));
    }),
    daysToDeadline: computed(() => {
      const dl = state.writingGoals.deadline();
      if (!dl) return null;
      const diff = Math.ceil((new Date(dl).getTime() - Date.now()) / 86_400_000);
      return diff;
    }),
    documentLang: computed(() => state.book()?.lang || 'es-MX'),
    domLang: computed(() => {
      const lang = state.book()?.lang || 'es-MX';
      if (lang.startsWith('es-')) return 'es';
      if (lang.startsWith('fr-')) return 'fr';
      if (lang.startsWith('it-')) return 'it';
      if (lang.startsWith('de-')) return 'de';
      if (lang.startsWith('pt-')) return 'pt';
      return lang;
    })
  })),
  withMethods((store, layout = inject(AdaptiveLayout)) => ({
    markAsDirty() { patchState(store, { isDirty: true }); },
    saveSnapshot(mentions?: Entry[]) {
      patchState(store, (state) => {
        const last = state.past[state.past.length - 1];
        // Skip if state is identical to last snapshot (same references)
        if (!mentions && last && last.chapters === state.chapters && last.notes === state.notes) {
          return state;
        }
        return {
          past: [...state.past.slice(-19), {
            mentions,
            chapters: state.chapters,
            notes: state.notes
          }],
          future: []
        };
      });
    },
    undo() {
      patchState(store, (state) => {
        if (state.past.length === 0) return state;
        const previous = state.past[state.past.length - 1];
        const newPast = state.past.slice(0, state.past.length - 1);
        return {
          notebook: restoreMentions(state.notebook, previous),
          chapters: previous.chapters,
          notes: previous.notes,
          past: newPast,
          future: [{
            mentions: previous.mentions && state.notebook.filter(e => previous.mentions!.some(m => m.id === e.id)),
            chapters: state.chapters, 
            notes: state.notes 
          }, ...state.future],
          isDirty: true
        };
      });
    },
    redo() {
      patchState(store, (state) => {
        if (state.future.length === 0) return state;
        const next = state.future[0];
        const newFuture = state.future.slice(1);
        return {
          notebook: restoreMentions(state.notebook, next),
          chapters: next.chapters,
          notes: next.notes,
          past: [...state.past, {
            mentions: next.mentions && state.notebook.filter(e => next.mentions!.some(m => m.id === e.id)),
            chapters: state.chapters, 
            notes: state.notes 
          }],
          future: newFuture,
          isDirty: true
        };
      });
    },
    loadDocument(doc: LibriaDocument, assetService: AssetService) {
      const migrated = migrateLibriaDocument(doc);
      validateLibriaDocument(migrated);
      layout.pane.set('editor');
      assetService.load(migrated.assets || {});
      const { mode, sidebar, spellcheck } = store.personalConfig();
      patchState(store, {
        documentSession: store.documentSession() + 1,
        searchQuery: '',
        searchResults: [],
        documentRevision: typeof migrated.revision === 'number' ? migrated.revision : 0,
        modifiedAt: migrated.modifiedAt ?? '',
        modifiedBy: migrated.modifiedBy ?? '',
        past: [],
        future: [],
        book: migrated.metadata,
        chapters: migrated.chapters,
        notes: migrated.notes || [],
        notebook: migrated.notebook ?? [],
        characters: migrated.characters || [],
        locations: migrated.locations || [],
        review: migrated.review ?? null,
        activeChapterId: migrated.session?.lastActiveChapterId || migrated.chapters[0]?.id || '',
        tweaks: {
          ...store.tweaks(),
          ...migrated.preferences,
          mode,
          ...(sidebar !== undefined ? { sidebar } : {}),
          ...(spellcheck !== undefined ? { spellcheck } : {}),
        },
        writingGoals: { ...initialState.writingGoals, ...(migrated.writingGoals || {}) },
        isDirty: false,
        ui: initialState.ui
      });
    },
    createNewProject(imported?: { title: string; chapters: Chapter[] }) {
      layout.pane.set('editor');
      const author = store.personalConfig().userName;
      const lang = store.personalConfig().language;
      const newProjectLabels: Record<string, { title: string; chapter: string; docLang: string }> = {
        en: { title: 'New Book',      chapter: 'Chapter 1',  docLang: 'en-US' },
        fr: { title: 'Nouveau livre', chapter: 'Chapitre 1', docLang: 'fr-FR' },
        it: { title: 'Nuovo libro',   chapter: 'Capitolo 1', docLang: 'it-IT' },
        de: { title: 'Neues Buch',    chapter: 'Kapitel 1',  docLang: 'de-DE' },
        pt: { title: 'Novo Livro',    chapter: 'Capítulo 1', docLang: 'pt-BR' },
      };
      const labels = newProjectLabels[lang] || { title: 'Nuevo Libro', chapter: 'Capítulo 1', docLang: 'es-MX' };
      const newBook: Book = {
        title: imported?.title || labels.title,
        subtitle: '',
        author: author,
        authors: author ? [author] : [],
        editors: [],
        publisher: '',
        year: new Date().getFullYear(),
        isbn: '',
        paperSize: '5x8',
        lang: labels.docLang
      };
      const firstChapter: Chapter = {
        id: 'ch-' + Date.now().toString(36),
        kind: 'chapter',
        title: labels.chapter,
        words: 0,
        readMin: 0,
        number: 1,
        status: 'draft',
        body: [
          { id: createId('blk'), type: 'chapter-title', text: labels.chapter },
          { id: createId('blk'), type: 'p', text: '' }
        ]
      };
      const chapters = imported?.chapters.length ? imported.chapters.map(withBlockIds) : [firstChapter];
      patchState(store, {
        documentSession: store.documentSession() + 1,
        searchQuery: '',
        searchResults: [],
        documentRevision: 0,
        modifiedAt: '',
        modifiedBy: '',
        book: newBook,
        chapters,
        notes: [],
        notebook: [],
        characters: [],
        locations: [],
        activeChapterId: chapters[0].id,
        review: null,
        writingGoals: initialState.writingGoals,
        isDirty: true,
        past: [],
        future: [],
        ui: imported ? initialState.ui : {
          ...initialState.ui,
          focusBlockIndex: firstChapter.body.findIndex(block => block.type === 'p'),
          focusNewProject: true,
        }
      });
    },
    setNav(nav: BookState['ui']['activeNav']) {
      if (layout.compact()) layout.pane.set('sidebar');
      patchState(store, (state) => ({
        ui: { ...state.ui, activeNav: nav, showStyles: nav === 'styles', sidebarOpen: layout.compact() ? state.ui.sidebarOpen : true }
      }));
    },
    closeSidebar() {
      if (layout.compact()) return layout.pane.set('editor');
      patchState(store, (state) => ({ ui: { ...state.ui, sidebarOpen: false } }));
    },
    toggleZenMode() {
      if (layout.compact()) return;
      patchState(store, (state) => ({ ui: { ...state.ui, zenMode: !state.ui.zenMode } }));
    },
    togglePreview() {
      if (layout.compact()) return layout.pane.update(pane => pane === 'preview' ? 'editor' : 'preview');
      patchState(store, (state) => ({ ui: { ...state.ui, previewOpen: !state.ui.previewOpen } }));
    },
    updateUi(ui: Partial<BookState['ui']>) {
      patchState(store, (state) => ({
        ui: { ...state.ui, ...ui }
      }));
    },
    addNote(chapterId: string, blockIndex: number, role: NoteRole, authorName: string, content: string) {
      const newNote: Note = {
        id: 'nt-' + Date.now().toString(36),
        chapterId,
        blockIndex,
        role,
        authorName,
        content,
        date: new Date().toLocaleDateString(uiLocale(store.personalConfig().language), { day: 'numeric', month: 'short' }),
        status: 'unresolved',
        replies: []
      };
      patchState(store, (state) => ({
        notes: [...state.notes, newNote],
        isDirty: true
      }));
    },
    updateNoteStatus(noteId: string, status: NoteStatus) {
      patchState(store, (state) => ({
        notes: state.notes.map(n => n.id === noteId ? { ...n, status } : n),
        isDirty: true
      }));
    },
    addReply(noteId: string, role: NoteRole, authorName: string, content: string) {
      const newReply: Reply = {
        id: 'rp-' + Date.now().toString(36),
        authorName,
        role,
        content,
        date: new Date().toLocaleDateString(uiLocale(store.personalConfig().language), { day: 'numeric', month: 'short' })
      };
      patchState(store, (state) => ({
        notes: state.notes.map(n =>
          n.id === noteId ? { ...n, replies: [...n.replies, newReply] } : n
        ),
        isDirty: true
      }));
    },
    deleteNote(noteId: string) {
      patchState(store, (state) => ({
        notes: state.notes.filter(n => n.id !== noteId),
        isDirty: true
      }));
    },
    addFootnote(chapterId: string, blockIndex: number, footnoteId: string, content: string) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, footnotes: [...(c.footnotes || []), { id: footnoteId, blockIndex, content }] }
            : c
        ),
        isDirty: true
      }));
    },
    updateFootnote(chapterId: string, footnoteId: string, content: string) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, footnotes: (c.footnotes || []).map((fn) =>
                fn.id === footnoteId ? { ...fn, content } : fn
              )}
            : c
        ),
        isDirty: true
      }));
    },
    deleteFootnote(chapterId: string, footnoteId: string) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, footnotes: (c.footnotes || []).filter((fn) => fn.id !== footnoteId) }
            : c
        ),
        isDirty: true
      }));
    },
    updateBookMetadata(metadata: Partial<Book>) {
      patchState(store, (state) => ({
        book: state.book ? { ...state.book, ...metadata } : null,
        isDirty: true
      }));
    },
    addCharacter(name: string) {
      const newChar: CharacterSheet = {
        id: createId('char'),
        name,
        content: ''
      };
      patchState(store, (state) => ({
        characters: [...state.characters, newChar],
        isDirty: true
      }));
    },
    updateCharacter(id: string, name: string, content: string) {
      patchState(store, (state) => ({
        characters: state.characters.map(c => c.id === id ? { ...c, name, content } : c),
        isDirty: true
      }));
    },
    setSheetChapterLink(type: 'character' | 'location', sheetId: string, chapterId: string, linked: boolean) {
      const key = type === 'character' ? 'characters' : 'locations';
      patchState(store, (state) => {
        const sheet = state[key].find(item => item.id === sheetId);
        if (!sheet || !state.chapters.some(chapter => chapter.id === chapterId)) return state;
        const ids = sheet.chapterIds ?? [];
        if (ids.includes(chapterId) === linked) return state;
        const chapterIds = linked ? [...ids, chapterId] : ids.filter(id => id !== chapterId);
        return {
          [key]: state[key].map(item => item.id === sheetId ? { ...item, chapterIds } : item),
          isDirty: true,
        };
      });
    },
    deleteCharacter(id: string) {
      patchState(store, (state) => ({
        characters: state.characters.filter(c => c.id !== id),
        isDirty: true
      }));
    },
    addLocation(name: string) {
      const newLoc: LocationSheet = {
        id: createId('loc'),
        name,
        content: ''
      };
      patchState(store, (state) => ({
        locations: [...state.locations, newLoc],
        isDirty: true
      }));
    },
    updateLocation(id: string, name: string, content: string) {
      patchState(store, (state) => ({
        locations: state.locations.map(l => l.id === id ? { ...l, name, content } : l),
        isDirty: true
      }));
    },
    deleteLocation(id: string) {
      patchState(store, (state) => ({
        locations: state.locations.filter(l => l.id !== id),
        isDirty: true
      }));
    },
    closeDocument(assetService: AssetService) {
      assetService.clear();
      patchState(store, {
        documentSession: store.documentSession() + 1,
        searchQuery: '',
        searchResults: [],
        documentRevision: 0,
        modifiedAt: '',
        modifiedBy: '',
        notebook: [],
        book: null,
        chapters: [],
        notes: [],
        activeChapterId: '',
        review: null,
        writingGoals: initialState.writingGoals,
        isDirty: false,
        past: [],
        future: [],
        ui: { ...initialState.ui, activeNav: 'manuscript' }
      });
    },
    deleteChapter(chapterId: string) {
      patchState(store, (state) => {
        const newChapters = state.chapters.filter(c => c.id !== chapterId);
        if (newChapters.length === 0) return state; // Prevent empty chapters list
        
        let newActiveId = state.activeChapterId;
        if (state.activeChapterId === chapterId) {
          const index = state.chapters.findIndex(c => c.id === chapterId);
          newActiveId = newChapters[Math.min(index, newChapters.length - 1)].id;
        }

        return {
          chapters: newChapters,
          notes: state.notes.filter(n => n.chapterId !== chapterId),
          activeChapterId: newActiveId,
          isDirty: true
        };
      });
    },
    setActiveChapter(id: string) {
      layout.pane.set('editor');
      patchState(store, { activeChapterId: id });
    },
    goToSearchResult(chapterId: string, blockIndex: number) {
      layout.pane.set('editor');
      patchState(store, {
        activeChapterId: chapterId,
        ui: { ...store.ui(), activeNav: 'manuscript', focusBlockIndex: blockIndex }
      });
    },
    clearFocusBlock() {
      patchState(store, (state) => ({
        ui: { ...state.ui, focusBlockIndex: null, focusNewProject: false }
      }));
    },
    markAsSaved() {
      patchState(store, { isDirty: false });
    },
    /** Sello del documento; lo fija el guardado, no el contenido en cada lectura. */
    setDocumentStamp(revision: number, modifiedAt: string, modifiedBy: string) {
      patchState(store, { documentRevision: revision, modifiedAt, modifiedBy });
    },
    beginReview(round: ReviewRound, baseline: Chapter[]) {
      patchState(store, { review: { mode: 'track', round, baseline }, isDirty: true });
    },
    setReviewBaseline(baseline: Chapter[]) {
      const review = store.review();
      if (!review) return;
      patchState(store, { review: { ...review, baseline }, isDirty: true });
    },
    endReview() {
      patchState(store, { review: null, isDirty: true });
    },
    setNotebook(entries: Entry[]) {
      patchState(store, { notebook: entries, isDirty: true });
    },
    focusNotebookBlock(chapterId: string, index: number) {
      if (layout.mode() === 'phone') layout.pane.set('editor');
      patchState(store, { activeChapterId: chapterId, ui: { ...store.ui(), focusBlockIndex: index } });
    },
    // Remap positional annotations by stable block identity, including across chapters.
    applyNotebookBodies(bodies: Map<string, Block[]>) {
      const targets = new Map<string, {chapterId: string; blockIndex: number}>();
      const chapters = store.chapters().map(c => {
        const body = bodies.get(c.id);
        if (!body) return c;
        body.forEach((b, blockIndex) => {
          if (b.id) targets.set(b.id, {chapterId:c.id, blockIndex});
        });
        const words = calculateWords(body);
        return { ...c, body, words, readMin: calculateReadMin(words), footnotes: [] as Footnote[] };
      });
      const target = (chapterId: string, i: number) => {
        const id = store.chapters().find(c => c.id === chapterId)?.body[i]?.id;
        return id ? targets.get(id) : undefined;
      };
      for (const c of store.chapters()) {
        if (!bodies.has(c.id)) continue;
        for (const fn of c.footnotes ?? []) {
          const dest = target(c.id, fn.blockIndex) ?? {chapterId:c.id,blockIndex:fn.blockIndex};
          chapters.find(ch => ch.id === dest.chapterId)!.footnotes!.push({...fn,blockIndex:dest.blockIndex});
        }
      }
      const notes = store.notes().map(n => ({...n, ...target(n.chapterId,n.blockIndex)}));
      patchState(store,{chapters,notes,isDirty:true});
    },
    setChapters(chapters: Chapter[]) {
      patchState(store, { chapters, isDirty: true });
    },
    replaceBlock(chapterId: string, blockIndex: number, block: Block) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((chapter) => {
          if (chapter.id !== chapterId) return chapter;
          const body = chapter.body.map((current, index) => (index === blockIndex ? { ...block } : current));
          const words = calculateWords(body);
          return { ...chapter, body, words, readMin: calculateReadMin(words) };
        }),
        isDirty: true,
      }));
    },
    insertBlockAt(chapterId: string, blockIndex: number, block: Block) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((chapter) => {
          if (chapter.id !== chapterId) return chapter;
          const body = [
            ...chapter.body.slice(0, blockIndex),
            { ...block },
            ...chapter.body.slice(blockIndex),
          ];
          const words = calculateWords(body);
          return { ...chapter, body, words, readMin: calculateReadMin(words) };
        }),
        isDirty: true,
      }));
    },
    setIsSaving(isSaving: boolean) {
      patchState(store, { isSaving });
    },
    setExporting(isExporting: boolean, exportStatus = '') {
      patchState(store, { isExporting, exportStatus });
    },
    addChapter(kind: ChapterKind = 'chapter') {
      layout.pane.set('editor');
      patchState(store, (state) => {
        const chapters = state.chapters;
        const lastChapter = [...chapters].reverse().find(c => c.kind === 'chapter');
        const newChapter: Chapter = {
          id: 'ch-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
          kind,
          title: untitledLabel(store.personalConfig().language),
          words: 0,
          readMin: 0,
          number: kind === 'chapter' ? (lastChapter?.number ?? 0) + 1 : undefined,
          status: 'draft',
          body: kind === 'chapter'
            ? [{ id: createId('blk'), type: 'chapter-title', text: untitledLabel(store.personalConfig().language) }, { id: createId('blk'), type: 'p', text: '' }]
            : [{ id: createId('blk'), type: 'p', text: '' }]
        };
        const insertAt = sectionEnd(chapters, kind);
        return {
          chapters: [
            ...chapters.slice(0, insertAt),
            newChapter,
            ...chapters.slice(insertAt)
          ],
          activeChapterId: newChapter.id,
          isDirty: true
        };
      });
    },
    addChapterFromTemplate(templateId: ChapterTemplateId) {
      layout.pane.set('editor');
      patchState(store, (state) => {
        const book = state.book;
        const lang = store.personalConfig().language;
        const titleMap: Record<ChapterTemplateId, Record<string, string>> = {
          'title-page':      { es: 'Portadilla', en: 'Title Page', fr: 'Page de titre', it: 'Frontespizio', pt: 'Folha de rosto', de: 'Titelseite' },
          'credits':         { es: 'Créditos', en: 'Credits', fr: 'Crédits', it: 'Crediti', pt: 'Créditos', de: 'Impressum' },
          'dedication':      { es: 'Dedicatoria', en: 'Dedication', fr: 'Dédicace', it: 'Dedica', pt: 'Dedicatória', de: 'Widmung' },
          'acknowledgments': { es: 'Agradecimientos', en: 'Acknowledgments', fr: 'Remerciements', it: 'Ringraziamenti', pt: 'Agradecimentos', de: 'Danksagung' },
          'toc':             { es: 'Contenido', en: 'Contents', fr: 'Table des matières', it: 'Indice', pt: 'Sumário', de: 'Inhalt' },
        };
        const l = lang.slice(0, 2);
        const title = titleMap[templateId][l] ?? titleMap[templateId]['en'];

        const bodyMap: Record<ChapterTemplateId, () => Chapter['body']> = {
          'title-page': () => [
            { type: 'title',     text: book?.title     ?? '' },
            { type: 'subtitle',  text: book?.subtitle  ?? '' },
            { type: 'author',    text: (book?.authors ?? []).join(', ') || book?.author || '' },
            { type: 'publisher', text: book?.publisher ?? '' },
          ],
          'credits': () => {
            const allRights: Record<string, string> = {
              es: 'Todos los derechos reservados.',
              en: 'All rights reserved.',
              fr: 'Tous droits réservés.',
              it: 'Tutti i diritti riservati.',
              pt: 'Todos os direitos reservados.',
              de: 'Alle Rechte vorbehalten.',
            };
            return [
              { type: 'p', text: `© ${book?.year ?? new Date().getFullYear()} ${book?.author ?? ''}` },
              { type: 'p', text: book?.isbn ? `ISBN: ${book.isbn}` : 'ISBN: ' },
              { type: 'p', text: book?.publisher ?? '' },
              { type: 'p', text: allRights[l] ?? allRights['en'] },
            ];
          },
          'dedication': () => [
            { type: 'dedication', text: '' },
          ],
          'acknowledgments': () => [
            { type: 'h1', text: title },
            { type: 'p',  text: '' },
          ],
          'toc': () => [],
        };

        const newChapter: Chapter = {
          id: 'ch-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
          kind: 'front',
          title,
          words: 0,
          readMin: 0,
          status: 'front' as any,
          templateId,
          body: bodyMap[templateId]().map((block) => ({ ...block, id: createId('blk') })),
        };

        const chapters = state.chapters;
        const insertAt = sectionEnd(chapters, 'front');
        return {
          chapters: [
            ...chapters.slice(0, insertAt),
            newChapter,
            ...chapters.slice(insertAt),
          ],
          activeChapterId: newChapter.id,
          isDirty: true,
        };
      });
    },
    addChapters(newChapters: Chapter[], newNotes: Note[] = []) {
      patchState(store, (state) => ({
        chapters: [...state.chapters, ...newChapters.map((chapter) => withBlockIds(chapter))],
        notes: [...state.notes, ...newNotes],
        isDirty: true
      }));
    },
    reorderChapter(chapterId: string, targetId: string | null, after: boolean, kind?: ChapterKind) {
      const chapters = store.chapters();
      const source = chapters.find(c => c.id === chapterId);
      const target = chapters.find(c => c.id === targetId);
      const destinationKind = target?.kind ?? kind;
      if (!source || source === target || !destinationKind || (targetId !== null && !target)) return;
      const moved: Chapter = source.kind === destinationKind ? source : {
        ...source,
        kind: destinationKind,
        status: destinationKind === 'chapter' ? 'draft' : destinationKind,
        number: destinationKind === 'chapter'
          ? Math.max(0, ...chapters.filter(c => c.kind === 'chapter').map(c => c.number || 0)) + 1
          : undefined,
      };
      const reordered = chapters.filter(c => c.id !== chapterId);
      const groupEnd = reordered.map(c => c.kind).lastIndexOf(destinationKind);
      const kinds: ChapterKind[] = ['front', 'chapter', 'back'];
      const nextGroup = reordered.findIndex(c => kinds.indexOf(c.kind) > kinds.indexOf(destinationKind));
      const destination = target
        ? reordered.findIndex(c => c.id === targetId) + (after ? 1 : 0)
        : groupEnd >= 0 ? groupEnd + 1 : nextGroup >= 0 ? nextGroup : reordered.length;
      reordered.splice(destination, 0, moved);
      if (reordered.every((c, i) => c === chapters[i])) return;
      patchState(store, state => ({
        past: [...state.past.slice(-19), { chapters: state.chapters, notes: state.notes }],
        future: [],
        chapters: reordered,
        isDirty: true
      }));
    },
    moveChapter(chapterId: string, direction: 'up' | 'down') {
      patchState(store, (state) => {
        const idx = state.chapters.findIndex(c => c.id === chapterId);
        if (idx === -1) return state;
        const chapter = state.chapters[idx];
        const step = direction === 'up' ? -1 : 1;
        let swapIdx = idx + step;
        while (swapIdx >= 0 && swapIdx < state.chapters.length) {
          if ((state.chapters[swapIdx].kind ?? 'chapter') === (chapter.kind ?? 'chapter')) break;
          swapIdx += step;
        }
        if (swapIdx < 0 || swapIdx >= state.chapters.length) return state;
        const chapters = [...state.chapters];
        [chapters[idx], chapters[swapIdx]] = [chapters[swapIdx], chapters[idx]];
        return { chapters, isDirty: true };
      });
    },
    updateChapterMeta(chapterId: string, meta: Partial<Pick<Chapter, 'title' | 'number' | 'forceOddPage' | 'status' | 'tocOptions'>>) {
      patchState(store, (state) => ({
        chapters: state.chapters.map(c => 
          c.id === chapterId ? { ...c, ...meta } : c
        ),
        isDirty: true
      }));
    },
    updateChapterPlanning(chapterId: string, planning: Partial<Pick<Chapter, 'synopsis' | 'writingNotes' | 'headingImage'>>) {
      const update = (chapters: Chapter[]) => chapters.map(chapter =>
        chapter.id === chapterId ? { ...chapter, ...planning } : chapter,
      );
      patchState(store, (state) => ({
        chapters: update(state.chapters),
        past: state.past.map(snapshot => ({ ...snapshot, chapters: update(snapshot.chapters) })),
        future: state.future.map(snapshot => ({ ...snapshot, chapters: update(snapshot.chapters) })),
        review: state.review?.baseline
          ? { ...state.review, baseline: update(state.review.baseline) }
          : state.review,
        isDirty: true,
      }));
    },
    updateChapterBlock(chapterId: string, blockIndex: number, text: string, html?: string, replacement?: {
      endIndex: number;
      paragraphs: { text: string; html?: string }[];
    }) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) => {
          if (c.id !== chapterId) return c;
          
          const editedBlock = c.body[blockIndex];
          const isTitleBlock = editedBlock.type === 'h1' || editedBlock.type === 'chapter-title';
          const prefix = c.body.slice(0, blockIndex);
          prefix.push({ ...editedBlock, text, html });
          const following = replacement?.paragraphs.map((paragraph): Block => ({
            id: createId('blk'), type: 'p', text: paragraph.text, ...(paragraph.html ? { html: paragraph.html } : {}),
          })) ?? [];
          const newBody = prefix.concat(following, c.body.slice((replacement?.endIndex ?? blockIndex) + 1));
          const words = calculateWords(newBody);

          return {
            ...c,
            title: isTitleBlock ? (text || untitledLabel(store.personalConfig().language)) : c.title,
            body: newBody,
            words,
            readMin: calculateReadMin(words)
          };
        }),
        isDirty: true
      }));
    },
    setBlockType(chapterId: string, blockIndex: number, type: string) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? {
                ...c,
                body: c.body.map((b, i) =>
                  i === blockIndex ? { ...b, type } : b
                )
              }
            : c
        ),
        isDirty: true
      }));
    },
    insertBlock(chapterId: string, afterIndex: number, type: string, text: string = '', html?: string) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) => {
          if (c.id !== chapterId) return c;
          const newBody = [
            ...c.body.slice(0, afterIndex + 1),
            { id: createId('blk'), type, text, ...(html ? { html } : {}),
              ...(type === 'conversation' ? {
                conversation: { style: 'classic' as const, messages: [{ sender: '', text: '', time: '' }] },
              } : {}),
            },
            ...c.body.slice(afterIndex + 1),
            ...(type === 'conversation' && afterIndex === c.body.length - 1
              ? [{ id: createId('blk'), type: 'p', text: '' }]
              : []),
          ];
          const words = calculateWords(newBody);
          return { ...c, body: newBody, words, readMin: calculateReadMin(words) };
        }),
        isDirty: true
      }));
    },
    updateConversation(chapterId: string, blockIndex: number, conversation: NonNullable<Block['conversation']>) {
      patchState(store, (state) => ({
        chapters: state.chapters.map(chapter => {
          if (chapter.id !== chapterId || chapter.body[blockIndex]?.type !== 'conversation') return chapter;
          const body = chapter.body.map((block, index) =>
            index === blockIndex ? { ...block, conversation } : block,
          );
          const words = calculateWords(body);
          return { ...chapter, body, words, readMin: calculateReadMin(words) };
        }),
        isDirty: true,
      }));
    },
    splitBlock(chapterId: string, blockIndex: number, cursorPosition: number) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) => {
          if (c.id !== chapterId) return c;
          const newBody = [
            ...c.body.slice(0, blockIndex),
            { ...c.body[blockIndex], id: c.body[blockIndex].id ?? createId('blk'), text: c.body[blockIndex].text?.substring(0, cursorPosition) || '', html: undefined },
            { id: createId('blk'), type: 'p', text: c.body[blockIndex].text?.substring(cursorPosition) || '' },
            ...c.body.slice(blockIndex + 1)
          ];
          const words = calculateWords(newBody);
          return { ...c, body: newBody, words, readMin: calculateReadMin(words) };
        }),
        isDirty: true
      }));
    },
    mergeWithPrevious(chapterId: string, blockIndex: number) {
      patchState(store, (state) => {
        const chapter = state.chapters.find(c => c.id === chapterId);
        if (!chapter || blockIndex <= 0) return state;

        const prevBlock = chapter.body[blockIndex - 1];
        const currentBlock = chapter.body[blockIndex];
        const mergedText = (prevBlock.text || '') + (currentBlock.text || '');

        const newBody = [
          ...chapter.body.slice(0, blockIndex - 1),
          { ...prevBlock, text: mergedText, html: undefined },
          ...chapter.body.slice(blockIndex + 1)
        ];

        const words = calculateWords(newBody);
        return {
          chapters: state.chapters.map(c =>
            c.id === chapterId ? { ...chapter, body: newBody, words, readMin: calculateReadMin(words) } : c
          ),
          isDirty: true
        };
      });
    },
    deleteBlock(chapterId: string, blockIndex: number) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) => {
          if (c.id !== chapterId) return c;
          const newBody = c.body.filter((_, i) => i !== blockIndex);
          const words = calculateWords(newBody);
          return { ...c, body: newBody, words, readMin: calculateReadMin(words) };
        }),
        isDirty: true
      }));
    },
    mergeBlockWithNext(chapterId: string, blockIndex: number) {
      patchState(store, (state) => {
        const chapter = state.chapters.find(c => c.id === chapterId);
        if (!chapter || blockIndex >= chapter.body.length - 1) return state;

        const currentBlock = chapter.body[blockIndex];
        const nextBlock    = chapter.body[blockIndex + 1];
        const mergedText   = (currentBlock.text || '') + (nextBlock.text || '');

        const newBody = [
          ...chapter.body.slice(0, blockIndex),
          { ...currentBlock, text: mergedText, html: undefined },
          ...chapter.body.slice(blockIndex + 2)
        ];

        const words = calculateWords(newBody);
        return {
          chapters: state.chapters.map(c =>
            c.id === chapterId ? { ...chapter, body: newBody, words, readMin: calculateReadMin(words) } : c
          ),
          isDirty: true
        };
      });
    },
    insertImageBlock(chapterId: string, afterIndex: number, assetKey: string, width?: number, height?: number) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? {
                ...c,
                body: [
                  ...c.body.slice(0, afterIndex + 1),
                  { id: createId('blk'), type: 'image', src: assetKey, width, height },
                  ...c.body.slice(afterIndex + 1)
                ]
              }
            : c
        ),
        isDirty: true
      }));
    },
    setImageSrc(chapterId: string, blockIndex: number, assetKey: string, width: number, height: number) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, body: c.body.map((b, i) => i === blockIndex ? { ...b, src: assetKey, width, height } : b) }
            : c
        ),
        isDirty: true
      }));
    },
    updateImageSize(chapterId: string, blockIndex: number, width: number, height: number) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, body: c.body.map((b, i) => i === blockIndex ? { ...b, width, height } : b) }
            : c
        ),
        isDirty: true
      }));
    },
    updateImageCaption(chapterId: string, blockIndex: number, caption: string) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, body: c.body.map((b, i) => i === blockIndex ? { ...b, caption } : b) }
            : c
        ),
        isDirty: true
      }));
    },
    updateBlockAttribution(chapterId: string, blockIndex: number, attribution: string) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, body: c.body.map((b, i) => i === blockIndex ? { ...b, attribution } : b) }
            : c
        ),
        isDirty: true
      }));
    },
    updateImageTransform(chapterId: string, blockIndex: number, transform: { rotation?: number; flipH?: boolean; flipV?: boolean }) {
      patchState(store, (state) => ({
        chapters: state.chapters.map((c) =>
          c.id === chapterId
            ? { ...c, body: c.body.map((b, i) => i === blockIndex ? { ...b, ...transform } : b) }
            : c
        ),
        isDirty: true
      }));
    },
    updateTweak<K extends keyof Tweaks>(key: K, value: Tweaks[K]) {
      const UI_ONLY_TWEAKS: (keyof Tweaks)[] = ['sidebar', 'mode', 'spellcheck'];
      const dirty = !UI_ONLY_TWEAKS.includes(key);
      patchState(store, (state) => ({
        tweaks: { ...state.tweaks, [key]: value },
        ...(dirty ? { isDirty: true } : { personalConfig: { ...state.personalConfig, [key]: value } })
      }));
    },
    applyTheme(theme: BookTheme) {
      patchState(store, (state) => ({
        tweaks: { ...state.tweaks, ...theme.tweaks },
        isDirty: true
      }));
    },
    saveCustomTheme(name: string): BookTheme {
      const customThemesService = inject(CustomThemesService);
      const UI_ONLY: (keyof Tweaks)[] = ['sidebar', 'mode', 'spellcheck'];
      const tweaksCopy = Object.fromEntries(
        Object.entries(store.tweaks()).filter(([k]) => !UI_ONLY.includes(k as keyof Tweaks))
      ) as Partial<Tweaks>;
      const theme: BookTheme = {
        id: crypto.randomUUID(),
        name,
        tweaks: tweaksCopy,
        isCustom: true
      };
      const updated = customThemesService.save(theme);
      patchState(store, { customThemes: updated });
      return theme;
    },
    addCustomTheme(theme: BookTheme): void {
      const customThemesService = inject(CustomThemesService);
      const updated = customThemesService.save(theme);
      patchState(store, { customThemes: updated });
    },
    deleteCustomTheme(id: string): void {
      const customThemesService = inject(CustomThemesService);
      const updated = customThemesService.delete(id);
      patchState(store, { customThemes: updated });
    },
    setThemeMode(mode: 'light' | 'dark') {
      patchState(store, (state) => ({
        tweaks: { ...state.tweaks, mode },
        personalConfig: { ...state.personalConfig, mode }
      }));
    },
    updateExportPrefs(prefs: Partial<BookState['exportPrefs']>) {
      patchState(store, (state) => ({
        exportPrefs: { ...state.exportPrefs, ...prefs }
      }));
    },
    setReplaceQuery(query: string) {
      patchState(store, { replaceQuery: query });
    },
    setPersonalConfig(config: PersonalConfig) {
      patchState(store, { personalConfig: config });
    },
    setWritingGoals(goals: WritingGoals) {
      patchState(store, { writingGoals: goals, isDirty: true });
    },
    setPrintPageMap(map: Record<string, number>) {
      patchState(store, { printPageMap: map });
    },
    search(query: string) {
      if (!query.trim()) {
        patchState(store, { searchQuery: query, searchResults: [] });
        return;
      }
      const results: SearchResult[] = [];
      const pattern = literalSearchPattern(query);
      for (const chapter of store.chapters()) {
        for (let bi = 0; bi < chapter.body.length; bi++) {
          const block = chapter.body[bi];
          const text = block.text || '';
          let match: RegExpExecArray | null;
          let matchIndex = 0;
          while ((match = pattern.exec(text)) !== null) {
            const start = match.index;
            const end = pattern.lastIndex;
            results.push({
              chapterId: chapter.id,
              chapterTitle: chapter.title,
              chapterKind: chapter.kind,
              chapterNumber: chapter.number,
              blockIndex: bi,
              blockType: block.type,
              matchIndex: matchIndex++,
              before: text.slice(Math.max(0, start - 40), start),
              match: match[0],
              after: text.slice(end, end + 40)
            });
          }
        }
      }
      const ui = store.ui();
      patchState(store, {
        searchQuery: query,
        searchResults: results,
        ui: ui.activeNav === 'search' && !ui.showStyles ? ui : { ...ui, activeNav: 'search', showStyles: false }
      });
    },
    replaceAll(replaceWith: string) {
      const query = store.searchQuery();
      if (!query.trim() || !store.chapters().length) return;
      
      const pattern = literalSearchPattern(query);
      const chapters = store.chapters().map(chapter => {
        let changed = false;
        const body = chapter.body.map(block => {
          const text = block.text || '';
          pattern.lastIndex = 0;
          if (!pattern.test(text)) return block;
          changed = true;
          return { ...block, text: text.replace(pattern, replaceWith), html: undefined };
        });
        if (!changed) return chapter;

        const words = calculateWords(body);
        return { ...chapter, body, words, readMin: calculateReadMin(words) };
      });

      patchState(store, {
        chapters,
        replaceQuery: replaceWith,
        searchResults: [],
        searchQuery: '',
        isDirty: true
      });
    }
  })),
  withHooks({
    onInit(store) {
      const personalConfigService = inject(PersonalConfigService);
      const customThemesService = inject(CustomThemesService);
      const spellCheckService = inject(SpellCheckService);
      const assetService = inject(AssetService);

      // Load initial personal config
      const saved = personalConfigService.load();
      patchState(store, { personalConfig: saved });

      // Load custom themes from localStorage
      const savedThemes = customThemesService.load();
      if (savedThemes.length) {
        patchState(store, { customThemes: savedThemes });
      }

      patchState(store, {
        tweaks: {
          ...store.tweaks(),
          mode: saved.mode,
          ...(saved.sidebar !== undefined ? { sidebar: saved.sidebar } : {}),
          ...(saved.spellcheck !== undefined ? { spellcheck: saved.spellcheck } : {}),
        },
      });

      // Effect to save personal config whenever it changes
      effect(() => {
        const config = store.personalConfig();
        personalConfigService.save(config);
      });

      // The session boundary excludes opening, reloading, and closing manuscripts.
      // Count net change in manuscript words, including cuts and undo.
      let previousSession = -1;
      let previousWords = 0;
      let previousChapters: Chapter[] | undefined;
      watchState(store, (state) => {
        const sameSession = previousSession === state.documentSession;
        if (sameSession && previousChapters === state.chapters) return;
        const words = state.chapters.reduce((sum, { body }) => sum + calculateWords(body), 0);
        const delta = words - previousWords;
        previousSession = state.documentSession;
        previousWords = words;
        previousChapters = state.chapters;
        if (!sameSession || !state.book || !delta) return;

        const date = localWritingDate();
        const progress = state.writingGoals.dailyProgress ?? {};
        patchState(store, {
          writingGoals: {
            ...state.writingGoals,
            dailyProgress: { ...progress, [date]: (progress[date] ?? 0) + delta },
          },
        });
      });

      // Sync spell checker language with the desktop WebView
      effect(() => {
        const lang = store.documentLang();
        if (spellCheckService.isAvailable) {
          spellCheckService.setLanguage(lang);
        }
      });

      // Sync HTML lang attribute for CSS hyphenation
      effect(() => {
        document.documentElement.lang = store.domLang();
      });
    }
  })
);
