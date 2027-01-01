import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import type { Upload } from '../../model';
import type { Transport } from '../../transport';

function accountFiles(accountId: string) {
  return new Directory(Paths.document, `pi-${accountId}`);
}

export function eraseFiles(accountId: string) {
  const directory = accountFiles(accountId);
  if (directory.exists) directory.delete();
}

function extension(name: string) {
  return name.match(/\.[a-zA-Z0-9]{1,12}$/)?.[0] ?? '';
}

export function createFiles(accountId: string, transport: Transport) {
  const directory = accountFiles(accountId);
  const controller = new AbortController();
  const { signal } = controller;
  directory.create({ intermediates: true, idempotent: true });
  return {
    close: () => controller.abort(),
    async keepAsync(upload: Upload) {
      if (signal.aborted || !/^(file|content):\/\//.test(upload.uri)) throw new Error('File unavailable.');
      const source = new File(upload.uri);
      const copy = new File(directory, `${randomUUID()}${extension(upload.name)}`);
      source.copy(copy);
      return { ...upload, uri: copy.uri, size: copy.size };
    },
    async downloadAsync(fileId: string, name: string) {
      if (signal.aborted || !/^[\w-]+$/.test(fileId)) throw new Error('Invalid file.');
      const file = new File(directory, `download-${fileId}${extension(name)}`);
      if (file.exists) return file.uri;
      const { url, headers } = transport.download(fileId);
      const response = await fetch(url, { headers, signal, credentials: 'omit', redirect: 'manual' });
      if (!response.ok || response.redirected || !response.body || signal.aborted) throw new Error('Download failed.');
      const temp = new File(directory, `partial-${randomUUID()}`);
      temp.create();
      try {
        await response.body.pipeTo(temp.writableStream());
        if (signal.aborted) throw new Error('Download cancelled.');
        if (file.exists) temp.delete();
        else temp.move(file);
        return file.uri;
      } catch (error) {
        if (temp.exists) temp.delete();
        throw error;
      }
    },
  };
}
