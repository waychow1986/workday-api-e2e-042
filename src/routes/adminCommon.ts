// 维护接口的公共约定（计划 §4.2 通用约定）。
import type { FastifyReply, FastifyRequest } from 'fastify';
import { apiError, type ApiError } from '../domain/queryParams.js';

export function invalidRequest(reply: FastifyReply, message = '请求格式不对。') {
  const e = apiError(400, 'INVALID_REQUEST', message);
  return reply.code(e.status).send(e.body);
}

export function sendApiError(reply: FastifyReply, e: ApiError) {
  return reply.code(e.status).send(e.body);
}

function isJson(req: FastifyRequest): boolean {
  const ct = String(req.headers['content-type'] ?? '').toLowerCase();
  return ct.split(';')[0]!.trim() === 'application/json';
}

/** 写操作要求 Content-Type: application/json、请求体是对象且只含允许的字段；不满足返回 null。 */
export function requireJsonBody(req: FastifyRequest, allowed: string[]): Record<string, unknown> | null {
  if (!isJson(req)) return null;
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  for (const k of Object.keys(b)) if (!allowed.includes(k)) return null;
  return b as Record<string, unknown>;
}
