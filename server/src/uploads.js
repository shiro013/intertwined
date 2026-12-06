// Where uploaded files live: server/uploads/ (never committed to git).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOwnAvatarPath } from './auth/avatar.js';

export const UPLOAD_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'uploads');
export const AVATAR_DIR = path.join(UPLOAD_ROOT, 'avatars');

export function ensureUploadDirs() {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
  const ignoreFile = path.join(UPLOAD_ROOT, '.gitignore');
  if (!fs.existsSync(ignoreFile)) fs.writeFileSync(ignoreFile, '*\n!.gitignore\n');
}

/** Deletes the file behind a stored avatar path. Anything that is not one of our own files is ignored. */
export async function removeAvatarFile(avatarPath) {
  if (!isOwnAvatarPath(avatarPath)) return;
  try {
    await fs.promises.unlink(path.join(AVATAR_DIR, path.basename(avatarPath)));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[uploads] could not delete avatar file:', err.message);
  }
}
