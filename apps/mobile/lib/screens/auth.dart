import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/router.dart';
import '../app/states.dart';
import '../design_system/tokens.dart';

/// Authentication flow (Prompt 03B). Screens are fully navigable now; the
/// real auth backend lands in Prompt 06 — submits simulate and advance.

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: '',
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.s8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Spacer(),
            Text(
              'OUR INTEL',
              style: AppTypography.overline.copyWith(color: scheme.primary, letterSpacing: 2.4),
            ),
            const SizedBox(height: AppSpacing.s3),
            const Text(
              'The world, reported by the people living in it.',
              style: AppTypography.display,
            ),
            const SizedBox(height: AppSpacing.s5),
            Text(
              'Community-sourced intelligence — verified by the crowd, '
              'grounded in place.',
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const Spacer(),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: () => context.push(AppRoutes.authRegister),
                child: const Text('Create account'),
              ),
            ),
            const SizedBox(height: AppSpacing.s3),
            SizedBox(
              width: double.infinity,
              child: OutlinedButton(
                onPressed: () => context.push(AppRoutes.authLogin),
                child: const Text('Sign in'),
              ),
            ),
            const SizedBox(height: AppSpacing.s4),
            Center(
              child: TextButton(
                onPressed: () => context.go(AppRoutes.home),
                child: const Text('Browse as guest'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key});

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Create account',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          TextField(
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(labelText: 'Email'),
          ),
          const SizedBox(height: AppSpacing.s5),
          TextField(
            controller: _password,
            obscureText: true,
            decoration: const InputDecoration(
              labelText: 'Password',
              hintText: 'At least 12 characters',
            ),
          ),
          const SizedBox(height: AppSpacing.s6),
          ElevatedButton(
            onPressed: _submitting
                ? null
                : () async {
                    setState(() => _submitting = true);
                    await Future<void>.delayed(const Duration(milliseconds: 400));
                    if (context.mounted) context.push(AppRoutes.authVerifyEmail);
                  },
            child: Text(_submitting ? 'Creating…' : 'Continue'),
          ),
          TextButton(
            onPressed: () => context.push(AppRoutes.authLogin),
            child: const Text('Already have an account? Sign in'),
          ),
        ],
      ),
    );
  }
}

class LoginScreen extends StatelessWidget {
  const LoginScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Sign in',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          const TextField(
            keyboardType: TextInputType.emailAddress,
            decoration: InputDecoration(labelText: 'Email or @handle'),
          ),
          const SizedBox(height: AppSpacing.s5),
          const TextField(obscureText: true, decoration: InputDecoration(labelText: 'Password')),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(
              onPressed: () => context.push(AppRoutes.authRecover),
              child: const Text('Forgot password?'),
            ),
          ),
          const SizedBox(height: AppSpacing.s4),
          ElevatedButton(
            onPressed: () => context.go(AppRoutes.home),
            child: const Text('Sign in'),
          ),
        ],
      ),
    );
  }
}

/// Shared code-entry surface for email + phone verification.
class VerifyScreen extends StatelessWidget {
  const VerifyScreen({super.key, required this.channel});

  final String channel; // 'email' | 'phone'

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: channel == 'email' ? 'Verify email' : 'Verify phone',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          Text(
            'Enter the 6-digit code sent to your ${channel == 'email' ? 'email address' : 'phone number'}.',
            style: AppTypography.body,
          ),
          const SizedBox(height: AppSpacing.s5),
          const TextField(
            keyboardType: TextInputType.number,
            maxLength: 6,
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 24, letterSpacing: 8),
            decoration: InputDecoration(hintText: '––––––', counterText: ''),
          ),
          const SizedBox(height: AppSpacing.s5),
          ElevatedButton(
            onPressed: () => channel == 'email'
                ? context.push(AppRoutes.authVerifyPhone)
                : context.push(AppRoutes.authSetup),
            child: const Text('Verify'),
          ),
          TextButton(onPressed: () {}, child: const Text('Resend code')),
        ],
      ),
    );
  }
}

class RecoverScreen extends StatelessWidget {
  const RecoverScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Recover account',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          const Text('We will email you a reset link.', style: AppTypography.body),
          const SizedBox(height: AppSpacing.s5),
          const TextField(
            keyboardType: TextInputType.emailAddress,
            decoration: InputDecoration(labelText: 'Email'),
          ),
          const SizedBox(height: AppSpacing.s6),
          ElevatedButton(
            onPressed: () => ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Reset link sent')),
            ),
            child: const Text('Send reset link'),
          ),
        ],
      ),
    );
  }
}

/// Account setup — handle, display name, home location.
class AccountSetupScreen extends StatelessWidget {
  const AccountSetupScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Set up your profile',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          const TextField(decoration: InputDecoration(labelText: 'Display name')),
          const SizedBox(height: AppSpacing.s5),
          const TextField(
            decoration: InputDecoration(labelText: 'Username', prefixText: '@'),
          ),
          const SizedBox(height: AppSpacing.s5),
          const TextField(
            decoration: InputDecoration(
              labelText: 'Home location',
              hintText: 'City or area you report from',
            ),
          ),
          const SizedBox(height: AppSpacing.s6),
          ElevatedButton(
            onPressed: () => context.go(AppRoutes.home),
            child: const Text('Start reporting'),
          ),
        ],
      ),
    );
  }
}
