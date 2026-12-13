import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { renameMentions } from '../../utils/notebook-text';
import { Block, Chapter } from '../../models/book.models';
import { Entry, Page, Scene, mentionOffset, scenesOf } from '../../models/notebook';
import { NotebookService } from '../../services/notebook.service';
import { EditorPositionService } from '../../services/editor-position.service';
import { createId } from '../../utils/ids';
import { sanitizeRichHtml } from '../../utils/block-html';

@Component({
  selector: 'app-notebook',
  imports: [FormsModule, TranslateModule],
  templateUrl: './notebook.component.html',
  styleUrl: './notebook.component.scss',
})
export class NotebookComponent {
  readonly nb = inject(NotebookService);
  readonly store = this.nb.store;
  readonly position = inject(EditorPositionService);
  readonly tr = inject(TranslateService);
  readonly pages: Page[] = ['scrap', 'mention', 'scene', 'research', 'event'];
  readonly filter = signal('');
  readonly replacement = signal('');
  readonly detachedScenes = computed(() => {
    const attached = new Set(this.scenes().map((s) => s.entry?.id));
    return this.store.notebook().filter((e) => e.kind === 'scene' && !attached.has(e.id));
  });
  readonly deaths = computed(() => {
    const result = new Map<string, string>();
    for (const e of this.store.notebook()) {
      if (e.kind === 'event' && e.deathOf && e.date) result.set(e.deathOf, e.date);
    }
    return result;
  });
  conflicts(e: Entry) {
    if (!e.date) return '';
    return (e.cast ?? [])
      .filter((id) => {
        const death = this.deaths().get(id);
        return death && death < e.date!;
      })
      .map((id) => this.sheet(id)?.name)
      .filter(Boolean)
      .join(', ');
  }
  wordCount(s: Scene) {
    return s.blocks.reduce((n, b) => n + (b.text?.match(/\S+/g)?.length ?? 0), 0);
  }

