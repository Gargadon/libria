import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { androidDocument } from '../../android';
import { FileService } from './file.service';

describe('Android document picker', () => {
  const path = 'content://provider/book.libria';
  const request = vi.fn<typeof androidDocument>();
  const drive = vi.fn();
  let files: FileService;

  afterEach(() => { vi.unstubAllGlobals(); });

  beforeEach(() => {
    vi.stubGlobal('isTauri', true);
    vi.stubGlobal('__TAURI_OS_PLUGIN_INTERNALS__', { platform: 'android' });
    vi.stubGlobal('__TAURI_INTERNALS__', {
      invoke: (command: string, args: { request: Parameters<typeof androidDocument>[0]; method?: string; args?: unknown[] }) => {
        if (command === 'drive') return drive(args.method, args.args);
        expect(command).toBe('android_document');
        return request(args.request);
      },
    });
    request.mockReset();
    drive.mockReset();
    files = TestBed.inject(FileService);
    vi.spyOn(files.recentProjects, 'add').mockImplementation(() => {});
    files.store.createNewProject();
  });

  it('keeps the revision and destination when Save As is cancelled', async () => {
    files.currentPath = path;
    const revision = files.store.documentRevision();
    request.mockResolvedValue({ cancelled: true });
    expect(await files.saveLibriaFile(true)).toBe(false);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ op: 'save', path: undefined }));
    expect(files.currentPath).toBe(path);
    expect(files.store.documentRevision()).toBe(revision);
  });

  it('saves a linked book in the local Drive cache without opening the Android picker', async () => {
    const cache = '/private/drive-cache/book.libria';
    drive.mockResolvedValue(cache);
    const link = { id: 'book', name: 'Libro', version: '1', account: 'writer@example.com', baseline: files.documentContent() };
    files.driveLink.set(link);

    expect(await files.saveLibriaFile(false, false)).toBe(true);
    expect(drive).toHaveBeenCalledWith('cacheFile', [link, expect.any(String)]);
    expect(request).not.toHaveBeenCalled();
    expect(files.currentPath).toBe(cache);
    expect(files.syncState()).toBe('pending');
  });

  it('reuses writable URIs and requires a new destination after a read-only open', async () => {
    request.mockResolvedValue({ path, writable: true });
    expect(await files.saveLibriaFile()).toBe(true);
    expect(files.canSilentSave).toBe(true);
    await files.saveLibriaFile();
    const saved = request.mock.calls[1][0];
    if (saved.op !== 'save') throw new Error('Expected save');
    expect(saved.path).toBe(path);
    request.mockResolvedValue({ path, writable: false, text: saved.text });
    await files.openLibriaFileByPath(path);
    expect(files.canSilentSave).toBe(false);
  });
});
