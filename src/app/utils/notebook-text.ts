import { Entry, mentionOffset } from '../models/notebook';
import { Block, Chapter } from '../models/book.models';
import { sanitizeRichHtml } from './block-html';

export function textRange(el: HTMLElement, from: number, length: number) {
  if (from < 0 || length <= 0) return null;
  const range = document.createRange();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let pos = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = pos + (node.textContent?.length ?? 0);
    if (pos <= from && from < end) range.setStart(node, from - pos);
    const to = from + length;
    if (to <= end) {
      range.setEnd(node, to - pos);
      return range;
    }
    pos = end;
  }
  return null;
}

// Work from right to left so earlier offsets and unrelated markup stay intact.
export function renameMentions(chapters: Chapter[], entries: Entry[], source: Entry, name: string) {
  const changes = new Map<string, Entry>();
  const bodies = new Map<string, Block[]>();
  if (!source.entityId || !name.trim() || name === source.text) return { changes, bodies };
  const byBlock = new Map<string, Entry[]>();
  for (const e of entries) {
    if (
      e.kind !== 'mention' ||
      !e.blockId ||
      e.entityId !== source.entityId ||
      e.text !== source.text
    )
      continue;
    if (!byBlock.has(e.blockId)) byBlock.set(e.blockId, []);
    byBlock.get(e.blockId)!.push(e);
  }
  for (const chapter of chapters) {
    chapter.body.forEach((b, i) => {
      const mentions = byBlock.get(b.id ?? '');
      if (!mentions || !b.text || ['chapter-title', 'h1'].includes(b.type)) return;
      const el = document.createElement('div');
      if (b.html) el.innerHTML = sanitizeRichHtml(b.html);
      else el.textContent = b.text;
      if (el.textContent !== b.text) return;
      const offsets = mentions
        .map((e) => ({ e, at: mentionOffset(b.text!, e) }))
        .filter((x) => x.at >= 0)
        .sort((a, b) => b.at - a.at);
      let limit = b.text.length;
      for (const { e, at } of offsets) {
        if (at + source.text.length > limit) continue;
        const range = textRange(el, at, source.text.length);
        if (!range || range.toString() !== source.text) continue;
        range.deleteContents();
        range.insertNode(document.createTextNode(name));
        limit = at;
        for (const later of offsets) {
          const updated = changes.get(later.e.id);
          if (updated) updated.offset = updated.offset! + name.length - source.text.length;
        }
        changes.set(e.id, { ...e, text: name, offset: at });
      }
      if (el.textContent !== b.text) {
        if (!bodies.has(chapter.id)) bodies.set(chapter.id, [...chapter.body]);
        bodies.get(chapter.id)![i] = { ...b, text: el.textContent ?? '', html: el.innerHTML };
      }
    });
  }
  return { changes, bodies };
}
