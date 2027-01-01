import { PrismaClient } from '@prisma/client';
const p = new PrismaClient();
const a = await p.appeal.findFirst({ where: { status: 'OPEN' }, orderBy: { createdAt: 'desc' } });
console.log(a.id); await p.$disconnect();
