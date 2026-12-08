// 同一测试环境上的端到端运行互斥锁。
// 平台准备测试环境时，functionalTests 的命令与冒烟集同时执行，各在一份检出副本中、各有自己的 TMPDIR，
// 但共用同一执行环境与同一个测试环境。维护页面的草稿按年份共享（产品设计如此），
// 两组同时对年份 Y 造数、保存或放弃草稿会互相覆盖。因此整次 playwright 运行持有一把按目标地址区分的锁，
// 其他组等它结束再开始。锁放在固定目录（缺省 /tmp，不用各组不同的 TMPDIR），用 mkdir 的原子性实现。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

const POLL_MS = 500;
/** 持锁超过这么久视为残留（正常全量运行约 1 分钟以内）。 */
const STALE_MS = 15 * 60_000;
/** 最长等待时间，超时就失败并说明原因，不无限等待。 */
const WAIT_MS = 20 * 60_000;

interface Owner { pid: number; host: string; since: number }

function lockDirFor(baseURL: string): string {
  const root = process.env.E2E_LOCK_DIR || '/tmp';
  const key = createHash('sha256').update(baseURL).digest('hex').slice(0, 16);
  return join(root, `workday-e2e-lock-${key}`);
}

function readOwner(dir: string): Owner | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'owner.json'), 'utf8')) as Owner;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 持有者进程已不在（同一主机）或持锁过久，视为残留。读不到持有者的情况由调用方按时长判断。 */
function isStale(owner: Owner | null, now: number): boolean {
  if (!owner) return false;
  if (now - owner.since > STALE_MS) return true;
  return owner.host === hostname() && !alive(owner.pid);
}

function tryCreate(dir: string): boolean {
  try {
    mkdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
  const owner: Owner = { pid: process.pid, host: hostname(), since: Date.now() };
  writeFileSync(join(dir, 'owner.json'), JSON.stringify(owner));
  return true;
}

/** 取得锁后返回释放函数。 */
export async function acquireRunLock(baseURL: string): Promise<() => void> {
  let dir = lockDirFor(baseURL);
  try {
    mkdirSync(join(dir, '..'), { recursive: true });
  } catch {
    dir = join(tmpdir(), dir.split('/').pop()!);
    console.warn('端到端运行锁：锁目录不可写，退回本组 TMPDIR（此时不能与其他组互斥）');
  }
  const started = Date.now();
  let missingOwnerSince: number | null = null;
  let announced = false;
  for (;;) {
    if (tryCreate(dir)) break;
    const now = Date.now();
    const owner = readOwner(dir);
    // 对方刚 mkdir、还没写 owner.json 的瞬间也读不到持有者；连续 10 秒读不到才当残留。
    if (!owner) {
      missingOwnerSince ??= now;
    } else {
      missingOwnerSince = null;
    }
    const orphan = missingOwnerSince !== null && now - missingOwnerSince > 10_000;
    if (orphan || isStale(owner, now)) {
      rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (now - started > WAIT_MS) {
      throw new Error(`端到端运行锁：等待另一组端到端运行超过 ${WAIT_MS / 60_000} 分钟，放弃（锁目录 ${dir}）`);
    }
    if (!announced) {
      console.log('端到端运行锁：同一测试环境上另一组端到端用例正在运行（共享维护草稿），等它结束后再开始');
      announced = true;
    }
    await new Promise(r => setTimeout(r, POLL_MS));
  }
  if (announced) console.log(`端到端运行锁：已取得，等待 ${Math.round((Date.now() - started) / 1000)} 秒`);

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const owner = readOwner(dir);
    if (owner && owner.pid === process.pid && owner.host === hostname()) {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  process.once('exit', release);
  return release;
}