  readonly deleting = signal(false);
  readonly selected = computed(() =>
    this.store.notebook().find((e) => e.id === this.nb.selected()),
  );
  readonly sheets = computed(() => [...this.store.characters(), ...this.store.locations()]);
  readonly scenes = computed(() =>
    this.store
      .chapters()
      .filter((c) => c.kind === 'chapter')
      .flatMap((c) => scenesOf(c, this.store.notebook())),
  );
  readonly rows = computed(() => {
    const q = this.filter().toLowerCase();
    const page = this.nb.page();
    const rows = this.store
      .notebook()
      .filter(
        (e) =>
          (e.kind === page || (page === 'event' && e.kind === 'scene' && e.date)) &&
          [
            e.title,
            e.text,
            e.folder,
            e.date,
            this.sheet(e.entityId)?.name,
            this.anchor(e)?.chapter.title,
          ]
            .join(' ')
            .toLowerCase()
            .includes(q),
      );
    if (page === 'event') rows.sort((a, b) => (a.date || '~').localeCompare(b.date || '~'));
    if (page === 'research') rows.sort((a, b) => (a.folder || '').localeCompare(b.folder || ''));
    return rows;
  });
  readonly mentions = computed(() =>
    this.store
      .notebook()
      .filter(
        (e) => e.kind === 'mention' && e.entityId && e.entityId === this.selected()?.entityId,
      ),
  );
  readonly aliases = computed(() => [...new Set(this.mentions().map((e) => e.text))].join(' · '));
  rename(e: Entry, name: string) {
    const { changes, bodies } = renameMentions(
      this.store.chapters(),
      this.store.notebook(),
      e,
      name.trim(),
    );
    if (!changes.size) {
      window.alert(this.tr.instant('nb.missing'));
      return;
    }
    if (
      !window.confirm(
        this.tr.instant('nb.replace') + ' (' + changes.size + '): ' + e.text + ' → ' + name.trim(),
      )
    )
      return;
    this.store.saveSnapshot(this.store.notebook().filter((row) => changes.has(row.id)));
    this.store.applyNotebookBodies(bodies);
    this.store.setNotebook(this.store.notebook().map((row) => changes.get(row.id) ?? row));
    this.replacement.set('');
  }
  dragged?: Scene;
  switch(page: Page, id = '') {
    this.filter.set('');
    this.replacement.set('');
    this.deleting.set(false);
    this.nb.open(page, id);
  }
  sheet(id?: string) {
    return this.sheets().find((s) => s.id === id);
  }
  private readonly anchors = computed(() => {
    const map = new Map<string, { chapter: Chapter; index: number }>();
    for (const chapter of this.store.chapters()) {
      chapter.body.forEach((b, index) => {
        if (b.id) map.set(b.id, { chapter, index });
      });
    }
    return map;
  });
  anchor(e: Entry) {
    if (e.blockId) return this.anchors().get(e.blockId);
    const chapter = this.store.chapters().find((c) => c.id === e.chapterId);
    return chapter ? { chapter, index: 0 } : undefined;
  }
  linked(e: Entry) {
    const a = this.anchor(e);
    return (
      !!a && (e.kind !== 'mention' || mentionOffset(a.chapter.body[a.index]?.text ?? '', e) >= 0)
    );
  }
  jump(e: Entry) {
    const a = this.anchor(e);
    if (!a) return;
    this.nb.focusMention.set(e.kind === 'mention' ? e.id : '');
    this.store.focusNotebookBlock(a.chapter.id, a.index);
  }
  patch(e: Entry, change: Partial<Entry>) {
    const current = this.store.notebook().find((row) => row.id === e.id);
    if (current) this.nb.save({ ...current, ...change });
  }
  remove(e: Entry) {
    this.store.setNotebook(this.store.notebook().filter((x) => x.id !== e.id));
    this.switch(this.nb.page());
  }
  newEntry(page: Page) {
    if (page === 'scene') {
      const c = this.store.activeChapter();
      if (!c || c.kind !== 'chapter') return;
      const p: Block = { id: createId('blk'), type: 'p', text: '' };
      const body = [...c.body, { id: createId('blk'), type: 'scene-break' }, p];
      this.apply(new Map([[c.id, body]]));
      this.nb.add(page, { blockId: p.id, chapterId: c.id });
      this.store.focusNotebookBlock(c.id, body.length - 1);
    } else this.nb.add(page, { chapterId: this.store.activeChapterId() });
  }
  apply(bodies: Map<string, Block[]>) {
    this.store.saveSnapshot();
    this.store.applyNotebookBodies(bodies);
  }
  insert(e: Entry) {
    const c = this.store.activeChapter();
    if (!c) return;
    const pos = this.position.position();
    const index =
      pos?.chapterId === c.id && c.body[pos.blockIndex] ? pos.blockIndex + 1 : c.body.length;
    const body = [...c.body];
    const parts = e.parts ?? e.text.split('\n').map((text) => ({ text, html: '' }));
    const blocks = parts.map((p) => ({
      id: createId('blk'),
      type: 'p',
      text: p.text,
      ...(p.html ? { html: sanitizeRichHtml(p.html) } : {}),
    }));
    body.splice(index, 0, ...blocks);
    this.apply(new Map([[c.id, body]]));
    this.store.focusNotebookBlock(c.id, index);
  }
  editScene(s: Scene) {
    if (s.entry) this.switch('scene', s.entry.id);
    else if (s.blocks.length)
      this.nb.add('scene', { blockId: s.blocks[0].id, chapterId: s.chapter.id });
    else {
      const p = { id: createId('blk'), type: 'p', text: '' };
      const body = [...s.chapter.body];
      body.splice(s.start, 0, p);
      this.apply(new Map([[s.chapter.id, body]]));
      this.nb.add('scene', { blockId: p.id, chapterId: s.chapter.id });
    }
  }
  move(s: Scene, target: Scene) {
    if (!s || !target || target === s || this.store.review()?.mode === 'track') return;
    const all = this.scenes();
    if (!all.includes(s) || !all.includes(target)) return;
    const groups = new Map<string, Scene[]>();
    for (const c of [s.chapter, target.chapter])
      groups.set(
        c.id,
        all.filter((x) => x.chapter === c),
      );
    const from = groups.get(s.chapter.id)!;
    const to = groups.get(target.chapter.id)!;
    const at = to.indexOf(target) + (from !== to && all.indexOf(s) > all.indexOf(target) ? 1 : 0);
    from.splice(from.indexOf(s), 1);
    to.splice(at, 0, s);
    const bodies = new Map<string, Block[]>();
    for (const [id, group] of groups) {
      const first = all.find((x) => x.chapter.id === id)!;
      const body = first.chapter.body.slice(0, first.start);
      group.forEach((scene, i) => {
        if (i) body.push(scene.divider ?? { id: createId('blk'), type: 'scene-break' });
        body.push(...scene.blocks);
      });
      if (!group.length) body.push({ id: createId('blk'), type: 'p', text: '' });
      bodies.set(id, body);
    }
    this.apply(bodies);
    this.dragged = undefined;
  }
  toggle(e: Entry, id: string, checked: boolean) {
    this.patch(e, { cast: checked ? [...(e.cast ?? []), id] : e.cast?.filter((x) => x !== id) });
  }
  attach(e: Entry, input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
      window.alert(this.tr.instant('nb.image'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const current = this.store.notebook().find((row) => row.id === e.id);
      if (current) this.patch(current, { image: String(reader.result) });
    };
    reader.readAsDataURL(file);
  }
}
