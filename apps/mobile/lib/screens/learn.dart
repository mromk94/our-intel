import 'package:flutter/material.dart';

import '../app/prefs.dart';
import '../app/states.dart';
import '../design_system/motion.dart';
import '../design_system/tokens.dart';

/// Help & Learn (Prompt 18) — searchable plain-language articles plus
/// simulated, clearly-labelled guided examples. Nothing here touches the
/// real network.
class LearnScreen extends StatefulWidget {
  const LearnScreen({super.key});

  @override
  State<LearnScreen> createState() => _LearnScreenState();
}

/* --------------------------------------------------------- articles ---- */

class _Article {
  const _Article(this.title, this.section, this.keywords, this.body);
  final String title;
  final String section;
  final List<String> keywords;
  final List<String> body;
}

const _articles = <_Article>[
  _Article('What is Our Intel?', 'Basics', ['about', 'intro', 'platform'], [
    'Our Intel is a community intelligence network. People report what they see happening around them — power cuts, road closures, weather, community news — and others confirm or add detail.',
    'Nothing is published by a newsroom. Every report comes from a real person on the ground, and its trust level is shown openly so you can judge it yourself.',
  ]),
  _Article('Reading a report card', 'Basics', ['card', 'title', 'badge', 'feed'], [
    'Each card shows what was reported, where and when, and how the community responded — confirmations, comments and evidence counts sit on the card.',
    'The coloured label is the category; the badge is the verification status. Tap any card to open the full report.',
  ]),
  _Article('What the verification labels mean', 'Trust', ['verified', 'unverified', 'corroborated', 'disputed', 'label', 'status'], [
    'UNVERIFIED means one person reported it — it might be true, but nobody has confirmed it yet. CORROBORATED means other people independently said they saw the same thing.',
    'VERIFIED means evidence was reviewed by moderators. DISPUTED means conflicting information was found. FALSE OR RETRACTED means the report was withdrawn or debunked.',
    'Always check the label before sharing a report as fact — that habit keeps the network trustworthy.',
  ]),
  _Article('Why reports start unverified', 'Trust', ['trust', 'new', 'first', 'review'], [
    'Every report starts UNVERIFIED — even from experienced contributors. Trust is earned per report, not assumed per person.',
    'A report gains standing through independent confirmations, accepted evidence and moderator review.',
  ]),
  _Article('Confirming reports you witnessed', 'Trust', ['confirm', 'corroborate', 'saw it'], [
    'If you personally saw the same thing a report describes, tap Confirm — your confirmation is independent evidence.',
    'Only confirm what you actually witnessed. Confirming things you did not see hurts accuracy.',
  ]),
  _Article('Following places and topics', 'Places & alerts', ['follow', 'watch', 'place', 'topic', 'alert'], [
    'Follow a country, region, city or neighbourhood and its reports surface in your feed and briefing. You can also follow a topic everywhere.',
    'Each follow has a frequency: instant alerts, a digest, or muted — change it any time.',
  ]),
  _Article('Your daily briefing', 'Basics', ['briefing', 'digest', 'morning', 'summary'], [
    'Your briefing is a short editorial summary of what happened in the places and topics you follow — morning, evening or weekly, your choice.',
    'It is generated only from real reports: confirmed developments are separated from unverified community submissions, and every item links to its source.',
  ]),
  _Article('Incident rooms', 'Basics', ['incident', 'room', 'developing', 'timeline'], [
    'When several reports describe the same situation they are grouped into an incident room — the full timeline, evidence and discussion in one place.',
    'Follow a room to get notified about new reports, staff updates, status changes and resolution.',
  ]),
  _Article('How Around You works', 'Places & alerts', ['around', 'nearby', 'local', 'near me'], [
    'Around You shows reports near any place you pick — a pin, a searched place, or optionally your current location. Precise location is never required.',
    'It separates active incidents from everyday community information so urgency stays clear.',
  ]),
  _Article('Submitting a report', 'Reporting', ['report', 'submit', 'write', 'publish'], [
    'Tap Report, say what happened in plain words, pick a category and mark the place. Attach photos or clips as evidence.',
    'Your report appears immediately as UNVERIFIED. Neighbours confirm it, reviewers weigh evidence, and its label updates openly.',
  ]),
  _Article('Sharing reports safely — your location', 'Privacy', ['location', 'gps', 'precise', 'privacy'], [
    'You choose how precisely a report is placed — a broad area is often enough. Your exact GPS is never required.',
    'Reports show a public location you pick; your device position is only used if you explicitly allow it.',
  ]),
  _Article('What "community submission" means', 'Trust', ['community', 'submission', 'source'], [
    'It means the report came from a regular member, not a verified outlet or reviewer. It can still be accurate — it just has not passed independent checks yet.',
    'Treat it as a lead, not a fact: look for confirmations and evidence first.',
  ]),
  _Article('Notifications and quiet controls', 'Places & alerts', ['notification', 'quiet', 'mute', 'frequency'], [
    'Every follow has its own frequency — instant, digest or muted — so you are never flooded.',
    'Your briefing schedule is separate: pick morning, evening and/or weekly times from the briefing page.',
  ]),
  _Article('Flagging a problem with a report', 'Reporting', ['flag', 'problem', 'moderation', 'appeal'], [
    'If a report looks wrong, dangerous or abusive, flag it — moderators review flags and can hide or remove content.',
    'If your own report is actioned, you can appeal: a different reviewer takes a second look.',
  ]),
  _Article('Your privacy controls', 'Privacy', ['privacy', 'profile', 'anonymous', 'data'], [
    'Control who sees your profile and home place from Settings → Privacy. Report under your handle or anonymously.',
    'Guidance hints, motion and autoplay live under Preferences and sync across your devices.',
  ]),
];

