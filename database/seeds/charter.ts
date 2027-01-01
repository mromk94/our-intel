/**
 * Seed: Civic Charter v1 + the machine-enforceable policy registry.
 * Idempotent — skips when version 1 already exists.
 * Run: npm run seed:charter  (from database/)
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

interface Section { ref: string; text: string }
interface Article { ref: string; title: string; sections: Section[] }

const A = (ref: string, title: string, sections: Section[]): Article => ({ ref, title, sections });
const S = (ref: string, text: string): Section => ({ ref, text });

export const CHARTER_ARTICLES: Article[] = [
  A('I', 'Purpose of Our Intel Community Governance', [
    S('I.1', 'Our Intel is a civic information platform. Its community governance exists so that the people who live the events we report also steward the spaces where they are reported.'),
    S('I.2', 'Governance powers on this platform are delegated, bounded and reviewable. No role exists for its own sake; every authority answers to the community it serves.'),
    S('I.3', 'This Charter is the supreme governance document of the platform. Where it conflicts with practice, practice yields; where it is silent, platform administration governs.'),
  ]),
  A('II', 'Rights of Community Members', [
    S('II.1', 'Every member may publish legitimate reports, submit evidence, confirm what they witnessed, and organize information into collections.'),
    S('II.2', 'Every member may report violations, file appeals against moderation decisions affecting them, nominate themselves for sheriff elections where eligible, and vote where they hold residency.'),
    S('II.3', 'Every member may inspect the governing Charter, its history, and the public record of governance decisions affecting their community.'),
    S('II.4', 'No member shall be moderated by an authority outside its lawful jurisdiction, nor by any process not described in this Charter.'),
  ]),
  A('III', 'Sheriff Elections', [
    S('III.1', 'Sheriffs are chosen by election within the jurisdiction they will serve — never by self-appointment, and never by unaccountable selection.'),
    S('III.2', 'Elections proceed through fixed public phases: nomination, voting, tallying and certification. Phase windows are set when the election is scheduled and may not be altered silently.'),
    S('III.3', 'Every eligible voter casts exactly one ballot per election. Ballots are secret: the platform records that a vote was cast, never which choice was made.'),
    S('III.4', 'Results become final only when an Electoral Admin certifies the frozen tally. Before certification, any voter in the election may file a challenge.'),
  ]),
  A('IV', 'Sheriff Eligibility and Appointments', [
    S('IV.1', 'A candidate must be an ordinary community member (USER role), resident within the election\'s jurisdiction, of minimum account age, and free of active write restrictions.'),
    S('IV.2', 'Serving sheriffs may not stand in another election while commissioned. Staff of any tier may vote as residents but may never stand as candidates.'),
    S('IV.3', 'Commissions run for a fixed term set by platform policy (default ninety days) and end by expiry, resignation, suspension or revocation.'),
    S('IV.4', 'Where no election yet exists, an Electoral Admin may appoint an interim sheriff by direct commission — always recorded, always term-limited, always auditable.'),
  ]),
  A('V', 'Sheriff Jurisdiction', [
    S('V.1', 'A sheriff\'s authority extends exactly over their commissioned node: a country, an administrative area and its descendants, or a single locality.'),
    S('V.2', 'Authority never travels: a sheriff holds no power over users, reports or cases outside their commissioned geography.'),
    S('V.3', 'Jurisdiction is computed by the platform from the target\'s own records at the moment of action. Client claims of location are never trusted.'),
  ]),
  A('VI', 'Sheriff Powers and Limitations', [
    S('VI.1', 'A sheriff may open and act on moderation cases inside their jurisdiction using the bounded action set the platform permits them.'),
    S('VI.2', 'A sheriff shall never moderate: platform staff of any tier, accredited Diplomats, other sheriffs acting in office, themselves, or any account outside their jurisdiction.'),
    S('VI.3', 'A sheriff acquires no general administrative privileges. Their account remains an ordinary user account; the commission — not the account — carries the power.'),
    S('VI.4', 'Every sheriff action is recorded with its commission and resolved jurisdiction, and is individually reversible by electoral or platform authority.'),
  ]),
  A('VII', 'Electoral Admin Powers and Responsibilities', [
    S('VII.1', 'Electoral Admins administer community elections: scheduling, candidacy review, tally certification, and challenge decisions.'),
    S('VII.2', 'Electoral Admins mint, suspend and revoke sheriff commissions, and oversee sheriff conduct within their mandate.'),
    S('VII.3', 'The electoral office holds no content moderation, verification, geographic, or platform-configuration power. Its authority is elections and commissions only.'),
    S('VII.4', 'Electoral Admins are appointed by platform administration and may be removed by it; the office is accountable to the Global Admin tier.'),
  ]),
  A('VIII', 'Administrative Separation of Powers', [
    S('VIII.1', 'Global Admin retains ultimate platform authority. Electoral Admin holds the electoral mandate. Moderation staff hold content authority. Sheriffs hold bounded local custody. Diplomats hold protected standing. No tier may accumulate another\'s powers.'),
    S('VIII.2', 'Membership in one authority set never implies membership in another; privileges attach to named mandates, not to being "staff".'),
    S('VIII.3', 'Existing platform moderation staff continue exercising their established responsibilities unchanged by this Charter.'),
  ]),
  A('IX', 'Moderation Standards', [
    S('IX.1', 'Moderation exists to protect the integrity of shared information and the safety of the community — never to suppress legitimate expression.'),
    S('IX.2', 'Every moderation action requires a reason, is bound to a case, and is recorded in the audit trail. Proportionate measures precede severe ones.'),
    S('IX.3', 'Content is judged on its own merits against community rules, applied equally to all members regardless of standing.'),
  ]),
  A('X', 'Community Appeals and Due Process', [
    S('X.1', 'Every member subject to a moderation action may appeal it once, in writing, to a reviewer above the action\'s originator.'),
    S('X.2', 'Appeals are decided by staff who did not take the original action. Sheriff actions may additionally be reversed by electoral or platform authority.'),
    S('X.3', 'No decision is final by silence: appellants are notified of outcomes, and the decision is recorded with its reasons.'),
  ]),
  A('XI', 'Sheriff Misconduct and Accountability', [
    S('XI.1', 'Sheriffs are accountable for the proportionality, jurisdictional correctness, and honesty of their actions.'),
    S('XI.2', 'Misuse of commission — acting outside jurisdiction, on immune accounts, or for personal ends — grounds immediate suspension and may ground revocation.'),
    S('XI.3', 'Suspension or revocation requires a recorded reason and notification to the holder. A suspended or revoked commission grants no authority whatsoever.'),
    S('XI.4', 'Each commission carries a public accountability record: actions taken, reversed, and appeals upheld against it.'),
  ]),
  A('XII', 'Community Recall', [
    S('XII.1', 'A community may recall its sheriff through the same election machinery that seated them.'),
    S('XII.2', 'A recall may be triggered by sustained challenge thresholds or by electoral authority where evidence of misconduct warrants it.'),
  ]),
  A('XIII', 'Electoral Integrity', [
    S('XIII.1', 'The tally frozen at voting close is the election\'s record of truth; certification compares it against a live recount and halts on any drift.'),
    S('XIII.2', 'No ballot record ever links a voter to their choice. Aggregate counts are public; individual ballots are sealed.'),
    S('XIII.3', 'Electoral outcomes may be challenged within the tallying window; an upheld challenge cancels the election.'),
  ]),
  A('XIV', 'Privacy and Confidentiality', [
    S('XIV.1', 'Governance records are transparent about decisions and silent about people\'s private data.'),
    S('XIV.2', 'Private evidence, restricted-country reporting and account data remain governed by existing platform privacy controls; this Charter neither weakens nor bypasses them.'),
    S('XIV.3', 'Audit and oversight access is privileged, logged, and reviewable.'),
  ]),
  A('XV', 'Emergency Administrative Intervention', [
    S('XV.1', 'Where community safety, platform integrity or law requires, Global Admin may intervene in any governance process — including suspending commissions, cancelling elections, or assuming direct moderation.'),
    S('XV.2', 'Emergency intervention is recorded with its justification, notified to affected parties, and reviewable after the fact.'),
    S('XV.3', 'Emergency powers suspend process temporarily; they never rewrite outcomes retroactively.'),
  ]),
  A('XVI', 'Charter Amendments', [
    S('XVI.1', 'Any member may propose an amendment to this Charter. Proposals are public records.'),
    S('XVI.2', 'Amendments are decided by platform administration. An approved amendment publishes as a new numbered version of the Charter.'),
    S('XVI.3', 'Published versions are immutable history — never silently overwritten. The version in force is always the latest published one, and every governance decision records the version and provisions under which it was taken.'),
  ]),
];

const toBody = (articles: Article[]) => [
  '# THE CIVIC CHARTER OF OUR INTEL',
  '',
  '*The constitutional framework for community representation and moderation — versioned, published, immutable.*',
  '',
  ...articles.flatMap((a) => [
    `## Article ${a.ref} — ${a.title}`,
    '',
    ...a.sections.map((s) => `**${s.ref}** ${s.text}`),
    '',
  ]),
].join('\n');

/** Machine-enforceable provisions — keys backend services may reference. */
export const CHARTER_POLICIES = [
  { key: 'sheriff.jurisdiction_bound', articleRef: 'V.1', title: 'Jurisdiction-bound authority', description: 'Sheriff actions only reach targets inside the commissioned geo node (descendant-aware).' },
  { key: 'sheriff.no_staff_targets', articleRef: 'VI.2', title: 'Staff immunity', description: 'Sheriffs may not act on any account with a non-USER role.' },
  { key: 'sheriff.no_diplomat_targets', articleRef: 'VI.2', title: 'Diplomat immunity', description: 'Sheriffs may not act on accounts holding DIPLOMAT residency.' },
  { key: 'sheriff.no_self_actions', articleRef: 'VI.2', title: 'No self-moderation', description: 'A commission may never be exercised on its own holder.' },
  { key: 'sheriff.active_commission_only', articleRef: 'VI.3', title: 'Live commission required', description: 'Authority exists only while the commission is ACTIVE inside its term window.' },
  { key: 'election.one_ballot_per_voter', articleRef: 'III.3', title: 'One ballot', description: 'Enforced by the unique (election, voter) ballot index.' },
  { key: 'election.tally_snapshot', articleRef: 'XIII.1', title: 'Frozen tally', description: 'Certification compares the frozen snapshot with a live recount; drift blocks certification.' },
  { key: 'charter.immutable_versions', articleRef: 'XVI.3', title: 'Published immutability', description: 'PUBLISHED/SUPERSEDED charter versions reject all edits.' },
  { key: 'appeal.right_to_appeal', articleRef: 'X.1', title: 'Appeal path', description: 'Moderation subjects may appeal; sheriff actions are additionally reversible by ELECTORAL+.' },
];

