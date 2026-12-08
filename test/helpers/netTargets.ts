// 启动等待测试用的本机网络目标（编码计划 §5.3）：都是真实的网络行为，不替代数据库连接，也不解析协议。
import net from 'node:net';

/** 无法解析的主机名（RFC 6761 保留的 .invalid 顶级域），连接得到真实的 ENOTFOUND。 */
export const UNRESOLVABLE_HOST = 'workday-db-unreachable.invalid';

/** 取一个本机空闲端口：监听端口 0 拿到端口号后立即关闭。之后连这个端口得到真实的 ECONNREFUSED。 */
export async function closedPort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (srv.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => srv.close(() => resolve()));
  return port;
}

export interface Blackhole {
  port: number;
  close(): Promise<void>;
}

/** 只接受连接、从不发送任何字节的本机 TCP 服务（复现 IR-362 的“Connection terminated due to connection timeout”）。 */
export async function blackholeServer(): Promise<Blackhole> {
  const sockets = new Set<net.Socket>();
  const srv = net.createServer(s => {
    sockets.add(s);
    s.on('error', () => {});
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve());
  });
  return {
    port: (srv.address() as net.AddressInfo).port,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise<void>(resolve => srv.close(() => resolve()));
    },
  };
}

export interface DelayedProxy {
  port: number;
  /** 开始在 port 上监听，把每个连接原样双向转发到目标。 */
  open(): Promise<void>;
  close(): Promise<void>;
}

/** 起初关闭（ECONNREFUSED）、调用 open() 后才把字节原样转发到 target 的本机端口。 */
export async function delayedProxy(target: { host: string; port: number }): Promise<DelayedProxy> {
  const port = await closedPort();
  const sockets = new Set<net.Socket>();
  const track = (s: net.Socket) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  };
  const srv = net.createServer(client => {
    track(client);
    const upstream = net.connect(target.port, target.host);
    track(upstream);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream);
    upstream.pipe(client);
  });
  let opened = false;
  return {
    port,
    async open() {
      await new Promise<void>((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(port, '127.0.0.1', () => resolve());
      });
      opened = true;
    },
    async close() {
      for (const s of sockets) s.destroy();
      if (opened) await new Promise<void>(resolve => srv.close(() => resolve()));
    },
  };
}
