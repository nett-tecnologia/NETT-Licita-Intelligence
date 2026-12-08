/**
 * Pipeline persistido (T-406): OpportunityTracking por empresa. Substitui o kanban do localStorage.
 * Papéis: GET = viewer; POST/PATCH/DELETE = consultant. Avançar para `proposal` ou além exige uma decisão
 * humana de disputar (HumanReview bid_decision): `decideToBid` registra essa decisão em nome de quem move.
 * Toda escrita é auditada.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { trackingCreate, trackingPatch, type TrackingView } from '../../contracts/api';
import { assertBidDecisionAuthorizes, createReview, ReviewError } from '../analysis/reviews/service';
import { recordAudit } from '../audit';
import type { CompanyRole } from '../auth/guard';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import { commissions, matchScores, opportunities, opportunityTrackings, searchProfiles, sources } from '../db/schema';
import { syncCommission } from '../consultancy/commissions';
import { badRequest, HttpError, notFound, unprocessable } from '../http/errors';
import { requestContext } from '../http/request';
import { toOpportunityView } from '../sources/read/opportunities';

export type TrackingsDeps = {
  db: () => Db;
  requireSession: () => Promise<Session>;
  authorize: (session: Session, companyId: string, minRole: CompanyRole) => Promise<unknown>;
  now?: () => Date;
};
type CollectionCtx = { params: Promise<{ companyId: string }> };
type ItemCtx = { params: Promise<{ companyId: string; id: string }> };

const MAX_BODY = 50_000;
const LATE_STAGES = new Set(['proposal', 'dispute', 'result']);
type Row = typeof opportunityTrackings.$inferSelect;

async function readJson(request: Request): Promise<unknown> {
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new HttpError('PAYLOAD_TOO_LARGE', 413, 'Corpo da requisição grande demais.');
  try {
    return JSON.parse(raw);
  } catch {
    throw badRequest('Corpo não é JSON válido.');
  }
}
function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw unprocessable('Dados inválidos.', r.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

const base = (t: Row) => ({
  id: t.id, companyId: t.companyId, opportunityId: t.opportunityId, stage: t.stage, assignedConsultantId: t.assignedConsultantId,
  proposalValue: t.proposalValue, outcome: t.outcome, bidDecisionReviewId: t.bidDecisionReviewId, notes: t.notes,
  discardedAt: t.discardedAt?.toISOString() ?? null, addedByUserId: t.addedByUserId, origin: t.origin, searchProfileId: t.searchProfileId,
  matchScoreAtAdd: t.matchScoreAtAdd, searchSnapshot: t.searchSnapshot, createdAt: t.createdAt.toISOString(), updatedAt: (t.updatedAt ?? t.createdAt).toISOString(),
});

async function load(db: Db, companyId: string, id: string, now: Date): Promise<TrackingView | null> {
  const [r] = await db
    .select({ t: opportunityTrackings, o: opportunities, sourceKey: sources.key })
    .from(opportunityTrackings)
    .innerJoin(opportunities, eq(opportunities.id, opportunityTrackings.opportunityId))
    .innerJoin(sources, eq(sources.id, opportunities.primarySourceId))
    .where(and(eq(opportunityTrackings.id, id), eq(opportunityTrackings.companyId, companyId)))
    .limit(1);
  return r ? { ...base(r.t), opportunity: toOpportunityView(r.o, r.sourceKey, now) } : null;
}

export async function listTrackings(db: Db, companyId: string, now = new Date()): Promise<TrackingView[]> {
  const rows = await db
    .select({ t: opportunityTrackings, o: opportunities, sourceKey: sources.key })
    .from(opportunityTrackings)
    .innerJoin(opportunities, eq(opportunities.id, opportunityTrackings.opportunityId))
    .innerJoin(sources, eq(sources.id, opportunities.primarySourceId))
    .where(and(eq(opportunityTrackings.companyId, companyId), isNull(opportunityTrackings.discardedAt)))
    .orderBy(desc(opportunityTrackings.updatedAt), desc(opportunityTrackings.id))
    .limit(500);
  return rows.map((r) => ({ ...base(r.t), opportunity: toOpportunityView(r.o, r.sourceKey, now) }));
}

const reviewToHttp = (e: unknown) => (e instanceof ReviewError ? new HttpError(e.code, e.status as 409 | 422, e.message) : e);

export function trackingsHandlers(deps: TrackingsDeps) {
  const now = () => deps.now?.() ?? new Date();
  const guard = async (companyId: string, role: CompanyRole) => {
    const session = await deps.requireSession();
    await deps.authorize(session, companyId, role);
    return session;
  };

  return {
    async list(_request: Request, { params }: CollectionCtx) {
      const { companyId } = await params;
      await guard(companyId, 'viewer');
      return NextResponse.json({ items: await listTrackings(deps.db(), companyId, now()) });
    },

    /** Acompanha (idempotente: reativa se descartada; mantém a etapa se já acompanhada) ou descarta do radar. */
    async create(request: Request, { params }: CollectionCtx) {
      const { companyId } = await params;
      const session = await guard(companyId, 'consultant');
      const input = parse(trackingCreate, await readJson(request));
      const db = deps.db();
      const [opp] = await db
        .select({ id: opportunities.id })
        .from(opportunities)
        .where(input.opportunityId ? eq(opportunities.id, input.opportunityId) : eq(opportunities.canonicalKey, input.canonicalKey!))
        .limit(1);
      if (!opp) throw notFound('Oportunidade não encontrada na base. Aguarde a próxima sincronização do PNCP.');
      // Rastreabilidade: perfil de busca precisa ser DESTA empresa; nota e parâmetros vêm do banco, não do cliente HTTP.
      let trace: { searchProfileId: string | null; matchScoreAtAdd: number | null; searchSnapshot: Record<string, unknown> | null } = { searchProfileId: null, matchScoreAtAdd: null, searchSnapshot: null };
      if (input.searchProfileId) {
        const [p] = await db.select().from(searchProfiles).where(and(eq(searchProfiles.id, input.searchProfileId), eq(searchProfiles.companyId, companyId))).limit(1);
        if (!p) throw unprocessable('Perfil de busca não pertence a esta empresa.', [{ path: 'searchProfileId', message: 'inválido' }]);
        const [m] = await db.select({ score: matchScores.score }).from(matchScores).where(and(eq(matchScores.searchProfileId, p.id), eq(matchScores.opportunityId, opp.id))).limit(1);
        trace = {
          searchProfileId: p.id, matchScoreAtAdd: m?.score ?? null,
          searchSnapshot: { name: p.name, includeTerms: p.includeTerms, excludeTerms: p.excludeTerms, ufs: p.ufs, cities: p.cities, modalityCodes: p.modalityCodes, minValue: p.minValue, maxValue: p.maxValue, segments: p.segments, cnaeCodes: p.cnaeCodes, minScore: p.minScore },
        };
      }
      const t = now();
      const id = await db.transaction(async (tx) => {
        const [existing] = await tx.select().from(opportunityTrackings).where(and(eq(opportunityTrackings.companyId, companyId), eq(opportunityTrackings.opportunityId, opp.id))).for('update');
        const discardedAt = input.discarded ? t : null;
        let trackingId: string;
        if (existing) {
          await tx.update(opportunityTrackings).set({ discardedAt, updatedAt: t }).where(eq(opportunityTrackings.id, existing.id));
          trackingId = existing.id;
        } else {
          // Duplicidade: (empresa, oportunidade) é única; incluir de novo reativa o mesmo acompanhamento.
          [{ id: trackingId }] = await tx
            .insert(opportunityTrackings)
            .values({ companyId, opportunityId: opp.id, stage: input.stage, discardedAt, addedByUserId: session.user.id, origin: input.origin, ...trace })
            .returning({ id: opportunityTrackings.id });
        }
        await recordAudit(tx, {
          action: input.discarded ? 'tracking.discarded' : existing ? 'tracking.restored' : 'tracking.created',
          outcome: 'success', actorUserId: session.user.id, companyId, entityType: 'opportunity_tracking', entityId: trackingId, ...requestContext(request),
          metadata: { opportunityId: opp.id, stage: existing?.stage ?? input.stage, origin: input.origin, searchProfileId: trace.searchProfileId, matchScore: trace.matchScoreAtAdd },
        });
        return trackingId;
      });
      return NextResponse.json(await load(db, companyId, id, t), { status: 201 });
    },

    async update(request: Request, { params }: ItemCtx) {
      const { companyId, id } = await params;
      const session = await guard(companyId, 'consultant');
      const patch = parse(trackingPatch, await readJson(request));
      const db = deps.db();
      const t = now();
      try {
        await db.transaction(async (tx) => {
          const [cur] = await tx.select().from(opportunityTrackings).where(and(eq(opportunityTrackings.id, id), eq(opportunityTrackings.companyId, companyId))).for('update');
          if (!cur) throw notFound('Acompanhamento não encontrado.');
          let bidDecisionReviewId = patch.bidDecisionReviewId ?? cur.bidDecisionReviewId;
          const stage = patch.stage ?? cur.stage;
          if (LATE_STAGES.has(stage) && (!LATE_STAGES.has(cur.stage) || patch.bidDecisionReviewId || !cur.bidDecisionReviewId)) {
            if (!bidDecisionReviewId && patch.decideToBid) {
              const { review } = await createReview(tx as unknown as Db, {
                companyId, reviewerUserId: session.user.id, ctx: requestContext(request),
                input: { subjectType: 'bid_decision', subjectId: cur.opportunityId, decision: 'approved', corrections: [], comment: 'Decisão de disputar registrada ao mover o card no pipeline.' },
              });
              bidDecisionReviewId = review.id;
            }
            if (!bidDecisionReviewId) throw new HttpError('BID_DECISION_REQUIRED', 422, 'Registre a decisão de disputar antes de avançar para Proposta.');
            await assertBidDecisionAuthorizes(tx, { companyId, opportunityId: cur.opportunityId, reviewId: bidDecisionReviewId });
          }
          await tx
            .update(opportunityTrackings)
            .set({
              stage,
              bidDecisionReviewId,
              ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
              ...(patch.proposalValue !== undefined ? { proposalValue: patch.proposalValue } : {}),
              ...(patch.outcome !== undefined ? { outcome: patch.outcome } : {}),
              ...(patch.discarded !== undefined ? { discardedAt: patch.discarded ? t : null } : {}),
              updatedAt: t,
            })
            .where(eq(opportunityTrackings.id, id));
          const after = { ...cur, ...(patch.proposalValue !== undefined ? { proposalValue: patch.proposalValue } : {}), ...(patch.outcome !== undefined ? { outcome: patch.outcome } : {}) };
          const changes: Record<string, { from: unknown; to: unknown }> = {};
          if (stage !== cur.stage) changes.stage = { from: cur.stage, to: stage };
          if (after.outcome !== cur.outcome) changes.outcome = { from: cur.outcome, to: after.outcome };
          if (after.proposalValue !== cur.proposalValue) changes.proposalValue = { from: cur.proposalValue, to: after.proposalValue };
          if (patch.discarded !== undefined && patch.discarded !== Boolean(cur.discardedAt)) changes.discarded = { from: Boolean(cur.discardedAt), to: patch.discarded };
          await recordAudit(tx, {
            action: changes.outcome ? 'tracking.outcome_changed' : changes.stage ? 'tracking.moved' : 'tracking.updated', outcome: 'success', actorUserId: session.user.id, companyId, entityType: 'opportunity_tracking', entityId: id, ...requestContext(request),
            metadata: { from: cur.stage, to: stage, fields: Object.keys(patch), changes },
          });
          await syncCommission(tx, after, session.user.id, t);
        });
      } catch (e) {
        throw reviewToHttp(e);
      }
      return NextResponse.json(await load(db, companyId, id, t));
    },

    async remove(request: Request, { params }: ItemCtx) {
      const { companyId, id } = await params;
      const session = await guard(companyId, 'consultant');
      const db = deps.db();
      await db.transaction(async (tx) => {
        const [c] = await tx.select({ id: commissions.id }).from(commissions).where(and(eq(commissions.trackingId, id), eq(commissions.companyId, companyId))).limit(1);
        if (c) throw new HttpError('HAS_COMMISSION', 409, 'Este acompanhamento tem comissão registrada; altere o resultado em vez de excluir.');
        const [gone] = await tx.delete(opportunityTrackings).where(and(eq(opportunityTrackings.id, id), eq(opportunityTrackings.companyId, companyId))).returning({ opportunityId: opportunityTrackings.opportunityId });
        if (!gone) throw notFound('Acompanhamento não encontrado.');
        await recordAudit(tx, { action: 'tracking.removed', outcome: 'success', actorUserId: session.user.id, companyId, entityType: 'opportunity_tracking', entityId: id, ...requestContext(request), metadata: { opportunityId: gone.opportunityId } });
      });
      return new NextResponse(null, { status: 204 });
    },
  };
}
