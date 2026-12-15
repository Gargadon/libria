import { driveApi } from '../../drive-api';
import { androidDocument, isAndroid } from '../../android';
import { Injectable, computed, inject, signal, DestroyRef } from '@angular/core';
import { BookStore } from '../store/book.store';
import { AssetService } from './asset.service';
import { Chapter, LibriaDocument, LIBRIA_SCHEMA_VERSION } from '../models/book.models';
import { RecentProjectsService } from './recent-projects.service';
import { environment } from '../../environments/environment';
import { migrateLibriaDocument, validateLibriaDocument } from '../utils/document-validator';

@Injectable({ providedIn: 'root' })
export class FileService {
  readonly store = inject(BookStore);
  readonly assetService = inject(AssetService);
  readonly recentProjects = inject(RecentProjectsService);
  currentPath: string | null = null;
  readonly driveLink = signal<DriveLink | null>(null);
  readonly syncState = signal<'idle' | 'working' | 'saved' | 'pending' | 'conflict'>('idle');
  readonly syncError = signal('');
  readonly autoSync = signal(true);
  private epoch = 0;
  private syncing = false;
  private syncRequested = false;
  readonly conflictVersion = signal<string | null>(null);
  private driveWrites: Promise<unknown> = Promise.resolve();
  private driveCache?: { epoch: number; path: string; content: string };
  private readonly serializedDocument = computed(() =>
    JSON.stringify(this.buildDoc(this.assetService.assets()), null, 2));
  private readonly online = () => {
    if (this.driveLink() && this.autoSync() && this.syncState() !== 'conflict') void this.syncDrive();
  };
  constructor() {
    const interval = setInterval(() => {
      if (this.driveLink() && this.autoSync() && this.syncState() !== 'conflict') void this.syncDrive();
    }, 30_000);
    window.addEventListener('online', this.online);
    inject(DestroyRef).onDestroy(() => { clearInterval(interval); window.removeEventListener('online', this.online); });
  }
  private cacheDriveCopy(content: string, epoch: number, updatedLink?: DriveLink): Promise<string | null> {
    const task = this.driveWrites.catch(() => {}).then(async () => {
      if (epoch !== this.epoch) return null;
      const link = updatedLink ?? this.driveLink();
      if (!link) return null;
      const cached = this.driveCache;
      if (!updatedLink && cached?.epoch === epoch && cached.content === content) return cached.path;
      const path = await driveApi()!.driveCacheFile(link, content);
      if (epoch !== this.epoch) return null;
      this.currentPath = path;
      this.driveCache = { epoch, path, content };
      if (updatedLink) this.driveLink.set(updatedLink);
      return path;
    });
    this.driveWrites = task;
    return task;
  }
  private detachDrive() { this.epoch++; this.driveCache = undefined; this.syncRequested = false; this.conflictVersion.set(null); this.driveLink.set(null); this.syncState.set('idle'); this.syncError.set(''); }
  documentContent(): string { return this.serializedDocument(); }
  async openDriveDocument(document: DriveDocument): Promise<void> {
    this.validateExternalDocument(document.content);
    const epoch = this.epoch, previous = this.documentContent();
    const task = this.driveWrites.catch(() => {}).then(async () => {
      if (epoch !== this.epoch || this.documentContent() !== previous) throw new Error('El documento abierto cambió. Vuelve a abrir el archivo de Drive.');
      const path = await driveApi()!.driveCacheFile(document, document.content);
      if (epoch !== this.epoch || this.documentContent() !== previous) {
        const currentLink = this.driveLink();
        if (epoch === this.epoch && currentLink?.id === document.id && currentLink.account === document.account) {
          await driveApi()!.driveCacheFile(currentLink, this.documentContent());
        }
        throw new Error('El documento abierto cambió. Vuelve a abrir el archivo de Drive.');
      }
      this.openExternalDocument(document.content);
      const link = { ...document, baseline: document.baseline || this.documentContent() };
      delete (link as Partial<DriveDocument>).content;
      const openedEpoch = this.epoch;
      await driveApi()!.driveCacheFile(link, this.documentContent());
      if (openedEpoch !== this.epoch) return;
      this.currentPath = path;
      this.driveLink.set(link);
      this.recentProjects.add(path, document.name, 'drive');
      this.syncState.set(this.documentContent() === link.baseline ? 'saved' : 'pending');
    });
    this.driveWrites = task;
    await task;
    if (this.autoSync()) void this.syncDrive();
  }
  async uploadDriveCopy(folderId = 'root', name = this.defaultName()): Promise<void> {
    if (!this.store.book()) throw new Error('Abre o crea un documento antes de guardarlo en Drive.');
    if (this.syncing) throw new Error('Espera a que termine la sincronización actual.');
    this.syncing = true;
    try {
      const epoch = this.epoch, content = this.documentContent();
      const link = await driveApi()!.driveCreateFile(name, content, folderId);
      const path = await driveApi()!.driveCacheFile({ ...link, baseline: content }, content);
      if (epoch !== this.epoch) return;
      this.currentPath = path;
      this.driveLink.set({ ...link, baseline: content });
      this.conflictVersion.set(null); this.syncError.set('');
      this.recentProjects.add(path, link.name, 'drive');
      if (this.documentContent() === content) this.store.markAsSaved();
      this.syncState.set(this.documentContent() === content ? 'saved' : 'pending');
    } finally { await this.finishDriveSync(); }
  }
  async syncDrive(): Promise<void> {
    let link = this.driveLink();
    const api = driveApi();
    if (!link || !api) return;
    if (this.syncing) { this.syncRequested = true; return; }
    this.syncing = true;
    this.syncRequested = false;
    const epoch = this.epoch, content = this.documentContent();
    this.syncState.set('working'); this.syncError.set('');
    try {
      // Local copy is saved before any network request; the link stays outside .libria.
      const path = await this.cacheDriveCopy(content, epoch);
      if (epoch !== this.epoch) return;
      if (!path) return;
      link = this.driveLink()!;
      this.currentPath = path;
      const status = await api.driveStatus();
      if (!status.connected || status.account?.email !== link.account) throw new Error('Conecta la cuenta de Drive de este documento para sincronizar.');
      const remote = await api.driveFileMetadata(link.id);
      if (epoch !== this.epoch) return;
      const localChanged = content !== link.baseline;
      if (remote.trashed || remote.unavailable) throw new Error('El documento está en la papelera de Drive o ya no está disponible. Tu copia local se conserva: puedes guardarla como un documento nuevo.');
      if (remote.version !== link.version) {
        if (localChanged) {
          const document = await api.driveReadFile(link.id, true);
          if (epoch !== this.epoch) return;
          // The app may have closed after Google accepted an upload but before
          // we could persist its acknowledgement. Equal content is not a conflict.
          if (!this.sameDriveContent(document.content, content)) {
            if (link.baseline && this.sameDriveContent(document.content, link.baseline)) {
              await this.writeDriveChanges(link, document.version, content, epoch);
              return;
            }
            this.conflictVersion.set(document.version);
            this.syncState.set('conflict'); return;
          }
          const updated = { ...link, name: document.name, version: document.version, baseline: content };
          await this.cacheDriveCopy(this.documentContent(), epoch, updated);
          if (epoch !== this.epoch) return;
          if (this.documentContent() === content) this.store.markAsSaved();
          this.syncState.set(this.documentContent() === content ? 'saved' : 'pending');
          return;
        }
        if (this.documentContent() !== content) { this.syncState.set('conflict'); return; }
        const document = await api.driveReadFile(link.id, true);
        if (epoch !== this.epoch) return;
        if (this.documentContent() !== content) { this.syncState.set('conflict'); return; }
        await this.openDriveDocument(document);
      } else if (localChanged) {
        await this.writeDriveChanges(link, link.version, content, epoch);
        return;
      }
      if (epoch === this.epoch) this.syncState.set(this.documentContent() === this.driveLink()?.baseline ? 'saved' : 'pending');
    } catch (error) {
      if (epoch === this.epoch) { this.syncState.set('pending'); this.syncError.set(error instanceof Error ? error.message : String(error)); }
    } finally {
      await this.finishDriveSync();
    }
  }

