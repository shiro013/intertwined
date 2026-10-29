import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/theme/app_colors.dart';
import '../../core/utils/recovery_code.dart';
import '../../core/utils/validators.dart';
import 'auth_widgets.dart';

/// Isi satu langkah "masukkan kode authenticator": penjelasan, kolom 6 digit,
/// tombol verifikasi. Dipakai di layar login (2FA), reset password, dan
/// ganti password, supaya tampilannya sama di mana-mana.
///
/// Kalau [onUseRecoveryCode] diisi, ada tautan "Use a recovery code" untuk pengguna
/// yang kehilangan HP: tampilan beralih ke kolom kode pemulihan.
class MfaCodeStep extends StatefulWidget {
  final GlobalKey<FormState> formKey;
  final TextEditingController controller;
  final bool isLoading;
  final VoidCallback onSubmit;
  final String message;
  final String buttonLabel;

  /// Dipanggil dengan teks kode pemulihan yang diketik (sudah lolos pemeriksaan bentuk).
  final void Function(String code)? onUseRecoveryCode;

  /// Widget tambahan di bawah tombol (mis. tautan "Sign out").
  final Widget? footer;

  const MfaCodeStep({
    super.key,
    required this.formKey,
    required this.controller,
    required this.isLoading,
    required this.onSubmit,
    this.message =
        'Your account is protected with two-factor authentication. '
        'Enter the 6-digit code shown in your authenticator app.',
    this.buttonLabel = 'Verify',
    this.onUseRecoveryCode,
    this.footer,
  });

  @override
  State<MfaCodeStep> createState() => _MfaCodeStepState();
}

class _MfaCodeStepState extends State<MfaCodeStep> {
  final _recoveryKey = GlobalKey<FormState>();
  final _recoveryController = TextEditingController();
  bool _recoveryMode = false;

  @override
  void dispose() {
    _recoveryController.dispose();
    super.dispose();
  }

  void _submitRecovery() {
    final submit = widget.onUseRecoveryCode;
    if (submit == null || !_recoveryKey.currentState!.validate()) return;
    submit(_recoveryController.text);
  }

  @override
  Widget build(BuildContext context) {
    return _recoveryMode ? _recoveryForm() : _totpForm();
  }

  Widget _totpForm() {
    return Form(
      key: widget.formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(widget.message, style: const TextStyle(color: AppColors.textSecondary)),
          const SizedBox(height: 24),
          OtpCodeField(
            controller: widget.controller,
            label: 'Authenticator code',
            maxLength: 6,
            autofocus: true,
            validator: Validators.otpCode,
            onSubmitted: (_) => widget.onSubmit(),
          ),
          const SizedBox(height: 16),
          widget.isLoading
              ? const Center(child: CircularProgressIndicator())
              : ElevatedButton(onPressed: widget.onSubmit, child: Text(widget.buttonLabel)),
          if (widget.onUseRecoveryCode != null)
            TextButton(
              onPressed: widget.isLoading ? null : () => setState(() => _recoveryMode = true),
              child: const Text('Lost your phone? Use a recovery code'),
            ),
          if (widget.footer != null) ...[const SizedBox(height: 8), widget.footer!],
        ],
      ),
    );
  }

  Widget _recoveryForm() {
    return Form(
      key: _recoveryKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Enter one of the recovery codes you saved when you turned on two-factor '
            'authentication. Each code works once. Using a code turns two-factor '
            'authentication off, and you can set it up again afterwards.',
            style: TextStyle(color: AppColors.textSecondary, height: 1.4),
          ),
          const SizedBox(height: 24),
          TextFormField(
            controller: _recoveryController,
            autofocus: true,
            textAlign: TextAlign.center,
            textCapitalization: TextCapitalization.characters,
            autocorrect: false,
            enableSuggestions: false,
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'[A-Za-z0-9\- ]')),
              LengthLimitingTextInputFormatter(16),
            ],
            onFieldSubmitted: (_) => _submitRecovery(),
            style: const TextStyle(
              fontSize: 20,
              letterSpacing: 3,
              fontWeight: FontWeight.bold,
              color: AppColors.textPrimary,
            ),
            decoration: const InputDecoration(
              labelText: 'Recovery code',
              hintText: 'ABCDE-23456',
            ),
            validator: (value) => isValidRecoveryCode(value ?? '')
                ? null
                : 'Enter your 10-character recovery code',
          ),
          const SizedBox(height: 16),
          widget.isLoading
              ? const Center(child: CircularProgressIndicator())
              : ElevatedButton(
                  onPressed: _submitRecovery,
                  child: const Text('Use recovery code'),
                ),
          TextButton(
            onPressed: widget.isLoading ? null : () => setState(() => _recoveryMode = false),
            child: const Text('Use authenticator code instead'),
          ),
          if (widget.footer != null) ...[const SizedBox(height: 8), widget.footer!],
        ],
      ),
    );
  }
}