/* ------------------------------------------------------------ demos ---- */

class _DemoStep {
  const _DemoStep(this.caption, this.build);
  final String caption;
  final Widget Function() build;
}

class _Demo {
  const _Demo(this.id, this.title, this.blurb, this.icon, this.feature, this.steps);
  final String id;
  final String title;
  final String blurb;
  final IconData icon;
  final String feature;
  final List<_DemoStep> steps;
}

Widget _fakeCard(BuildContext context, {bool confirmed = false, String? hi}) {
  final scheme = Theme.of(context).colorScheme;
  Widget wrap(Widget w, String key) => Container(
        decoration: hi == key
            ? BoxDecoration(
                border: Border.all(color: scheme.primary, width: 1.5),
                borderRadius: BorderRadius.circular(AppRadius.sm.toDouble()))
            : null,
        padding: hi == key ? const EdgeInsets.all(4) : null,
        child: w,
      );
  return Container(
    padding: const EdgeInsets.all(AppSpacing.s3),
    decoration: BoxDecoration(
      color: scheme.surfaceContainerHighest,
      borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(children: [
          Text('Utilities',
              style: AppTypography.caption.copyWith(color: scheme.primary)),
          const Spacer(),
          wrap(
            Chip(
              label: Text(confirmed ? 'Corroborated' : 'Unverified',
                  style: AppTypography.caption),
              visualDensity: VisualDensity.compact,
            ),
            'badge',
          ),
        ]),
        Text('Power restored on Atlantic Ave after outage',
            style: AppTypography.bodySmall),
        wrap(
          Text('Brooklyn, New York · 12m ago · 3 confirmations',
              style: AppTypography.caption
                  .copyWith(color: scheme.onSurfaceVariant)),
          'meta',
        ),
      ],
    ),
  );
}

Widget _fakeMap(BuildContext context, {bool open = false, bool cluster = false}) {
  final scheme = Theme.of(context).colorScheme;
  return Container(
    height: 180,
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
      gradient: const LinearGradient(
          colors: [Color(0xFF0D1626), Color(0xFF101C30)],
          begin: Alignment.topLeft, end: Alignment.bottomRight),
      border: Border.all(color: scheme.outline.withValues(alpha: 0.3)),
    ),
    child: Stack(children: [
      Positioned(top: 40, left: 60, child: _dot(scheme)),
      Positioned(bottom: 40, right: 60, child: _dot(scheme)),
      Positioned(
        top: 70, left: 140,
        child: cluster
            ? Container(
                width: 30, height: 30,
                decoration: BoxDecoration(color: scheme.primary, shape: BoxShape.circle),
                alignment: Alignment.center,
                child: Text('7', style: AppTypography.caption.copyWith(color: scheme.onPrimary)),
              )
            : _dot(scheme),
      ),
      if (open)
        Positioned(
          top: 12, left: 20, right: 20,
          child: Container(
            padding: const EdgeInsets.all(AppSpacing.s3),
            decoration: BoxDecoration(
              color: scheme.surface,
              borderRadius: BorderRadius.circular(AppRadius.sm.toDouble()),
              border: Border.all(color: scheme.outline.withValues(alpha: 0.4)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Power restored on Atlantic Ave', style: AppTypography.bodySmall),
                Text('Brooklyn · Unverified · Open report →',
                    style: AppTypography.caption.copyWith(color: scheme.primary)),
              ],
            ),
          ),
        ),
    ]),
  );
}

