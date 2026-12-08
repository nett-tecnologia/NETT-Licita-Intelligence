/** Utilitários finos das rotas da consultoria: corpo JSON validado e resposta. */
import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { HttpError, badRequest, unprocessable } from '../http/errors';

const MAX_BODY = 100_000;

export async function body<S extends z.ZodType>(schema: S, request: Request): Promise<z.output<S>> {
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new HttpError('PAYLOAD_TOO_LARGE', 413, 'Corpo da requisição grande demais.');
  let v: unknown;
  try {
    v = JSON.parse(raw || '{}');
  } catch {
    throw badRequest('Corpo não é JSON válido.');
  }
  const r = schema.safeParse(v);
  if (!r.success) throw unprocessable('Dados inválidos.', r.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

export const json = (v: unknown, status = 200) => NextResponse.json(v, { status });
