import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Where uploaded files live. Callers only see opaque keys, so another driver (S3, MinIO) can
 * replace the local folder without code changes elsewhere (ADR 0009).
 */
export interface FileStorage {
  /** Stores the bytes under a new key and returns it. */
  put(bytes: Uint8Array, extension: string): Promise<string>;
  read(key: string): Promise<Buffer>;
  /** Deletes the file for good. Deleting a file that is already gone succeeds. */
  remove(key: string): Promise<void>;
}

const KEY = /^\d{4}\/\d{2}\/[0-9a-f-]{36}\.[a-z]{2,5}$/;
const EXTENSION = /^[a-z]{2,5}$/;

/** Keeps files in a private folder: owner-only permissions, never served directly. */
export class LocalFileStorage implements FileStorage {
  constructor(private readonly root: string) {}

  async put(bytes: Uint8Array, extension: string): Promise<string> {
    if (!EXTENSION.test(extension)) throw new Error(`Unexpected file extension "${extension}"`);
    const now = new Date();
    const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${extension}`;
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    // Written aside first, so a crash never leaves half a file under the real key.
    const partial = `${path}.partial`;
    await writeFile(partial, bytes, { mode: 0o600, flag: 'wx' });
    await rename(partial, path);
    return key;
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  remove(key: string): Promise<void> {
    return rm(this.pathOf(key), { force: true });
  }

  private pathOf(key: string): string {
    // Keys come from put(); the check stops a stored value from ever reaching outside the folder.
    if (!KEY.test(key)) throw new Error('The storage key is not valid');
    return join(this.root, key);
  }
}
