import { PrismaClient } from '@prisma/client';
const p = new PrismaClient();
const a = await p.moderationAction.findFirst({ where: { caseId: '942221b2-8f9d-40c6-b53b-f9ef8e75eef3', kind: 'NOTE' }, orderBy: { createdAt: 'desc' } });
console.log(a.id); await p.$disconnect();
