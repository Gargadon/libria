import { invoke } from '@tauri-apps/api/core';
import { isAndroid } from './android';

type DriveApi = Pick<DesktopAPI, `drive${string}` & keyof DesktopAPI>;

const drive = <T>(method: string, args: unknown[] = []) => invoke<T>('drive', { method, args });

export const nativeDrive: DriveApi = {
  driveStatus: () => drive('status'),
  driveConnect: () => drive('connect'),
  driveDisconnect: () => drive('disconnect'),
  driveListFiles: (cursor, folderId, documentsOnly) => drive('listFiles', [cursor ?? null, folderId ?? 'root', !!documentsOnly]),
  driveReadFile: (id, forceRemote) => drive('readFile', [id, !!forceRemote]),
  driveFileMetadata: id => drive('fileMetadata', [id]),
  drivePickFile: mode => drive('pickFile', [mode]),
  driveWriteFile: (id, version, content, account) => drive('writeFile', [id, version, content, account]),
  driveCreateFile: (name, content, folderId) => drive('createFile', [name, content, folderId ?? 'root']),
  driveTrashFile: (id, account) => drive('trashFile', [id, account]),
  driveCacheFile: (link, content) => drive('cacheFile', [link, content]),
  driveCachedLink: path => drive('cachedLink', [path]),
  driveCachedFiles: () => drive('cachedFiles'),
  driveCancel: () => drive('cancel'),
};

export function driveApi(): DriveApi | undefined {
  return isAndroid() ? nativeDrive : window.desktopAPI;
}

export function readDriveCache(path: string): Promise<string> {
  return isAndroid() ? drive('readCachedFile', [path]) : window.desktopAPI!.readFile(path);
}
