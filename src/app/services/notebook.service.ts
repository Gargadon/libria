import { Injectable, inject, signal, linkedSignal } from '@angular/core';
import { Entry, Page } from '../models/notebook';
import { BookStore } from '../store/book.store';
import { createId } from '../utils/ids';

@Injectable({ providedIn: 'root' })
export class NotebookService {
  readonly store = inject(BookStore);
  readonly page = signal<Page>('scrap');
  readonly selected = linkedSignal({ source: this.store.documentSession, computation: () => '' });
  readonly focusMention = signal('');
  open(page: Page, id = '') {
    this.page.set(page);
    this.selected.set(id);
    this.store.setNav('notebook');
  }
  save(entry: Entry) {
    const all = this.store.notebook();
    this.store.setNotebook(
      all.some((e) => e.id === entry.id)
        ? all.map((e) => (e.id === entry.id ? entry : e))
        : [entry, ...all],
    );
  }
  add(kind: Page, data: Partial<Entry> = {}) {
    const entry: Entry = { id: createId('entry'), kind, title: '', text: '', ...data };
    this.save(entry);
    this.open(kind, entry.id);
  }
}
