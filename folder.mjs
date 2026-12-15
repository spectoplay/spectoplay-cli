// Checking a bot from its folder — for mpsp. The rule itself is
// check.mjs, shared with the stitching server: there is no file system there.

import fs from 'node:fs';
import path from 'node:path';
import { checkBot } from './check.mjs';

/** Reads the folder and checks it. */
export function checkFolder(folder) {
  const errors = [];
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  } catch (e) {
    return { errors: [`manifest.json does not read: ${e.message}`], warnings: [], manifest: null };
  }
  const files = {};
  for (const file of manifest?.runtime?.files ?? []) {
    try {
      files[file] = fs.readFileSync(path.join(folder, file), 'utf8');
    } catch {
      errors.push(`no file ${file}, though the manifest names it`);
    }
  }
  const result = checkBot(manifest, files);
  result.errors.unshift(...errors);
  return result;
}
