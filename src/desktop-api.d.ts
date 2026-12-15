interface DictationEvent {
  type: 'downloading' | 'loading' | 'listening' | 'partial' | 'final' | 'error' | 'ended';
  text?: string;
  code?: string;
  progress?: number;
}

interface DesktopUpdate { version: string; url?: string; canInstall?: boolean; }
interface UpdateProgress { downloaded: number; total: number; }

interface DesktopAPI {
  dictationStart(id: string, lang: string, callback: (event: DictationEvent) => void): Promise<void>;
  dictationStop(id: string, abort: boolean): Promise<void>;
  driveStatus(): Promise<DriveStatus>;
  driveConnect(): Promise<DriveStatus>;
  driveDisconnect(): Promise<{ revoked: boolean }>;
  driveListFiles(cursor?: string, folderId?: string, documentsOnly?: boolean): Promise<{ files: DriveFile[]; nextPageToken: string | null }>;
  driveReadFile(id: string, forceRemote?: boolean): Promise<DriveDocument>;
  driveFileMetadata(id: string): Promise<DriveFile & { version: string }>;
  drivePickFile(mode: 'document' | 'folder'): Promise<DriveFile>;
  driveWriteFile(id: string, version: string, content: string, account: string): Promise<Partial<DriveLink> & { conflict: boolean }>;
  driveCreateFile(name: string, content: string, folderId?: string): Promise<DriveLink>;
  driveTrashFile(id: string, account: string): Promise<{ id: string; trashed: boolean }>;
  driveCacheFile(link: DriveLink, content: string): Promise<string>;
  driveCachedLink(path: string): Promise<DriveLink | null>;
  driveCachedFiles(): Promise<DriveCachedFile[]>;
  driveCancel(): Promise<void>;
  saveDialog(defaultName: string, kind?: 'document' | 'theme'): Promise<string | null>;
  openDialog(kind?: 'document' | 'theme'): Promise<string | null>;
  writeFile(filePath: string, content: string): Promise<void>;
  readFile(filePath: string): Promise<string>;
  getFontsCss(): Promise<string>;
  getSystemFonts(): Promise<string[]>;
  getFontVariants(family: string): Promise<{ data: string; mimeType: string; style: string; weight: string }[]>;
  showError(title: string, content: string): Promise<void>;
  printFromHTML(html: string, options: object, filename: string): Promise<boolean>;
  saveExport(filename: string, bytes: Uint8Array): Promise<boolean>;
  onMenuAction(callback: (action: string) => void): void;
  onCloseRequested(callback: () => void): void;
  confirmClose(): void;
  onFileOpen(callback: (filePath: string) => void): void;
  onFilesDropped?(callback: (paths: string[]) => void): void;
  getPendingPath(): Promise<string | null>;
  onUpdateAvailable(callback: (update: DesktopUpdate) => void): void;
  onUpdateCheckResult(callback: (result: string) => void): void;
  setLanguage(lang: string): void;

  platform: string;
  arch: string;
  useIntegratedMenu?: boolean;

  // Spell checker
  setSpellCheckerLanguage(lang: string): Promise<void>;
  getCustomDictionary(): Promise<string[]>;
  addWordToDictionary(word: string): Promise<boolean>;
  removeWordFromDictionary(word: string): Promise<boolean>;

  // Startup checks are silent when there is no new version or no network.
  checkForUpdates(silent?: boolean): void;
  downloadUpdate(version: string, progress: (value: UpdateProgress) => void): Promise<void>;
  installUpdate(): Promise<void>;
  openExternal(url: string): Promise<void>;
}

interface Window {
  desktopAPI?: DesktopAPI;
}

interface DriveStatus {
  writable?: boolean;
  configured: boolean;
  connected: boolean;
  account: { name: string; email: string } | null;
}
interface DriveLink { id: string; name: string; version: string; account: string; baseline?: string; }
interface DriveCachedFile { unavailable?: boolean; path: string; id: string; name: string; account: string; pending: boolean; modifiedAt: number; }
interface DriveDocument extends DriveLink { content: string; }
interface DriveFile {
  trashed?: boolean;
  unavailable?: boolean;
  mimeType?: string;
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  capabilities?: { canDownload?: boolean; canAddChildren?: boolean; canTrash?: boolean };
}
