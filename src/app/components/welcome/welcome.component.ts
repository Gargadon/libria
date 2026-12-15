import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { BookStore } from '../../store/book.store';
import { FileService } from '../../services/file.service';
import { RecentProjectsService } from '../../services/recent-projects.service';
import { RecentProject } from '../../models/book.models';
import { CommonModule } from '@angular/common';
import { TranslateModule } from '@ngx-translate/core';
import { environment } from '../../../environments/environment';
import { RecoveryService } from '../../services/recovery.service';
import { GoogleDriveService } from '../../services/google-drive.service';

@Component({
  selector: 'app-welcome',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, TranslateModule],
  template: `
    <div class="welcome">
      <div class="welcome__card">
        <div class="welcome__head">
          <div class="welcome__logo">
            <img src="libria.svg" alt="Libria" class="app-logo">
          </div>
          <h1 class="welcome__title">Libria</h1>
          <p class="welcome__tagline">{{ 'welcome.tagline' | translate }}</p>
        </div>

        <div class="welcome__body">
          <div class="welcome__local-files">
          @if (recovery.versions().length) {
            <button class="welcome__recent-item" (click)="recovery.show()">
              <span class="material-symbols-outlined" aria-hidden="true">history</span>
              <div class="welcome__recent-info"><strong>{{ 'recovery.title' | translate }}</strong><span>{{ recovery.versions()[0].title }} · {{ formatDate(recovery.versions()[0].savedAt) }}</span></div>
            </button>
          }
          @if (recentProjects().length) {
            <div class="welcome__recent">
              <div class="welcome__recent-title">{{ 'welcome.recent' | translate }}</div>
              <div class="welcome__recent-list">
                @for (p of recentProjects(); track p.path) {
                  <button class="welcome__recent-item" (click)="openRecent(p)">
                    <span class="material-symbols-outlined">description</span>
                    <div class="welcome__recent-info">
                      <strong>{{ p.title }}</strong>
                      <span>{{ formatDate(p.date) }}</span>
                    </div>
                  </button>
                }
              </div>
            </div>
          }
          @if (drive.available) {
            @if (drive.offlineFiles().length) {
              <div class="welcome__recent">
                <div class="welcome__recent-title">{{ 'drive.offlineDocuments' | translate }}</div>
                <div class="welcome__recent-list" style="max-height: 220px; overflow-y: auto;">
                  @for (file of drive.offlineFiles(); track file.path) {
                    <button class="welcome__recent-item" [disabled]="drive.busy()" (click)="drive.openOffline(file)">
                      <span class="material-symbols-outlined">{{ file.pending ? 'cloud_upload' : 'cloud_done' }}</span>
                      <div class="welcome__recent-info"><strong>{{ file.name }}</strong><span>{{ (file.pending ? 'drive.savedLocally' : 'drive.availableOffline') | translate }}</span><span>{{ file.account }}</span></div>
                    </button>
                  }
                </div>
              </div>
            }
            @if (drive.offlineError()) { <p role="alert">{{ 'drive.offlineListFailed' | translate }}</p> }
            <button class="welcome__drive-help" (click)="drive.show()">
              <span class="material-symbols-outlined" aria-hidden="true">cloud</span>
              {{ 'welcome.driveFilesNotice' | translate }}
            </button>
          }
          </div>

          <div class="welcome__actions">
            <button class="welcome__btn welcome__btn--primary" (click)="fileService.newProject()">
              <span class="material-symbols-outlined">add</span>
              <div class="welcome__btn-text">
                <strong>{{ 'welcome.newProject' | translate }}</strong>
                <span>{{ 'welcome.newProjectDesc' | translate }}</span>
              </div>
            </button>
            
            <button class="welcome__btn" (click)="fileService.openLibriaFile()">
              <span class="material-symbols-outlined">file_open</span>
              <div class="welcome__btn-text">
                <strong>{{ 'welcome.openProject' | translate }}</strong>
                <span>{{ 'welcome.openProjectDesc' | translate }}</span>
              </div>
            </button>
          </div>
        </div>
        
        <div class="welcome__footer">
          {{ 'welcome.version' | translate:{ version: version } }} - {{edition}} Edition
        </div>
      </div>
    </div>
  `,
  styles: [`
    .welcome {
      display: flex;
      flex-direction: column;
      align-items: center;
      flex: 1 1 0;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior-y: contain;
      background: var(--paper);
      color: var(--ink);
    }
    .welcome__card {
      flex: none;
      margin-block: auto;
      width: 100%;
      max-width: 820px;
      padding: 3rem;
    }
    .welcome__head {
      text-align: center;
      margin-bottom: 3rem;
    }
    .welcome__logo {
      margin-bottom: 1.5rem;
      display: flex;
      justify-content: center;
    }
    .welcome__title {
      font-family: 'Lora', serif;
      font-size: 4rem;
      font-weight: 400;
      margin-bottom: 0.5rem;
      letter-spacing: -1px;
    }
    .welcome__tagline {
      font-size: 1.1rem;
      color: var(--ink-soft);
    }
    .welcome__body {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 2.5rem;
      align-items: start;
    }
    .welcome__actions {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .welcome__btn {
      display: flex;
      align-items: center;
      gap: 1.5rem;
      padding: 1.5rem;
      border: 1px solid var(--rule);
      border-radius: 8px;
      background: var(--paper-2);
      cursor: pointer;
      text-align: left;
      transition: all 0.2s ease;
    }
    .welcome__btn:hover {
      border-color: var(--ink-mute);
      box-shadow: var(--shadow-md);
      transform: translateY(-2px);
    }
    .welcome__btn--primary {
      background: var(--ink);
      color: var(--paper);
      border-color: var(--ink);
    }
    .welcome__btn--primary:hover {
      background: var(--ink-2);
      border-color: var(--ink-2);
    }
    .welcome__btn-icon {
      font-size: 1.5rem;
    }
    .welcome__btn-text {
      display: flex;
      flex-direction: column;
    }
    .welcome__btn-text strong {
      font-size: 1.1rem;
    }
    .welcome__btn-text span {
      font-size: 0.9rem;
      opacity: 0.7;
    }
    .welcome__footer {
      margin-top: 4rem;
      font-size: 0.8rem;
      color: var(--ink-mute);
      text-align: center;
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    .welcome__recent {
      text-align: left;
    }
    .welcome__local-files > * + .welcome__recent {
      margin-top: 1rem;
    }
    .welcome__drive-help {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 16px;
      padding: 6px 0;
      border: none;
      background: transparent;
      color: var(--ink-soft);
      font: inherit;
      font-size: .8rem;
      text-align: left;
      cursor: pointer;
    }
    .welcome__drive-help:hover { color: var(--accent); text-decoration: underline; }
    .welcome__drive-help:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
    .welcome__drive-help .material-symbols-outlined { font-size: 18px; }
    .welcome__recent-title {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: var(--ink-mute);
      margin-bottom: 0.75rem;
    }
    .welcome__recent-list {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .welcome__recent-item {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--rule);
      border-radius: 6px;
      background: var(--paper-2);
      cursor: pointer;
      transition: all 0.15s ease;
      text-align: left;
      width: 100%;
    }
    .welcome__recent-item:hover {
      border-color: var(--ink-mute);
      box-shadow: var(--shadow-sm);
    }
    .welcome__recent-info {
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .welcome__recent-info strong {
      font-size: 0.95rem;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .welcome__body > * { min-width: 0; }
    .welcome__local-files:empty { display: none; }
    .welcome__body:has(.welcome__local-files:empty) {
      grid-template-columns: minmax(0, 1fr);
      max-width: 380px;
      margin-inline: auto;
    }
    :host-context(.app--compact) {
      .welcome__card { padding: clamp(12px, 3dvh, 28px) clamp(12px, 4vw, 32px); }
      .welcome__head { margin-bottom: clamp(12px, 3dvh, 24px); }
      .welcome__logo { margin-bottom: 4px; }
      .welcome__logo .app-logo { width: clamp(32px, 9dvh, 52px); height: auto; }
      .welcome__title { font-size: clamp(1.75rem, 6dvh, 2.75rem); margin-bottom: 4px; }
      .welcome__tagline { font-size: 1rem; }
      .welcome__body { gap: clamp(10px, 3vw, 20px); }
      .welcome__actions { gap: 8px; }
      .welcome__btn { padding: 8px 12px; gap: 10px; min-height: 48px; }
      .welcome__recent-item { min-height: 48px; }
      .welcome__footer { margin-top: clamp(10px, 3dvh, 20px); }
      @media (min-width: 560px) and (max-height: 450px) {
        .welcome__body:has(.welcome__local-files:empty) { max-width: 620px; }
        .welcome__local-files:empty + .welcome__actions {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @media (max-width: 559px) {
        .welcome__body { grid-template-columns: minmax(0, 1fr); }
        .welcome__actions { grid-row: 1; }
      }
    }
    .welcome__recent-info span {
      font-size: 0.8rem;
      color: var(--ink-mute);
    }
  `]
})
export class WelcomeComponent {
  readonly recovery = inject(RecoveryService);
  readonly store = inject(BookStore);
  readonly fileService = inject(FileService);
  readonly drive = inject(GoogleDriveService);
  private recentService = inject(RecentProjectsService);
  readonly version = environment.version;
  readonly edition = environment.edition;

  readonly recentProjects = signal<RecentProject[]>(this.recentService.getAll().slice(0, 3));
  constructor() { void this.drive.refreshOffline(); }

  openRecent(p: RecentProject): void {
    this.fileService.openLibriaFileByPath(p.path);
  }

  formatDate(iso: string): string {
    const localeMap: Record<string, string> = { en: 'en-US', fr: 'fr-FR', it: 'it-IT', pt: 'pt-BR' };
    const locale = localeMap[this.store.personalConfig().language] || 'es-ES';
    return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  }
}
