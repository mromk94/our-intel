// Navigation shell test — Prompt 03 primary destinations.
import 'package:flutter_test/flutter_test.dart';

import 'package:our_intel_mobile/main.dart';

void main() {
  testWidgets('App shell renders five primary destinations', (WidgetTester tester) async {
    await tester.pumpWidget(const OurIntelApp());
    await tester.pumpAndSettle();

    // Home tab is active; the other four destinations are reachable.
    expect(find.text('OUR INTEL'), findsOneWidget);
    expect(find.text('Home'), findsOneWidget);
    expect(find.text('Map'), findsOneWidget);
    expect(find.text('Shorts'), findsOneWidget);
    expect(find.text('Profile'), findsOneWidget);
    // Prominent Report action (center FAB).
    expect(find.byTooltip('Report'), findsOneWidget);
  });
}
