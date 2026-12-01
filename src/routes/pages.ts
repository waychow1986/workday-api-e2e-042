// 页面路由（计划 §4.3）。页面不内嵌任何安排数据，内容全部由页面脚本调用接口得到。
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { PUBLIC_DIR } from '../paths.js';

const PAGES: Record<string, string> = {
  '/login': 'login.html',
  '/years': 'years.html',
  '/years/:year': 'year.html',
  '/history': 'history.html',
  '/api-docs': 'api-docs.html',
};

const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

export async function registerPages(app: FastifyInstance): Promise<void> {
  await app.register(fastifyStatic, {
    root: PUBLIC_DIR,
    prefix: '/',
    wildcard: false,
    index: false,
    cacheControl: false,
    setHeaders: reply => { reply.header('Cache-Control', 'no-cache'); },
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    const ct = String(reply.getHeader('content-type') ?? '');
    if (ct.startsWith('text/html')) {
      reply.header('Content-Security-Policy', CSP);
      reply.header('X-Frame-Options', 'DENY');
      reply.header('Cache-Control', 'no-cache');
    }
  });

  app.get('/', async (_req, reply) => reply.redirect('/years', 302));
  for (const [path, file] of Object.entries(PAGES)) {
    app.get(path, async (_req, reply) => reply.type('text/html; charset=utf-8').sendFile(file));
  }
}

export const NOT_FOUND_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>页面不存在 · 工作日查询服务</title><link rel="stylesheet" href="/css/style.css"></head>
<body><header class="topbar"><span class="logo">📅 工作日查询服务</span><nav aria-label="主导航"><a href="/years">节假日安排维护</a><a href="/api-docs">查询接口说明</a></nav></header>
<main><div class="card empty nf"><div class="ico" aria-hidden="true">🔍</div><h1 style="font-size:15px;color:#1f2329;font-weight:normal">页面不存在</h1><p>地址可能写错了。</p><a class="btn primary" href="/years">回到节假日安排</a></div></main></body></html>`;
