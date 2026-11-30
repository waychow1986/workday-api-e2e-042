// 生成维护人口令散列（计划 §5.5）：从标准输入读口令（终端下不回显、不写文件），输出 scrypt$… 散列。
// 用法：npm run hash-password，或在服务镜像中 node dist/src/tools/hash-password.js
import { hashPassword } from '../auth/password.js';

async function readPassword(): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    // 管道输入：取第一行
    const chunks: Buffer[] = [];
    for await (const c of stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0] ?? '';
  }
  process.stderr.write('请输入口令（输入时不显示）：');
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let pw = '';
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          resolve(pw);
          return;
        }
        if (c === '\u0003') {
          stdin.setRawMode(false);
          reject(new Error('cancelled'));
          return;
        }
        if (c === '\u007f' || c === '\b') pw = pw.slice(0, -1);
        else pw += c;
      }
    };
    stdin.on('data', onData);
  });
}

const pw = await readPassword();
if (pw.length < 8 || pw.length > 256) {
  process.stderr.write('口令长度应为 8–256 个字符。\n');
  process.exit(1);
}
process.stdout.write((await hashPassword(pw)) + '\n');
