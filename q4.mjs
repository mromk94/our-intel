import { PrismaClient } from '@prisma/client';
const p = new PrismaClient();
const sa = await p.sheriffAction.findFirst({ where: { actionId: '812d896d-06b8-4377-8a6a-197d74e49118' } });
const audits = await p.auditLog.findMany({ where: { action: { in: ['moderation.appeal_filed', 'moderation.appeal_decided'] } }, orderBy: { createdAt: 'desc' }, take: 5, select: { action: true, metadata: true } });
const notif = await p.notification.findFirst({ where: { user: { handle: 'testmember.p14' } }, orderBy: { createdAt: 'desc' }, select: { kind: true, title: true, body: true } });
const ma = await p.moderationAction.findUnique({ where: { id: '812d896d-06b8-4377-8a6a-197d74e49118' } });
console.log(JSON.stringify({ sheriffAction: { id: sa?.id, reversedAt: sa?.reversedAt }, originalRecordIntact: { kind: ma?.kind, stillThere: !!ma }, audits, notif }));
await p.$disconnect();