Widget _dot(ColorScheme scheme) => Container(
      width: 12, height: 12,
      decoration: BoxDecoration(
        color: scheme.primary, shape: BoxShape.circle,
        boxShadow: [BoxShadow(color: scheme.primary.withValues(alpha: 0.4), blurRadius: 8)],
      ),
    );

Widget _fakeComposer(BuildContext context, int step) {
  final scheme = Theme.of(context).colorScheme;
  Widget field(String label, String value, bool hi, {bool dim = false}) => Container(
        width: double.infinity,
        padding: const EdgeInsets.all(AppSpacing.s3),
        decoration: BoxDecoration(
          color: scheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(AppRadius.sm.toDouble()),
          border: hi ? Border.all(color: scheme.primary, width: 1.5) : null,
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label.toUpperCase(),
              style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant)),
          Text(value,
              style: AppTypography.bodySmall
                  .copyWith(color: dim ? scheme.onSurfaceVariant : null)),
        ]),
      );
  return Column(children: [
    field('What happened?', step >= 0
        ? 'Water main break — street flooded near the metro entrance'
        : 'Describe what you saw…', step == 0, dim: step < 0),
    const SizedBox(height: AppSpacing.s2),
    field('Category', step >= 1 ? 'Infrastructure' : 'Pick a category…', step == 1, dim: step < 1),
    const SizedBox(height: AppSpacing.s2),
    field('Place', step >= 2 ? 'Downtown Brooklyn (area — not exact GPS)' : 'Choose how precisely…', step == 2, dim: step < 2),
    const SizedBox(height: AppSpacing.s2),
    field('Evidence', step >= 3 ? 'photo.jpg attached' : 'Attach a photo (optional)', step == 3, dim: step < 3),
    if (step >= 4) ...[
      const SizedBox(height: AppSpacing.s2),
      Row(children: [
        Chip(label: Text('Unverified', style: AppTypography.caption), visualDensity: VisualDensity.compact),
        const SizedBox(width: AppSpacing.s2),
        Expanded(
          child: Text('Published — starts unverified',
              style: AppTypography.caption.copyWith(color: scheme.primary)),
        ),
      ]),
    ],
  ]);
}

Widget _fakeFollow(BuildContext context, int step) {
  final scheme = Theme.of(context).colorScheme;
  final following = step >= 2;
  return Container(
    padding: const EdgeInsets.all(AppSpacing.s4),
    decoration: BoxDecoration(
      color: scheme.surfaceContainerHighest,
      borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
      border: step == 1 ? Border.all(color: scheme.primary, width: 1.5) : null,
    ),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Icon(Icons.place_outlined, size: 16, color: scheme.primary),
        const SizedBox(width: 4),
        Expanded(child: Text('Ikeja, Lagos', style: AppTypography.bodySmall)),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            color: scheme.primary, borderRadius: BorderRadius.circular(999),
          ),
          child: Text(following ? 'Following ✓' : '+ Follow',
              style: AppTypography.caption.copyWith(color: scheme.onPrimary)),
        ),
      ]),
      Text('142 reports this month · Lagos, Nigeria',
          style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant)),
      if (step >= 3) ...[
        const SizedBox(height: AppSpacing.s3),
        Row(children: [
          for (final (label, on) in [('Instant', true), ('Digest', false), ('Muted', false)])
            Container(
              margin: const EdgeInsets.only(right: 6),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: on ? scheme.primary : scheme.surface,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: scheme.outline.withValues(alpha: 0.4)),
              ),
              child: Text(label,
                  style: AppTypography.caption
                      .copyWith(color: on ? scheme.onPrimary : scheme.onSurfaceVariant)),
            ),
        ]),
      ],
    ]),
  );
}

