export type ChapterKind = 'front' | 'chapter' | 'back';
export type ChapterStatus = 'ok' | 'draft' | 'outline' | 'front' | 'back';

/** Versión del esquema del archivo, independiente de la versión de la aplicación. */
export const LIBRIA_SCHEMA_VERSION = 2;

export interface ConversationMessage {
  sender: string;
  text: string;
  time: string;
}

export interface Conversation {
  style: 'classic' | 'bubbles';
  messages: ConversationMessage[];
}

export interface Block {
  /** Ancla estable: sobrevive a la inserción de bloques anteriores. */
  id?: string;
  type: string;
  text?: string;
  html?: string;
  drop?: string;
  src?: string; // asset key for image blocks
  width?: number;
  height?: number;
  caption?: string;
  conversation?: Conversation;
  attribution?: string; // for epigraph: —Author, Work
  rotation?: number; // 0 | 90 | 180 | 270
  flipH?: boolean;
  flipV?: boolean;
}

export interface Footnote {
  id: string;
  blockIndex: number;
  content: string;
}

export function sortFootnotesByPosition(footnotes: Footnote[] | undefined, body: Block[]): Footnote[] {
  if (!footnotes?.length) return [];
  return [...footnotes].sort((a, b) => {
    if (a.blockIndex !== b.blockIndex) return a.blockIndex - b.blockIndex;
    const htmlA = body[a.blockIndex]?.html || '';
    const htmlB = body[b.blockIndex]?.html || '';
    return htmlA.indexOf(`data-fn="${a.id}"`) - htmlB.indexOf(`data-fn="${b.id}"`);
  });
}

export type ChapterTemplateId = 'title-page' | 'credits' | 'dedication' | 'acknowledgments' | 'toc';

export interface TocOptions {
  includeFrontMatter?: boolean;
  includeBackMatter?: boolean;
  showChapterNumbers?: boolean;
  showPageNumbers?: boolean;
}

export function tocEntries(chapters: Chapter[], options?: TocOptions): Chapter[] {
  return chapters.filter(c => c.templateId !== 'toc'
    && (c.kind !== 'front' || options?.includeFrontMatter !== false)
    && (c.kind !== 'back' || options?.includeBackMatter !== false));
}

export interface ChapterHeadingImage {
  assetId: string;
  width: number;
  height: number;
}

export interface Chapter {
  id: string;
  kind: ChapterKind;
  title: string;
  words: number;
  readMin?: number;
  number?: number;
  status?: ChapterStatus;
  forceOddPage?: boolean;
  body: Block[];
  footnotes?: Footnote[];
  templateId?: ChapterTemplateId;
  tocOptions?: TocOptions;
  headingImage?: ChapterHeadingImage | null;
  synopsis?: string;
  writingNotes?: string;
}

export interface Book {
  title: string;
  subtitle: string;
  author: string;
  authors: string[];
  editors: string[];
  publisher: string;
  year: number;
  isbn: string;
  paperSize: '5x8' | '6x9' | 'A5' | 'A4' | 'A6' | 'Letter';
  headingImage?: ChapterHeadingImage;
  lang?: string;
}

export interface Tweaks {
  sidebar: 'left' | 'right';
  mode: 'light' | 'dark';
  pdfxCompliant: boolean;
  bookFont: 'spectral' | 'lora' | 'eb-garamond' | 'crimson-pro' | 'inter' | 'montserrat';
  customBookFont: string | null;
  spellcheck: boolean;
  // Detailed styles
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  indentFirstLine: boolean;
  indentSize: number;
  justifyText: boolean;
  // Layout styles
  marginTop: number;
  marginBottom: number;
  marginInner: number;
  marginOuter: number;
  showPageNumbers: boolean;
  hideBlankPageNumbers: boolean;
  pageNumberingStart: 'document' | 'body';
  showHeader: boolean;
  hideFirstPageHeaderFooter: boolean;
  headerText: string;
  // Advanced Decoration
  sceneBreakType: 'asterisks' | 'asterisks3' | 'dots' | 'flourish' | 'none';
  titleAlignment: 'left' | 'center' | 'right';
  titleFontSize: number;
  titleFont: 'spectral' | 'lora' | 'eb-garamond' | 'crimson-pro' | 'inter' | 'montserrat';
  customTitleFont: string | null;
  titleBold: boolean;
  titleItalic: boolean;
  titleUnderline: boolean;
  pageNumberPosition: 'bottom-center' | 'bottom-edges' | 'top-edges';
  // Typographic tweaks
  dropCap: boolean;
  dropCapLines: number;
  firstParagraphSmallCaps: boolean;
  hyphenation: boolean;
  smartQuotes: boolean;
  smartDashes: boolean;
  smartEllipsis: boolean;
  smartOpeningSigns: boolean;
}

