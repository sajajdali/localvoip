/**
 * Whose calls a list shows.
 *   tenant user          → always their own tenant;
 *   platform admin       → the platform's own calls (its own trunks / numbers no tenant owns), or one
 *                          tenant when the panel's tenant picker sends `X-View-Tenant: <tenantId>`.
 * The header is honoured only for the platform admin; everyone else gets their own scope whatever they send.
 */
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { isSuperAdmin, Me } from './auth';
import { PrismaService } from './prisma.service';

export type ViewScope = { kind: 'tenant'; tenantId: string } | { kind: 'platform' };

export function viewScopeOf(me: Me | null | undefined, header: unknown): ViewScope {
  if (me?.tenantId) return { kind: 'tenant', tenantId: me.tenantId };
  const h = String(header || '').trim();
  if (isSuperAdmin(me) && h && h !== 'platform' && /^[A-Za-z0-9_-]{4,64}$/.test(h)) return { kind: 'tenant', tenantId: h };
  return { kind: 'platform' };
}

export const View = createParamDecorator((_: unknown, ctx: ExecutionContext): ViewScope => {
  const req = ctx.switchToHttp().getRequest();
  // a download link cannot send headers: it carries ?viewTenant= instead
  return viewScopeOf(req.user as Me, req.headers['x-view-tenant'] || req.query?.viewTenant);
});

/** Prisma `where` for rows that carry a tenantId (booking logs …). */
export function tenantWhere(v: ViewScope) {
  return v.kind === 'tenant' ? { tenantId: v.tenantId } : { tenantId: null };
}

/** Prisma `where` for calls: a tenant's calls are tagged with it or came in on its numbers; the platform's are neither. */
export async function callWhere(db: PrismaService, v: ViewScope) {
  if (v.kind === 'tenant') {
    const dids = (await db.didAssignment.findMany({ where: { tenantId: v.tenantId }, select: { did: true } })).map(d => d.did);
    return { OR: [{ tenantId: v.tenantId }, ...(dids.length ? [{ did: { in: dids } }] : [])] };
  }
  const owned = (await db.didAssignment.findMany({ select: { did: true } })).map(d => d.did);
  return { AND: [{ tenantId: null }, ...(owned.length ? [{ OR: [{ did: null }, { did: { notIn: owned } }] }] : [])] };
}