Widget _fakeVerify(BuildContext context, int step) {
  final scheme = Theme.of(context).colorScheme;
  const stages = [
    ('Unverified', 'One person reported it'),
    ('Corroborated', '3 independent confirmations'),
    ('Verified', 'Evidence passed review'),
  ];
  return Column(children: [
    for (var i = 0; i < stages.length; i++)
      Opacity(
        opacity: step >= i ? 1 : 0.35,
        child: Container(
          margin: const EdgeInsets.only(bottom: AppSpacing.s2),
          padding: const EdgeInsets.all(AppSpacing.s3),
          decoration: BoxDecoration(
            color: scheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(AppRadius.sm.toDouble()),
            border: step == i ? Border.all(color: scheme.primary, width: 1.5) : null,
          ),
          child: Row(children: [
            Chip(
              label: Text(stages[i].$1, style: AppTypography.caption),
              visualDensity: VisualDensity.compact,
            ),
            const SizedBox(width: AppSpacing.s2),
            Expanded(child: Text(stages[i].$2, style: AppTypography.caption)),
          ]),
        ),
      ),
    if (step >= 4)
      Padding(
        padding: const EdgeInsets.only(top: AppSpacing.s2),
        child: Text('✓ Check the label before you share it as fact.',
            style: AppTypography.caption.copyWith(color: scheme.primary)),
      ),
  ]);
}

List<_Demo> _demos(BuildContext context) => [
      _Demo('feed', 'Browse the feed', 'Segments, cards and the new-items pill',
          Icons.dynamic_feed_outlined, 'feed', [
        _DemoStep(
          'This is the feed — reports from the places and people you follow. Tabs switch between For you, Following and Global.',
          () => Column(children: [
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              for (final (label, on) in [('For you', true), ('Following', false), ('Global', false)])
                Container(
                  margin: const EdgeInsets.only(right: 6),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: on ? Theme.of(context).colorScheme.primary : Theme.of(context).colorScheme.surfaceContainerHighest,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(label,
                      style: AppTypography.caption.copyWith(
                          color: on ? Theme.of(context).colorScheme.onPrimary : null)),
                ),
            ]),
            const SizedBox(height: AppSpacing.s3),
            _fakeCard(context), const SizedBox(height: 6), _fakeCard(context, confirmed: true),
          ]),
        ),
        _DemoStep('Each card tells you what happened, where, when — and how the community responded.',
            () => _fakeCard(context, hi: 'meta')),
        _DemoStep('The badge is the verification status — "Unverified" is a lead, not a fact.',
            () => _fakeCard(context, hi: 'badge')),
        _DemoStep('New reports while you scroll raise a pill — tap to jump to the newest.',
            () => Column(children: [
                  Chip(
                    label: Text('↑ 3 new reports', style: AppTypography.caption),
                    visualDensity: VisualDensity.compact,
                  ),
                  const SizedBox(height: 6),
                  _fakeCard(context),
                ])),
      ]),
      _Demo('map', 'Open a map marker', 'Markers, clusters and the preview card',
          Icons.map_outlined, 'map', [
        _DemoStep('Each dot is a report. Zoomed out, nearby reports cluster into a numbered bubble.',
            () => _fakeMap(context, cluster: true)),
        _DemoStep('Zoom in and clusters split into individual markers — colour follows the category.',
            () => _fakeMap(context)),
        _DemoStep('Tap a marker for a quick preview without leaving the map.',
            () => _fakeMap(context, open: true)),
        _DemoStep('From the preview, one tap opens the full report — evidence, timeline, discussion.',
            () => _fakeMap(context, open: true)),
      ]),
      _Demo('report', 'Submit a report', 'From first word to published-unverified',
          Icons.edit_note, 'report', [
        _DemoStep('Say what you saw in plain words — a sentence is enough.',
            () => _fakeComposer(context, 0)),
        _DemoStep('Pick the closest category so neighbours can filter for it.',
            () => _fakeComposer(context, 1)),
        _DemoStep('Mark the place — a broad area is fine; exact GPS is never required.',
            () => _fakeComposer(context, 2)),
        _DemoStep('Attach a photo if you have one — evidence is how reports get verified.',
            () => _fakeComposer(context, 3)),
        _DemoStep('Publish — it appears as UNVERIFIED until the community weighs in. (This example published nothing.)',
            () => _fakeComposer(context, 4)),
      ]),
      _Demo('follow', 'Follow a place', 'Frequency choices and what changes',
          Icons.place_outlined, 'follow-geo', [
        _DemoStep('Every place — country, region, city, neighbourhood — can be followed.',
            () => _fakeFollow(context, 0)),
        _DemoStep('Tap Follow and its reports surface in your feed and briefing.',
            () => _fakeFollow(context, 1)),
        _DemoStep('Following… now pick how often you want to hear about it.',
            () => _fakeFollow(context, 2)),
        _DemoStep('Instant pushes, Digest batches, Muted files away — change it any time.',
            () => _fakeFollow(context, 3)),
      ]),
      _Demo('verify', 'Understand verification', 'How a report earns its label',
          Icons.verified_outlined, 'verification', [
        _DemoStep('Every report starts UNVERIFIED — trust is earned per report.',
            () => _fakeVerify(context, 0)),
        _DemoStep('Independent confirmations from witnesses move it to CORROBORATED.',
            () => _fakeVerify(context, 1)),
        _DemoStep('Evidence that passes moderator review reaches VERIFIED.',
            () => _fakeVerify(context, 2)),
        _DemoStep('Labels move both ways — disputed or retracted reports are marked honestly.',
            () => _fakeVerify(context, 2)),
        _DemoStep('The habit that keeps the network trustworthy: check the label before sharing.',
            () => _fakeVerify(context, 4)),
      ]),
    ];