export async function seedCharter(authorizerId: string) {
  const existing = await prisma.charterVersion.findUnique({ where: { version: 1 } });
  if (existing) {
    console.log('[charter] version 1 exists — skipping');
    return;
  }
  const version = await prisma.charterVersion.create({
    data: {
      version: 1,
      title: 'The Civic Charter of Our Intel',
      body: toBody(CHARTER_ARTICLES),
      articles: CHARTER_ARTICLES as never,
      status: 'PUBLISHED',
      publishedAt: new Date(),
      effectiveAt: new Date(),
      changeNote: 'Initial ratification.',
      authorizedById: authorizerId,
    },
  });
  for (const p of CHARTER_POLICIES) {
    await prisma.governancePolicy.create({
      data: { ...p, charterVersionId: version.id, createdById: authorizerId },
    });
  }
  console.log(`[charter] v1 published + ${CHARTER_POLICIES.length} policies registered`);
}

async function main() {
  const authorizer =
    (await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' } }))
    ?? (await prisma.user.findFirst({ where: { role: 'PLATFORM_ADMIN' } }));
  if (!authorizer) throw new Error('No platform admin to authorize the charter');
  await seedCharter(authorizer.id);
}

if (require.main === module) {
  main().finally(() => prisma.$disconnect());
}
