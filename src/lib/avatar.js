import { sniffContent } from './vault.js';

/** Validate bytes, never the supplied extension or MIME type. @param {File} file */
export async function readAvatar(file) {
 if (!file.size) throw new Error('Choose a photo to upload.');
 if (file.size > 2 * 1024 * 1024) throw new Error('Photo must be 2 MB or smaller.');
 const bytes = new Uint8Array(await file.arrayBuffer());
 const { contentType } = sniffContent(bytes);
 if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(contentType)) {
  throw new Error('Upload a PNG, JPEG, GIF, or WebP photo.');
 }
 return { bytes, contentType };
}
