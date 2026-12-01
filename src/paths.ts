// 定位应用根目录（含 package.json），供读取 schema.sql 与 public/ 用；源码（tsx）与编译后（dist/）都适用。
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function findRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('cannot locate application root');
    dir = parent;
  }
}

export const APP_ROOT = findRoot();
export const SCHEMA_SQL_PATH = path.join(APP_ROOT, 'src', 'db', 'schema.sql');
export const PUBLIC_DIR = path.join(APP_ROOT, 'public');
