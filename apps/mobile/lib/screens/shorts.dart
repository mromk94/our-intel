import 'package:flutter/material.dart';

import '../app/states.dart';

/// Intel Shorts — vertical short-video feed (Prompt 16, post-MVP).
/// Kept as a first-class destination per the nav spec; the surface states
/// its purpose and defers until the feature ships.
class ShortsScreen extends StatelessWidget {
  const ShortsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const ScreenScaffold(
      title: 'Intel Shorts',
      child: EmptyView(
        icon: Icons.play_circle_outline,
        title: 'Shorts are coming',
        body: 'Short-form field video from correspondents. This surface is '
            'reserved in the navigation architecture — content arrives with '
            'the Shorts feature phase.',
      ),
    );
  }
}
