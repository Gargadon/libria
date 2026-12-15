import { isAndroid, setAndroidWelcomeAds } from '../android';
import { AdaptiveLayout } from './services/adaptive-layout.service';
import { viewChild, Component, inject, effect, signal, HostListener, ChangeDetectionStrategy, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateService, TranslateModule } from '@ngx-translate/core';
import { BookStore } from './store/book.store';
import { FileService } from './services/file.service';
import { AutosaveService } from './services/autosave.service';
import { TopbarComponent } from './components/topbar/topbar.component';
import { SidebarComponent } from './components/sidebar/sidebar.component';
import { EditorComponent } from './components/editor/editor.component';
import { PreviewComponent } from './components/preview/preview.component';
import { TweaksPanelComponent } from './components/tweaks-panel/tweaks-panel.component';
import { WelcomeComponent } from './components/welcome/welcome.component';
import { SettingsModalComponent } from './components/modals/settings-modal.component';
import { OutlineComponent } from './components/outline/outline.component';
import { AboutModalComponent } from './components/modals/about-modal.component';
import { GoogleDriveModalComponent } from './components/modals/google-drive-modal.component';
import { RecoveryService } from './services/recovery.service';
import { RecoveryModalComponent } from './components/modals/recovery-modal.component';
import { ReviewService } from './services/review.service';
import { ReviewModalComponent } from './components/modals/review-modal.component';
import { GoogleDriveService } from './services/google-drive.service';
import { SpellcheckPanelComponent } from './components/spellcheck-panel/spellcheck-panel.component';
import { environment } from '../environments/environment';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    TranslateModule,
    TopbarComponent,
    SidebarComponent,
    EditorComponent,
    PreviewComponent,
    TweaksPanelComponent,
    WelcomeComponent,
    AboutModalComponent,
    SettingsModalComponent,
    OutlineComponent,
    GoogleDriveModalComponent,
    RecoveryModalComponent,
    ReviewModalComponent,
    SpellcheckPanelComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly layout = inject(AdaptiveLayout);
  private readonly editor = viewChild(EditorComponent);
  private readonly topbar = viewChild(TopbarComponent);

  @HostListener('window:libria-back', ['$event'])
  onAndroidBack(event: Event) {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    const menu = this.topbar();
    const notes = this.editor()?.notes;
    const modalClose = document.querySelector<HTMLButtonElement>('.modal-backdrop .modal__close');
    if (dialog) {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    } else if (modalClose) modalClose.click();
    else if (notes?.showNoteDialog()) notes.closeNoteDialog();
    else if (this.showAbout()) this.showAbout.set(false);
    else if (menu?.showExitModal()) menu.cancelExit();
    else if (menu?.showSaveLocation()) menu.showSaveLocation.set(false);
    else if (menu?.openMenu()) menu.closeMenu();
    else if (menu?.menuExpanded()) menu.menuExpanded.set(false);
    else if (this.store.zenMode()) this.store.toggleZenMode();
    else if (this.store.ui.activeNav() === 'outline') this.store.setNav('manuscript');
    else if (this.layout.pane() !== 'editor') this.layout.pane.set('editor');
    else return;
    event.preventDefault();
  }


  openBlockNotes() {
    const editor = this.editor();
    const chapter = this.store.activeChapter();
    if (!editor || !chapter?.body.length) return;
    const current = editor.focusedBlockIndex();
    const first = chapter.body.findIndex(block => block.type === 'p' || block.type === 'first-p');
    const index = current >= 0 && current < chapter.body.length ? current : Math.max(0, first);
    this.layout.pane.set('editor');
    editor.notes.addNoteToBlock(chapter.id, index);
  }

  readonly recovery = inject(RecoveryService);
  readonly review = inject(ReviewService);
  readonly drive = inject(GoogleDriveService);
  readonly store = inject(BookStore);

  private readonly welcomeAds = effect(() => {
    setAndroidWelcomeAds(!this.store.book() && !this.drive.visible() && !this.recovery.visible() && !this.showAbout());
  });
  readonly fileService = inject(FileService);
  readonly translate = inject(TranslateService);
  private readonly autosave = inject(AutosaveService);
  private readonly ngZone = inject(NgZone);

  isResizing = false;
  showAbout = signal(false);
  showSpellcheck = signal(false);

  @HostListener('document:dragover', ['$event'])
  onFileDragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  @HostListener('document:drop', ['$event'])
  async onFileDrop(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    await this.fileService.openDroppedFiles(Array.from(event.dataTransfer.files));
  }

  @HostListener('document:contextmenu', ['$event'])
  onContextMenu(event: MouseEvent) {
    if ((isAndroid() || this.layout.touch()) && event.target instanceof Element &&
        event.target.closest('input, textarea, [contenteditable=true]')) return;
    event.preventDefault();
  }
  updateVersion = signal<DesktopUpdate | null>(null);
  updatePhase = signal<'available' | 'downloading' | 'ready' | 'installing'>('available');
  updateProgress = signal(0);
  checkingUpdates = signal(false);
  updateDismissed = signal(false);
  updateError = signal('');
  checkResult = signal('');

  checkUpdates() {
    if (!window.desktopAPI || this.checkingUpdates()) return;
    this.checkResult.set('');
    this.updateError.set('');
    this.updateDismissed.set(false);
    this.checkingUpdates.set(true);
    window.desktopAPI.checkForUpdates();
  }

  async applyUpdate() {
    const update = this.updateVersion();
    const api = window.desktopAPI;
    if (!update || this.updatePhase() === 'downloading' || this.updatePhase() === 'installing') return;
    if (!update.canInstall || !api?.downloadUpdate || !api?.installUpdate) {
      await this.openUpdate(update.url);
      return;
    }
    this.updateError.set('');
    if (this.updatePhase() !== 'ready') {
      this.updatePhase.set('downloading');
      this.updateProgress.set(0);
      try {
        await api.downloadUpdate(update.version, ({ downloaded, total }) => {
          this.ngZone.run(() => this.updateProgress.set(total > 0 ? Math.min(100, Math.floor(downloaded * 100 / total)) : 0));
        });
        this.updatePhase.set('ready');
      } catch (error) {
        this.updatePhase.set('available');
        this.updateError.set(`No se pudo descargar la actualización. ${String(error)}`);
      }
      return;
    }
    if (this.store.isSaving()) {
      this.updateError.set('Espera a que termine el guardado antes de instalar.');
      return;
    }
    this.updatePhase.set('installing');
    try {
      if (this.store.isDirty()) {
        const saved = await this.fileService.saveLibriaFile(false, false);
        if (!saved || this.store.isDirty()) {
          this.updatePhase.set('ready');
          this.updateError.set('La actualización está lista. Guarda los cambios para instalar y reiniciar.');
          return;
        }
      }
      await api.installUpdate();
    } catch (error) {
      this.updatePhase.set('ready');
      this.updateError.set(`No se pudo iniciar la instalación. ${String(error)}`);
    }
  }

  async openUpdate(url?: string) {
    const destination = url?.trim() || 'https://github.com/Gargadon/libria/releases/latest';
    this.checkResult.set('');
    try {
      if (window.desktopAPI) await window.desktopAPI.openExternal(destination);
      else window.open(destination, '_blank', 'noopener,noreferrer');
    } catch {
      this.checkResult.set('No se pudo abrir la descarga. Inténtalo de nuevo.');
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if (event.key === 'F7') {
      event.preventDefault();
      if (this.store.activeChapter() && !event.repeat) {
        this.store.updateTweak('spellcheck', true);
        this.showSpellcheck.set(true);
      }
      return;
    }
    if (event.key === 'F11' && !this.layout.compact()) {
      event.preventDefault();
      if (this.store.book()) this.store.toggleZenMode();
    }
    if (event.key === 'Escape' && this.store.zenMode()) {
      this.store.toggleZenMode();
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      if (this.store.book()) this.store.togglePreview();
    }
  }

  constructor() {
    this.autosave.init();
    this.translate.addLangs(['es', 'en', 'fr', 'it', 'de']);
    const savedLang = this.store.personalConfig().language || 'es';
    this.translate.use(savedLang);

    effect(() => {
      const lang = this.store.personalConfig().language;
      if (lang) {
        this.translate.use(lang);
        const api = (window as any).desktopAPI;
        if (api?.setLanguage) api.setLanguage(lang);
      }
    });

    const api = (window as any).desktopAPI;
    if (api?.onUpdateAvailable) {
      api.onUpdateAvailable((update: DesktopUpdate) => {
        this.ngZone.run(() => {
          this.checkingUpdates.set(false);
          this.checkResult.set('');
          this.updateDismissed.set(false);
          if (this.updateVersion()?.version !== update.version) {
            this.updatePhase.set('available');
            this.updateError.set('');
          }
          this.updateVersion.set(typeof update === 'string' ? { version: update } : update);
        });
      });
    }
    if (api?.onUpdateCheckResult) {
      api.onUpdateCheckResult((result: string) => {
        this.ngZone.run(() => {
          this.checkingUpdates.set(false);
          const messages: Record<string, string> = {
            uptodate: 'Ya tienes la versión más reciente.',
            error: 'Error al buscar actualizaciones.',
            timeout: 'La solicitud tardó demasiado. Verifica tu conexión.',
          };
          this.checkResult.set(messages[result] || '');
        });
      });
    }
    if (environment.production) api?.checkForUpdates?.(true);
    if (api?.onMenuAction) {
      api.onMenuAction((action: string) => {
        this.ngZone.run(() => {
          if (action === 'about') this.showAbout.set(true);
          if (action === 'openDrive') void this.drive.show();
        });
      });
    }
    api?.onFilesDropped?.((paths: string[]) => {
      this.ngZone.run(() => { void this.fileService.openDroppedPaths(paths); });
    });
    if (api?.onFileOpen) {
      api.onFileOpen((filePath: string) => {
        this.ngZone.run(() => {
          this.fileService.openLibriaFileByPath(filePath);
        });
      });
      // Pick up any file path that arrived before the listener was registered
      if (api.getPendingPath) {
        api.getPendingPath().then((filePath: string | null) => {
          if (filePath) {
            this.ngZone.run(() => {
              this.fileService.openLibriaFileByPath(filePath);
            });
          }
        });
      }
    }

    effect(() => {
      const book = this.store.book();
      if (!book) {
        document.title = 'Libria';
        return;
      }
      const fileName = this.fileService.currentPath
        ? this.fileService.currentPath.split(/[/\\]/).pop()!
        : (book.title.replace(/\s+/g, '_') + '.libria');
      const prefix = this.store.isDirty() ? '* ' : '';
      document.title = 'Libria - ' + prefix + fileName;
    });

    effect(() => {
      document.body.classList.toggle('app--dark', this.store.tweaks.mode() === 'dark');
      document.body.classList.toggle('app--modern', this.store.personalConfig().interfaceStyle === 'modern');
    });
  }

  startResizing(event: MouseEvent) {
    this.isResizing = true;
    event.preventDefault();
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mouseup', this.stopResizing);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }

  onMouseMove = (event: MouseEvent) => {
    if (!this.isResizing) return;

    // When sidebar is on the right, subtract its 300px from the available space
    const sidebarOffset = this.store.tweaks.sidebar() === 'right' ? 300 : 0;
    const newWidth = window.innerWidth - event.clientX - sidebarOffset;

    // Constraints
    if (newWidth > 320 && newWidth < window.innerWidth * 0.7) {
      const config = { ...this.store.personalConfig(), previewWidth: newWidth };
      this.store.setPersonalConfig(config);
    }
  };

  stopResizing = () => {
    this.isResizing = false;
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('mouseup', this.stopResizing);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  };
}