  private async finishDriveSync(): Promise<void> {
    this.syncing = false;
    if (this.driveLink() && this.syncRequested && this.syncState() !== 'conflict' && !this.syncError()) await this.syncDrive();
  }

  private sameDriveContent(left: string, right: string): boolean {
    if (left === right) return true;
    const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical)
      : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
    try { return JSON.stringify(canonical(JSON.parse(left))) === JSON.stringify(canonical(JSON.parse(right))); }
    catch { return false; }
  }

  private async writeDriveChanges(link: DriveLink, version: string, content: string, epoch: number): Promise<void> {
    const result = await driveApi()!.driveWriteFile(link.id, version, content, link.account);
    if (epoch !== this.epoch) return;
    if (result.conflict) { this.conflictVersion.set(null); this.syncState.set('conflict'); return; }
    if (!result.version) throw new Error('Drive no confirmó la versión guardada. Vuelve a sincronizar.');
    const updated = { ...link, version: result.version, name: result.name || link.name, baseline: content };
    await this.cacheDriveCopy(this.documentContent(), epoch, updated);
    if (epoch !== this.epoch) return;
    this.conflictVersion.set(null);
    if (this.documentContent() === content) this.store.markAsSaved();
    this.syncState.set(this.documentContent() === content ? 'saved' : 'pending');
  }

  async replaceDriveVersion(): Promise<void> {
    const link = this.driveLink(), version = this.conflictVersion();
    if (!link || !version || this.syncing) return;
    const epoch = this.epoch, content = this.documentContent();
    this.syncing = true; this.syncState.set('working'); this.syncError.set('');
    try {
      if (!await this.cacheDriveCopy(content, epoch) || epoch !== this.epoch) return;
      await this.writeDriveChanges(link, version, content, epoch);
    } catch (error) {
      if (epoch === this.epoch) { this.syncState.set('conflict'); this.syncError.set(String(error)); }
    } finally { await this.finishDriveSync(); }
  }

  private get isDesktop(): boolean {
    return !!(window as any).desktopAPI;
  }

  get canSilentSave(): boolean {
    if (isAndroid() || this.isDesktop) return !!this.currentPath;
    return !!(window as any).__libriaFileHandle;
  }

  buildDoc(assets = this.assetService.getAll()): LibriaDocument {
    const { mode: _mode, ...rest } = this.store.tweaks();
    return {
      libriaVersion: environment.version,
      schemaVersion: LIBRIA_SCHEMA_VERSION,
      revision: this.store.documentRevision(),
      modifiedAt: this.store.modifiedAt(),
      modifiedBy: this.store.modifiedBy(),
      metadata: this.store.book(),
      preferences: { ...rest, mode: undefined as any },
      session: {
        lastActiveChapterId: this.store.activeChapterId()
      },
      chapters: this.store.chapters(),
      notes: this.store.notes(),
      assets,
      writingGoals: this.store.writingGoals(),
      notebook: this.store.notebook(),
      characters: this.store.characters(),
      locations: this.store.locations(),
      review: this.store.review()
    };
  }

  private defaultName(): string {
    return (this.store.book()?.title || 'Mi_Libro').replace(/\s+/g, '_') + '.libria';
  }

  validateExternalDocument(content: string): void {
    validateLibriaDocument(migrateLibriaDocument(JSON.parse(content)));
  }

  openExternalDocument(content: string): void {
    this.validateExternalDocument(content);
    this.store.loadDocument(JSON.parse(content), this.assetService);
    this.detachDrive();
    this.currentPath = null;
    (window as any).__libriaFileHandle = null;
  }

  async saveLibriaFile(saveAs: boolean = false, syncAfterSave = true): Promise<boolean> {
    this.store.setIsSaving(true);
    // El sello se fija antes de serializar para que lo escrito y el estado en memoria
    // coincidan; si el guardado no se completa (diálogo cancelado, error, cambio de
    // documento) se restaura para no fabricar una revisión inexistente.
    const previousStamp = {
      revision: this.store.documentRevision(),
      modifiedAt: this.store.modifiedAt(),
      modifiedBy: this.store.modifiedBy(),
    };
    this.store.setDocumentStamp(
      previousStamp.revision + 1,
      new Date().toISOString(),
      this.store.personalConfig().userName || '',
    );
    const epoch = this.epoch;
    const json = this.documentContent();
    let saved = false;

    try {
      if (!saveAs && this.driveLink()) {
        const path = await this.cacheDriveCopy(json, epoch);
        if (!path || epoch !== this.epoch) return false;
        this.recentProjects.add(path, this.store.book()?.title || this.defaultName(), 'drive');
        if (this.documentContent() === json) this.store.markAsSaved();
        if (this.syncState() !== 'conflict') {
          this.syncState.set(json === this.driveLink()?.baseline ? 'saved' : 'pending');
          if (syncAfterSave) void this.syncDrive();
        }
        saved = true;
        return true;
      }
      if (isAndroid()) {
        const result = await androidDocument({
          op: 'save', name: this.defaultName(), text: json,
          path: saveAs ? undefined : this.currentPath ?? undefined,
        });
        if (result.cancelled || epoch !== this.epoch) return false;
        if (saveAs && this.driveLink()) this.detachDrive();
        this.currentPath = result.writable ? result.path ?? null : null;
        if (result.path) this.recentProjects.add(result.path, this.store.book()?.title || this.defaultName());
        if (this.documentContent() === json) this.store.markAsSaved();
        saved = true;
        return true;
      }
      if (this.isDesktop) {
        const api = window.desktopAPI!;
        let path = this.currentPath;
        if (saveAs || !path) {
          path = await api.saveDialog(this.defaultName());
          if (!path) {
            this.store.setIsSaving(false);
            return false;
          }
        }
        await api.writeFile(path, json);
        if (epoch !== this.epoch) return false;
        this.currentPath = path;
        this.recentProjects.add(path, this.store.book()?.title || this.defaultName(), !saveAs && this.driveLink() ? 'drive' : 'local');
        if (this.documentContent() === json) this.store.markAsSaved();
        if (saveAs) this.detachDrive();
        saved = true;
      } else {
        const blob = new Blob([json], { type: 'application/json' });
        const defaultName = this.defaultName();

        if ('showSaveFilePicker' in window) {
          let handle = (window as any).__libriaFileHandle;
          if (saveAs || !handle) {
            handle = await (window as any).showSaveFilePicker({
              suggestedName: defaultName,
              types: [{
                description: 'Documento Libria',
                accept: { 'application/json': ['.libria', '.json'] }
              }]
            });
          }
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          (window as any).__libriaFileHandle = handle;
          this.store.markAsSaved();
          saved = true;
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = defaultName;
          a.click();
          URL.revokeObjectURL(url);
          this.store.markAsSaved();
          saved = true;
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        console.error(err);
        if (isAndroid() && !saveAs && epoch === this.epoch) this.currentPath = null;
        await this.showError('No se pudo guardar el documento', (err as Error).message);
      }
    } finally {
      if (!saved && epoch === this.epoch) {
        this.store.setDocumentStamp(previousStamp.revision, previousStamp.modifiedAt, previousStamp.modifiedBy);
      }
      // Small delay to make the bar visible even for fast saves
      setTimeout(() => {
        this.store.setIsSaving(false);
      }, 800);
    }
    return saved;
  }

  private openingDrop = false;

  async openDroppedPaths(paths: string[]): Promise<void> {
    if (!window.desktopAPI) return;
    const files = paths.map(path => ({
      name: path.split(/[/\\]/).pop() || path,
      text: () => window.desktopAPI!.readFile(path),
    }));
    await this.openDroppedFiles(files, paths.length === 1 ? paths[0] : undefined);
  }

  async openDroppedFiles(files: Pick<File, 'name' | 'text'>[], nativePath?: string): Promise<void> {
    if (this.openingDrop) return;
    this.openingDrop = true;
    try {
      if (files.length !== 1 || !/\.(libria|json)$/i.test(files[0].name)) {
        await this.showError('No se pudo abrir el documento', 'Suelta un solo archivo .libria o .json.');
        return;
      }
      const file = files[0];
      const content = await file.text();
      this.validateExternalDocument(content);
      if (this.store.isDirty()) {
        const question = 'Hay cambios sin guardar. ¿Quieres descartarlos y abrir este documento?';
        const discard = this.isDesktop
          ? await (await import('@tauri-apps/plugin-dialog')).confirm(question, { title: 'Abrir documento', kind: 'warning' })
          : window.confirm(question);
        if (!discard) return;
      }
      if (nativePath) {
        await this.openLibriaFileByPath(nativePath);
        return;
      }
      // A browser File has no writable native path. Clear the previous target so
      // saving this document cannot overwrite the project that was open before.
      this.openExternalDocument(content);
    } catch (error) {
      await this.showError('No se pudo abrir el documento', error instanceof Error ? error.message : String(error));
    } finally {
      this.openingDrop = false;
    }
  }

  private async openAndroid(path?: string) {
    const epoch = this.epoch;
    try {
      const result = await androidDocument({ op: 'open', path });
      if (result.cancelled || epoch !== this.epoch) return;
      this.openExternalDocument(result.text ?? '');
      this.currentPath = result.writable ? result.path ?? null : null;
      if (result.path) this.recentProjects.add(result.path, this.store.book()?.title || this.defaultName());
    } catch (err) {
      await this.showError('No se pudo abrir el documento', (err as Error).message);
    }
  }

  private requireProjectExtension(name: string): void {
    if (!/\.(libria|json)$/i.test(name)) {
      throw new Error('Solo se pueden abrir proyectos con extensión .libria o .json.');
    }
  }

  async openLibriaFileByPath(path: string) {
    if (isAndroid()) return this.openAndroid(path);
    if (!this.isDesktop) return;
    try {
      const api = window.desktopAPI!;
      this.requireProjectExtension(path);
      const text = await api.readFile(path);
      this.store.loadDocument(JSON.parse(text), this.assetService);
      this.detachDrive();
      this.currentPath = path;
      const epoch = this.epoch;
      const link = await api.driveCachedLink(path);
      if (epoch !== this.epoch) return;
      this.driveLink.set(link);
      if (link) {
        this.syncState.set(this.documentContent() === link.baseline ? 'saved' : 'pending');
        if (this.autoSync()) void this.syncDrive();
      }
      this.recentProjects.add(path, this.store.book()?.title || path.split('/').pop() || path, link ? 'drive' : 'local');
    } catch (err) {
      console.error(err);
      await this.showError('No se pudo abrir el documento', (err as Error).message);
    }
  }

  async openLibriaFile() {
    if (isAndroid()) return this.openAndroid();
    if (this.isDesktop) {
      try {
        const api = window.desktopAPI!;
        const path = await api.openDialog();
        if (!path) return;
        await this.openLibriaFileByPath(path);
      } catch (err) {
        console.error(err);
        await this.showError('No se pudo abrir el documento', (err as Error).message);
      }
      return;
    }

    if ('showOpenFilePicker' in window) {
      try {
        const [handle] = await (window as any).showOpenFilePicker({
          types: [{
            description: 'Documento Libria',
            accept: { 'application/json': ['.libria', '.json'] }
          }]
        });
        const file = await handle.getFile();
        this.requireProjectExtension(file.name);
        const text = await file.text();
        this.store.loadDocument(JSON.parse(text), this.assetService);
        (window as any).__libriaFileHandle = handle;
        if (handle.name) {
          this.recentProjects.add(handle.name, this.store.book()?.title || handle.name);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          await this.showError('No se pudo abrir el documento', (err as Error).message);
        }
      }
    } else {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.libria,.json';
      input.onchange = async (e: any) => {
        try {
          const file = e.target.files[0];
          if (!file) return;
          this.requireProjectExtension(file.name);
          const text = await file.text();
          this.store.loadDocument(JSON.parse(text), this.assetService);
          this.recentProjects.add(file.name, this.store.book()?.title || file.name);
        } catch (err) {
          console.error(err);
          await this.showError('No se pudo abrir el documento', (err as Error).message);
        }
      };
      input.click();
    }
  }

  newProject(imported?: { title: string; chapters: Chapter[] }) {
    this.detachDrive();
    this.currentPath = null;
    (window as any).__libriaFileHandle = null;
    this.store.createNewProject(imported);
  }

  closeProject() {
    this.detachDrive();
    this.currentPath = null;
    (window as any).__libriaFileHandle = null;
    this.store.closeDocument(this.assetService);
  }

  private async showError(title: string, detail: string): Promise<void> {
    const api = (window as any).desktopAPI;
    if (api?.showError) {
      await api.showError(title, detail || 'Ocurrió un error inesperado.');
    } else {
      window.alert(`${title}: ${detail || 'Ocurrió un error inesperado.'}`);
    }
  }
}
