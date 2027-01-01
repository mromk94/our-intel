import 'package:flutter/material.dart';

import 'net.dart';
import 'offline.dart';

/// Subtle network status strip (Prompt 09) — friendly copy only:
/// "You're offline. Showing saved reports." / "Connection is weak."
/// Renders nothing on healthy connections unless reports are queued.
class OiNetBar extends StatelessWidget {
  const OiNetBar({super.key});

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Listenable.merge([NetMonitor.instance, Outbox.instance]),
      builder: (context, _) {
        final net = NetMonitor.instance;
        final pending = Outbox.instance.pendingCount;

        String? msg;
        Color bg;
        switch (net.quality) {
          case NetQuality.offline:
            msg = "You're offline. Showing saved reports — drafts are kept on this device.";
            bg = const Color(0xFFE07A5F).withValues(alpha: 0.14);
          case NetQuality.poor:
            msg = 'Connection is very weak. Loading text first — media will wait.';
            bg = const Color(0xFFE6C066).withValues(alpha: 0.12);
          case NetQuality.limited:
            msg = 'Connection is weak. Keeping data use low.';
            bg = const Color(0xFFE6C066).withValues(alpha: 0.12);
          default:
            msg = net.dataSaver ? '🍃 Data Saver is on — media kept small.' : null;
            bg = Theme.of(context).colorScheme.surfaceContainerHighest.withValues(alpha: 0.6);
        }

        if (msg == null && pending == 0) return const SizedBox.shrink();

        return Container(
          width: double.infinity,
          margin: const EdgeInsets.fromLTRB(12, 4, 12, 0),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Row(
            children: [
              if (msg != null)
                Expanded(
                  child: Text(
                    msg,
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500),
                  ),
                ),
              if (pending > 0)
                Padding(
                  padding: EdgeInsets.only(left: msg == null ? 0 : 8),
                  child: Text(
                    '📥 $pending waiting to send',
                    style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}