/* ------------------------------------------------------------- screen ---- */

class _LearnScreenState extends State<LearnScreen> {
  final _ctl = TextEditingController();
  String _q = '';

  @override
  void dispose() {
    _ctl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final demos = _demos(context);
    final query = _q.trim().toLowerCase();
    final hits = query.isEmpty
        ? _articles
        : _articles.where((a) =>
            a.title.toLowerCase().contains(query) ||
            a.keywords.any((k) => k.contains(query)) ||
            a.body.any((p) => p.toLowerCase().contains(query))).toList();
    final unexplored = demos.where((d) => !UserPrefs.instance.isExplored(d.feature)).toList();

    return ScreenScaffold(
      title: 'Help & Learn',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          TextField(
            controller: _ctl,
            onChanged: (v) => setState(() => _q = v),
            decoration: const InputDecoration(
              hintText: 'Search help — try "verified" or "follow a place"…',
              prefixIcon: Icon(Icons.search),
            ),
          ),
          if (query.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: AppSpacing.s3),
              child: Text('${hits.length} article${hits.length == 1 ? '' : 's'} for “$_q”',
                  style: AppTypography.meta),
            ),

          if (query.isEmpty) ...[
            const SizedBox(height: AppSpacing.s4),
            Text('GUIDED EXAMPLES — SIMULATED, CLEARLY LABELLED',
                style: AppTypography.overline.copyWith(color: scheme.onSurfaceVariant)),
            const SizedBox(height: AppSpacing.s3),
            for (final d in demos)
              Card(
                margin: const EdgeInsets.only(bottom: AppSpacing.s2),
                child: ListTile(
                  leading: Icon(d.icon, color: scheme.primary),
                  title: Text(d.title, style: AppTypography.bodySmall),
                  subtitle: Text('${d.blurb} · ${d.steps.length} steps · example',
                      style: AppTypography.caption),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
                      builder: (_) => _DemoPlayerScreen(demo: d))),
                ),
              ),
            if (unexplored.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.s3),
              Text("YOU HAVEN'T TRIED YET",
                  style: AppTypography.overline.copyWith(color: scheme.onSurfaceVariant)),
              const SizedBox(height: AppSpacing.s2),
              Wrap(
                spacing: AppSpacing.s2,
                children: [
                  for (final d in unexplored)
                    Chip(label: Text(d.title, style: AppTypography.caption)),
                ],
              ),
            ],
            const SizedBox(height: AppSpacing.s4),
            const Divider(height: 1),
          ],

          const SizedBox(height: AppSpacing.s4),
          for (final section in ['Basics', 'Reporting', 'Trust', 'Places & alerts', 'Privacy'])
            ...() {
              final items = hits.where((a) => a.section == section).toList();
              if (items.isEmpty) return <Widget>[];
              return <Widget>[
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.s2),
                  child: Text(section.toUpperCase(),
                      style: AppTypography.overline.copyWith(color: scheme.onSurfaceVariant)),
                ),
                for (final a in items)
                  Card(
                    margin: const EdgeInsets.only(bottom: AppSpacing.s2),
                    child: ExpansionTile(
                      title: Text(a.title, style: AppTypography.bodySmall),
                      childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                      children: [
                        for (final p in a.body)
                          Padding(
                            padding: const EdgeInsets.only(bottom: AppSpacing.s2),
                            child: Text(p,
                                style: AppTypography.bodySmall
                                    .copyWith(color: scheme.onSurfaceVariant, height: 1.5)),
                          ),
                      ],
                    ),
                  ),
                const SizedBox(height: AppSpacing.s3),
              ];
            }(),

          if (query.isNotEmpty && hits.isEmpty)
            EmptyView(
              icon: Icons.lightbulb_outline,
              title: 'No articles match',
              body: 'Try a simpler word — like "map", "verified" or "follow".',
            ),

          const SizedBox(height: AppSpacing.s4),
          Text(
            'Hints around the app adapt automatically — once you\'ve used a feature, it stops explaining itself.',
            style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: AppSpacing.s8),
        ],
      ),
    );
  }
}

