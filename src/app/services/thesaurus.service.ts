import { Injectable } from '@angular/core';

export interface Synonym {
  label: string;
  replacement: string;
}

export interface ThesaurusSense {
  label: string;
  synonyms: Synonym[];
}

function lookupKey(word: string): string {
  return word.trim().normalize('NFC').replace(/’/g, "'").replace(/\s+/g, ' ').toLowerCase();
}

function dictionaryLanguage(language: string): string {
  const [base, region] = language.trim().toLowerCase().split(/[-_]/);
  if (base === 'pt') return region === 'pt' ? 'pt-PT' : 'pt-BR';
  if (['de', 'en', 'es', 'fr', 'it'].includes(base)) return base;
  throw new Error('Unsupported thesaurus language: ' + language);
}

class MyThesDictionary {
  private readonly entries = new Map<string, [number, number][]>();
  private readonly data: string;

  constructor(bytes: ArrayBuffer) {
    const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 64));
    const lineBreak = header.indexOf(10);
    if (lineBreak < 0) throw new Error('Missing MyThes encoding');
    const encoding = new TextDecoder().decode(header.subarray(0, lineBreak)).trim();
    this.data = new TextDecoder(encoding, { fatal: true }).decode(bytes);

    let cursor = this.data.indexOf('\n') + 1;
    while (cursor < this.data.length) {
      const headerEnd = this.lineEnd(cursor);
      const headerLine = this.data.slice(cursor, headerEnd).trim();
      cursor = headerEnd + 1;
      if (!headerLine) continue;
      const separator = headerLine.lastIndexOf('|');
      const count = Number(headerLine.slice(separator + 1));
      if (separator < 0 || !Number.isSafeInteger(count) || count < 1) {
        throw new Error('Invalid MyThes entry');
      }
      const start = cursor;
      for (let index = 0; index < count; index++) {
        if (cursor >= this.data.length) throw new Error('Truncated MyThes entry');
        cursor = this.lineEnd(cursor) + 1;
      }
      const key = lookupKey(headerLine.slice(0, separator));
      const ranges = this.entries.get(key);
      if (ranges) ranges.push([start, cursor]);
      else this.entries.set(key, [[start, cursor]]);
    }
  }

  private lineEnd(start: number): number {
    const end = this.data.indexOf('\n', start);
    return end < 0 ? this.data.length : end;
  }

  lookup(word: string): ThesaurusSense[] {
    const key = lookupKey(word);
    const senses: ThesaurusSense[] = [];
    for (const [start, end] of this.entries.get(key) ?? []) {
      for (const line of this.data.slice(start, end).trimEnd().split('\n')) {
        const [description, ...alternatives] = line.split('|').map(part => part.trim());
        const synonyms = new Map<string, Synonym>();
        for (const label of alternatives) {
          // MyThes appends usage notes such as "(generic term)" to individual words.
          const replacement = label.replace(/(?:\s+\([^()]+\))+$/, '').trim();
          const normalized = lookupKey(replacement);
          if (normalized && normalized !== key && !synonyms.has(normalized)) {
            synonyms.set(normalized, { label, replacement });
          }
        }
        if (synonyms.size) {
          const label = /^\(?-\)?$/.test(description) ? '' : description;
          senses.push({ label, synonyms: [...synonyms.values()] });
        }
      }
    }
    return senses;
  }
}

@Injectable({ providedIn: 'root' })
export class ThesaurusService {
  // Retain only the active dictionary, including any in-flight load.
  private cached?: { language: string; dictionary: Promise<MyThesDictionary> };

  async lookup(language: string, word: string): Promise<ThesaurusSense[]> {
    if (!lookupKey(word)) return [];
    const locale = dictionaryLanguage(language);
    if (this.cached?.language !== locale) {
      const dictionary = this.load(locale);
      this.cached = { language: locale, dictionary };
    }
    const entry = this.cached;
    try {
      return (await entry.dictionary).lookup(word);
    } catch (error) {
      if (this.cached === entry) this.cached = undefined;
      throw error;
    }
  }

  private async load(language: string): Promise<MyThesDictionary> {
    const filename = language === 'es' ? 'es.dat' : `${language}.dat.gz`;
    const response = await fetch(new URL(`thesauri/${filename}`, document.baseURI));
    if (!response.ok) throw new Error('Cannot load thesaurus');

    if (language === 'es') return new MyThesDictionary(await response.arrayBuffer());
    if (!response.body) throw new Error('Missing thesaurus data');
    const data = response.body.pipeThrough(new DecompressionStream('gzip'));
    return new MyThesDictionary(await new Response(data).arrayBuffer());
  }
}
