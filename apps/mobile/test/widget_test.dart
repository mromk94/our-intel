// Widget test for the foundation status screen.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:our_intel_mobile/main.dart';

void main() {
  testWidgets('App renders brand and status card', (WidgetTester tester) async {
    await tester.pumpWidget(const OurIntelApp());

    expect(find.text('OUR INTEL'), findsOneWidget);
    expect(
      find.text('The world, reported by the people living in it.'),
      findsOneWidget,
    );
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
  });
}
