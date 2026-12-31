import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/tokens.dart';

/// Authentication flow — wired to the real backend (Prompt 06).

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
  final _handle = TextEditingController();
  final _password = TextEditingController();
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _handle.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _submitting = true;
      _error = null;
    });
    final res = await AuthState.instance.register(
      _email.text.trim(), _handle.text.trim(), _password.text,
    );
    if (!mounted) return;
    setState(() => _submitting = false);
    if (res.ok) {
      context.push(AppRoutes.authVerifyEmail);
    } else {
      setState(() => _error = res.error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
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
            controller: _handle,
            decoration: const InputDecoration(
              labelText: 'Handle', prefixText: '@',
              hintText: '3–20 chars: a-z 0-9 _ .',
            ),
          ),
          const SizedBox(height: AppSpacing.s5),
          TextField(
            controller: _password,
            obscureText: true,
            decoration: const InputDecoration(
              labelText: 'Password',
              hintText: 'At least 8 characters',
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: AppSpacing.s4),
              child: Text(_error!, style: TextStyle(color: scheme.error)),
            ),
          const SizedBox(height: AppSpacing.s6),
          ElevatedButton(
            onPressed: _submitting ? null : _submit,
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

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _identity = TextEditingController();
  final _password = TextEditingController();
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _identity.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _submitting = true;
      _error = null;
    });
    final res = await AuthState.instance.login(_identity.text.trim(), _password.text);
    if (!mounted) return;
    setState(() => _submitting = false);
    if (res.ok) {
      context.go(AppRoutes.home);
    } else {
      setState(() => _error = res.error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: 'Sign in',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          TextField(
            controller: _identity,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(labelText: 'Email or @handle'),
          ),
          const SizedBox(height: AppSpacing.s5),
          TextField(
            controller: _password,
            obscureText: true,
            decoration: const InputDecoration(labelText: 'Password'),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(
              onPressed: () => context.push(AppRoutes.authRecover),
              child: const Text('Forgot password?'),
            ),
          ),
          if (_error != null)
            Text(_error!, style: TextStyle(color: scheme.error)),
          const SizedBox(height: AppSpacing.s4),
          ElevatedButton(
            onPressed: _submitting ? null : _submit,
            child: Text(_submitting ? 'Signing in…' : 'Sign in'),
          ),
        ],
      ),
    );
  }
}

/// Code-entry surface — email links land on web; phone uses a 6-digit code.
class VerifyScreen extends StatefulWidget {
  const VerifyScreen({super.key, required this.channel});

  final String channel; // 'email' | 'phone'

  @override
  State<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends State<VerifyScreen> {
  final _code = TextEditingController();
  final _phone = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _code.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _sendPhoneCode() async {
    final res = await AuthState.instance.call('POST', '/v1/auth/phone/send',
        body: {'phone': _phone.text.trim()});
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(res.ok ? 'Code sent' : (res.error ?? 'Failed')),
    ));
  }

  Future<void> _verifyPhone() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final res = await AuthState.instance.call('POST', '/v1/auth/phone/verify',
        body: {'code': _code.text.trim()});
    if (!mounted) return;
    setState(() => _busy = false);
    if (res.ok) {
      context.push(AppRoutes.authSetup);
    } else {
      setState(() => _error = res.error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    if (widget.channel == 'email') {
      return ScreenScaffold(
        title: 'Verify email',
        child: ListView(
          padding: const EdgeInsets.all(AppSpacing.s6),
          children: [
            const Text(
              'We emailed you a verification link — open it to confirm your address.',
              style: AppTypography.body,
            ),
            const SizedBox(height: AppSpacing.s5),
            ElevatedButton(
              onPressed: () => context.push(AppRoutes.authVerifyPhone),
              child: const Text('Continue to phone verification (optional)'),
            ),
            TextButton(
              onPressed: () async {
                final res = await AuthState.instance
                    .call('POST', '/v1/auth/verify-email/send');
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                    content: Text(res.ok ? 'Verification email sent' : (res.error ?? 'Failed')),
                  ));
                }
              },
              child: const Text('Resend email'),
            ),
            TextButton(
              onPressed: () => context.push(AppRoutes.authSetup),
              child: const Text('Skip for now'),
            ),
          ],
        ),
      );
    }
    return ScreenScaffold(
      title: 'Verify phone',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          TextField(
            controller: _phone,
            keyboardType: TextInputType.phone,
            decoration: const InputDecoration(labelText: 'Phone number', hintText: '+234…'),
          ),
          const SizedBox(height: AppSpacing.s4),
          OutlinedButton(onPressed: _sendPhoneCode, child: const Text('Send code')),
          const SizedBox(height: AppSpacing.s5),
          TextField(
            controller: _code,
            keyboardType: TextInputType.number,
            maxLength: 6,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 24, letterSpacing: 8),
            decoration: const InputDecoration(hintText: '––––––', counterText: ''),
          ),
          if (_error != null)
            Text(_error!, style: TextStyle(color: scheme.error)),
          const SizedBox(height: AppSpacing.s5),
          ElevatedButton(
            onPressed: _busy ? null : _verifyPhone,
            child: const Text('Verify'),
          ),
          TextButton(
            onPressed: () => context.push(AppRoutes.authSetup),
            child: const Text('Skip for now'),
          ),
        ],
      ),
    );
  }
}