/// Simulated walkthrough player — example UI only, labeled throughout.
class _DemoPlayerScreen extends StatefulWidget {
  const _DemoPlayerScreen({required this.demo});
  final _Demo demo;

  @override
  State<_DemoPlayerScreen> createState() => _DemoPlayerScreenState();
}

class _DemoPlayerScreenState extends State<_DemoPlayerScreen> {
  int _idx = 0;

  void _finish() {
    OiHaptics.success();
    UserPrefs.instance.markExplored(widget.demo.feature);
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final steps = widget.demo.steps;
    final last = _idx == steps.length - 1;
    return Scaffold(
      appBar: AppBar(
        title: Text('Example: ${widget.demo.title}', style: AppTypography.titleCard),
        actions: [TextButton(onPressed: _finish, child: const Text('Done'))],
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.s5),
          child: Column(children: [
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.s2),
              decoration: BoxDecoration(
                color: scheme.tertiary.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(AppRadius.sm.toDouble()),
              ),
              alignment: Alignment.center,
              child: Text('EXAMPLE — NOTHING HERE IS REAL OR PUBLISHED',
                  style: AppTypography.caption.copyWith(
                      color: scheme.tertiary, fontWeight: FontWeight.w700, letterSpacing: 0.5)),
            ),
            const SizedBox(height: AppSpacing.s4),
            Expanded(
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.all(AppSpacing.s4),
                decoration: BoxDecoration(
                  color: scheme.surface,
                  borderRadius: BorderRadius.circular(AppRadius.lg.toDouble()),
                  border: Border.all(
                      color: scheme.outline.withValues(alpha: 0.4),
                      style: BorderStyle.solid),
                ),
                child: SingleChildScrollView(child: steps[_idx].build()),
              ),
            ),
            const SizedBox(height: AppSpacing.s4),
            Text(steps[_idx].caption,
                style: AppTypography.bodySmall
                    .copyWith(color: scheme.onSurfaceVariant, height: 1.5)),
            const SizedBox(height: AppSpacing.s4),
            Row(children: [
              Text('${_idx + 1} of ${steps.length}', style: AppTypography.meta),
              const Spacer(),
              if (_idx > 0)
                TextButton(onPressed: () => setState(() => _idx--), child: const Text('Back')),
              ElevatedButton(
                onPressed: () {
                  OiHaptics.select();
                  last ? _finish() : setState(() => _idx++);
                },
                child: Text(last ? 'Done' : 'Next'),
              ),
            ]),
          ]),
        ),
      ),
    );
  }
}