export interface BookTheme {
  id: string;
  /** i18n key, e.g. 'themes.classic', or a free string for custom themes */
  name: string;
  tweaks: Partial<Tweaks>;
  /** true = user-created theme; undefined/false = built-in preset */
  isCustom?: boolean;
}

export type NoteRole = 'author' | 'editor' | 'corrector' | 'publisher';
export type NoteStatus = 'unresolved' | 'resolved' | 'not-applicable';

export interface Reply {
  id: string;
  authorName: string;
  role: NoteRole;
  content: string;
  date: string;
}

export interface Note {
  id: string;
  chapterId: string;
  blockIndex: number;
  role: NoteRole;
  authorName: string;
  content: string;
  date: string;
  status: NoteStatus;
  replies: Reply[];
}

export interface WritingGoals {
  targetWords: number;
  deadline: string;
  dailyTargetWords?: number;
  dailyProgress?: Record<string, number>;
}

/** Ronda de revisión editorial abierta sobre el documento. */
export interface ReviewRound {
  id: string;
  author: string;
  role: NoteRole;
  startedAt: string;
  baselineRevision: number;
  /** Revisión de esquema con la que se abrió la ronda. */
  schemaVersion: number;
}

/**
 * Estado de revisión. Las marcas no se guardan: se derivan comparando `baseline`
 * (texto aceptado) con los capítulos actuales (texto propuesto).
 */
export interface ReviewState {
  mode: 'off' | 'track';
  round: ReviewRound | null;
  baseline: Chapter[] | null;
}

export interface Misspelling {
  word: string;
  blockIndex: number;
  start: number;
  end: number;
  suggestions: string[];
}

export interface SearchResult {
  chapterId: string;
  chapterTitle: string;
  chapterKind: ChapterKind;
  chapterNumber?: number;
  blockIndex: number;
  blockType: string;
  matchIndex: number;
  before: string;
  match: string;
  after: string;
}

export interface RecentProject {
  path: string;
  title: string;
  date: string;
}

export interface PersonalConfig {
  avatar: string;
  userName: string;
  previewWidth: number;
  language: string;
  mode: 'light' | 'dark';
  interfaceStyle?: 'classic' | 'modern';
  sidebar?: Tweaks['sidebar'];
  spellcheck?: boolean;
}

export interface CharacterSheet {
  id: string;
  name: string;
  content: string;
  chapterIds?: string[];
}

export interface LocationSheet extends CharacterSheet {}

export interface LibriaDocument {
  notebook?: import('./notebook').Entry[];
  libriaVersion: string;
  /** Esquema del formato; 1 en documentos anteriores a la identidad de bloques. */
  schemaVersion?: number;
  /** Contador monótono de guardados con contenido. */
  revision?: number;
  modifiedAt?: string;
  modifiedBy?: string;
  metadata: Book | null;
  preferences: Tweaks;
  session: {
    lastActiveChapterId: string;
  };
  chapters: Chapter[];
  notes?: Note[];
  assets?: Record<string, string>;
  writingGoals?: WritingGoals;
  characters?: CharacterSheet[];
  locations?: LocationSheet[];
  /** Control de cambios: ronda abierta y estado aceptado de referencia. */
  review?: ReviewState | null;
}