class RecoverScreen extends StatefulWidget {
  const RecoverScreen({super.key});

  @override
  State<RecoverScreen> createState() => _RecoverScreenState();
}

class _RecoverScreenState extends State<RecoverScreen> {
  final _email = TextEditingController();
  bool _busy = false;
  bool _sent = false;

  @override
  void dispose() {
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() => _busy = true);
    final res = await AuthState.instance.call('POST', '/v1/auth/recover',
        body: {'email': _email.text.trim()}, auth: false);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _sent = res.ok;
    });
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(res.ok ? 'Reset link sent' : (res.error ?? 'Something went wrong')),
    ));
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Recover account',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          Text(
            _sent
                ? 'If an account exists for that address, a reset link is on its way — it expires in 1 hour.'
                : 'We will email you a reset link.',
            style: AppTypography.body,
          ),
          if (!_sent) ...[
            const SizedBox(height: AppSpacing.s5),
            TextField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(labelText: 'Email'),
            ),
            const SizedBox(height: AppSpacing.s6),
            ElevatedButton(
              onPressed: _busy ? null : _submit,
              child: const Text('Send reset link'),
            ),
          ],
        ],
      ),
    );
  }
}

/// Account setup — display name + home location → real profile PATCH.
class AccountSetupScreen extends StatefulWidget {
  const AccountSetupScreen({super.key});

  @override
  State<AccountSetupScreen> createState() => _AccountSetupScreenState();
}

class _AccountSetupScreenState extends State<AccountSetupScreen> {
  final _displayName = TextEditingController();
  final _bio = TextEditingController();
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final me = AuthState.instance.me;
    _displayName.text = (me?['profile'] as Map?)?['displayName'] as String? ?? '';
  }

  @override
  void dispose() {
    _displayName.dispose();
    _bio.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    await AuthState.instance.call('PATCH', '/v1/users/me', body: {
      'displayName': _displayName.text.trim(),
      'bio': _bio.text.trim(),
    });
    await AuthState.instance.refreshMe();
    if (!mounted) return;
    setState(() => _busy = false);
    context.go(AppRoutes.home);
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Set up your profile',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          TextField(
            controller: _displayName,
            decoration: const InputDecoration(labelText: 'Display name'),
          ),
          const SizedBox(height: AppSpacing.s5),
          TextField(
            controller: _bio,
            maxLines: 3,
            decoration: const InputDecoration(
              labelText: 'Bio',
              hintText: 'A few words about you',
            ),
          ),
          const SizedBox(height: AppSpacing.s6),
          ElevatedButton(
            onPressed: _busy ? null : _save,
            child: const Text('Start reporting'),
          ),
        ],
      ),
    );
  }
}
