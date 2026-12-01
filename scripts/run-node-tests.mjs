// 运行 node:test：展开目录下全部 *.test.ts；一个测试文件都没有时以退出码 1 失败（node --test 在没有匹配文件时退出码为 0）。
import { globSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const [dir, ...extra] = process.argv.slice(2);
if (!dir) {
  console.error('用法：node scripts/run-node-tests.mjs <目录> [node --test 的其他参数]');
  process.exit(2);
}
const files = globSync(path.join(dir, '**/*.test.ts')).sort();
if (files.length === 0) {
  console.error(`在 ${dir} 下没有找到任何 *.test.ts 测试文件。`);
  process.exit(1);
}
const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...extra, ...files], { stdio: 'inherit' });
process.exit(r.status ?? 1);
