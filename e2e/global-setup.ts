// 整次 playwright 运行持有同一测试环境的运行锁（见 support/runLock.ts），返回的函数在运行结束时释放。
import { acquireRunLock } from './support/runLock.js';
import { baseURL } from './support/env.js';

export default async function globalSetup(): Promise<() => void> {
  return acquireRunLock(baseURL());
}
