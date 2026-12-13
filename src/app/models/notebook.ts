import type { Block, Chapter } from './book.models';

export type Page = 'scrap' | 'mention' | 'scene' | 'research' | 'event';
export interface Entry {
  id: string;
  kind: Page;
  title: string;
  text: string;
  chapterId?: string;
  blockId?: string;
  offset?: number;
  entityId?: string;
  date?: string;
  folder?: string;
  url?: string;
  image?: string;
  deathOf?: string;
  pov?: string;
  cast?: string[];
  place?: string;
  status?: string;
  parts?: { text: string; html?: string }[];
}
export interface Scene {
  chapter: Chapter;
  start: number;
  blocks: Block[];
  divider?: Block;
  entry?: Entry;
}
export function scenesOf(chapter: Chapter, entries: Entry[]): Scene[] {
  const scenes: Scene[] = [];
  const byAnchor = new Map(entries.filter((e) => e.kind === 'scene').map((e) => [e.blockId, e]));
  let start = 0;
  while (['chapter-num', 'chapter-title', 'h1'].includes(chapter.body[start]?.type)) start++;
  for (let i = start; i <= chapter.body.length; i++) {
    if (i < chapter.body.length && chapter.body[i].type !== 'scene-break') continue;
    const blocks = chapter.body.slice(start, i);
    const divider =
      chapter.body[start - 1]?.type === 'scene-break' ? chapter.body[start - 1] : undefined;
    const anchor = blocks.find((b) => byAnchor.has(b.id));
    scenes.push({
      chapter,
      start,
      blocks,
      divider,
      entry: anchor ? byAnchor.get(anchor.id) : undefined,
    });
    start = i + 1;
  }
  return scenes;
}

// Resolve only an exact match or an unambiguous relocation within the same block.
export function mentionOffset(text: string, e: Entry) {
  if (!e.text) return -1;
  if (e.offset !== undefined && text.startsWith(e.text, e.offset)) return e.offset;
  const i = text.indexOf(e.text);
  return i === text.lastIndexOf(e.text) ? i : -1;
}

export function validateNotebook(value: unknown) {
  if (value === undefined) return;
  const ids = new Set<string>();
  const strings = [
    'title',
    'text',
    'blockId',
    'chapterId',
    'entityId',
    'deathOf',
    'folder',
    'date',
    'url',
    'image',
    'place',
    'pov',
    'status',
  ];
  if (
    !Array.isArray(value) ||
    value.some((e) => {
      if (!e || typeof e.id !== 'string' || !e.id || ids.has(e.id)) return true;
      ids.add(e.id);
      return (
        !['scrap', 'mention', 'scene', 'research', 'event'].includes(e.kind) ||
        typeof e.title !== 'string' ||
        typeof e.text !== 'string' ||
        strings.some((k) => e[k] !== undefined && typeof e[k] !== 'string') ||
        (e.offset !== undefined && (!Number.isSafeInteger(e.offset) || e.offset < 0)) ||
        (e.cast !== undefined &&
          (!Array.isArray(e.cast) || e.cast.some((id: unknown) => typeof id !== 'string'))) ||
        (e.image !== undefined && !/^data:image\/(png|jpeg|webp);base64,/i.test(e.image)) ||
        (e.parts !== undefined &&
          (!Array.isArray(e.parts) ||
            e.parts.some(
              (p: Block) =>
                !p ||
                typeof p.text !== 'string' ||
                (p.html !== undefined && typeof p.html !== 'string'),
            )))
      );
    })
  )
    throw new Error('Cuaderno de escritura inválido.');
}
