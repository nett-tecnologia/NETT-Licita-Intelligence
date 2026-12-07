/**
 * Processo worker (ADR-002): conecta ao pg-boss, liga os handlers registrados, registra
 * agendamentos e encerra de forma graciosa em SIGTERM/SIGINT.
 */
import { createHash } from 'node:crypto';
import type { PgBoss } from 'pg-boss';
import type { JobName } from '@/contracts/jobs';
import { createBoss } from './boss';
import { stableKey } from './enqueue';
import { JobRegistry, log } from './registry';

export type WorkerHandle = { boss: PgBoss; stop(): Promise<void> };
export type Schedule = { name: JobName; cron: string; data: object };

export async function startWorker(
  registry: JobRegistry | ((boss: PgBoss) => JobRegistry),
  options: { connectionString?: string; concurrency?: number; pollingIntervalSeconds?: number; schedules?: Schedule[] } = {},
): Promise<WorkerHandle> {
  const url = options.connectionString ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL não configurada');
  const schedules = options.schedules ?? [];
  // O worker supervisiona (expiração/retenção) — papel nett_app tem DML no schema pgboss.
  const boss = createBoss(url, { supervise: true, schedule: schedules.length > 0 });
  await boss.start();
  const reg = typeof registry === 'function' ? registry(boss) : registry;
  const missing = [];
  for (const name of reg.names()) if (!(await boss.getQueue(name))) missing.push(name);
  if (missing.length) {
    await boss.stop({ graceful: false });
    throw new Error(`filas ausentes (${missing.join(', ')}): execute src/server/jobs/setup.ts com o papel migrator`);
  }
  // A chave do agendamento só aceita [A-Za-z0-9_./-]: usa o hash do payload (o JSON tem chaves e aspas).
  for (const sch of schedules) {
    const key = createHash('sha256').update(stableKey(sch.data)).digest('hex').slice(0, 32);
    await boss.schedule(sch.name, sch.cron, sch.data, { tz: 'America/Sao_Paulo', key, singletonKey: stableKey(sch.data) });
  }
  await reg.attach(boss, options);
  log('info', 'worker.started', { queues: reg.names(), schedules: schedules.map((s) => `${s.name} ${s.cron}`) });
  return {
    boss,
    async stop() {
      await boss.stop({ graceful: true, timeout: 60_000 });
      log('info', 'worker.stopped');
    },
  };
}
