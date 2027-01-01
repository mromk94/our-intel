/// Plain-language layer — single source of truth for glossary
/// explanations and friendly error mapping. Mirrors web `lib/plain.ts`.
/// See docs/design/LANGUAGE-STANDARDS.md.
abstract final class Plain {
  static const glossary = {
    'intel': 'A report about something happening in a place.',
    'verification': 'Checks that decide how much a report can be trusted.',
    'corroboration': 'Other people independently reporting the same thing.',
    'evidence': 'A photo, video or recording that supports a report.',
    'developing': 'A situation still unfolding — it updates as new reports arrive.',
    'following_place': 'See new reports from an area in your feed.',
    'anonymous': 'Publish without your name — your identity stays hidden from the public.',
  };

  /// Maps raw API/transport errors to plain, reassuring messages.
  /// Never leaks codes, stack fragments or system vocabulary.
  static String friendlyError(String? raw, {String fallback = 'Something went wrong. Please try again.'}) {
    final s = (raw ?? '').toLowerCase();
    if (s.isEmpty) return fallback;
    if (RegExp(r'network|socket|econn|timeout|timed out|failed host').hasMatch(s)) {
      return 'Our Intel is having trouble connecting right now. Please try again shortly.';
    }
    if (RegExp(r'503|502|500|unavailable|internal').hasMatch(s)) {
      return 'Our Intel is having a problem on our side. Please try again shortly.';
    }
    if (RegExp(r'401|unauthorized|unauthenticated|invalid token|bearer|missing token|session').hasMatch(s)) {
      return 'Please sign in again to continue.';
    }
    if (RegExp(r'403|forbidden|permission').hasMatch(s)) {
      return "You don't have access to do that.";
    }
    if (RegExp(r'404|not found').hasMatch(s)) {
      return "We couldn't find that — it may have been moved or removed.";
    }
    if (RegExp(r'409|conflict|already|duplicate').hasMatch(s)) {
      return 'That already exists — nothing more to do.';
    }
    if (RegExp(r'429|rate.?limit|too many').hasMatch(s)) {
      return "You're doing that a bit fast — give it a moment and try again.";
    }
    if (RegExp(r'422|400|validat|required').hasMatch(s)) {
      return 'Something looks missing or incomplete — please check and try again.';
    }
    return raw != null && raw.length < 90 ? raw : fallback;
  }
}
