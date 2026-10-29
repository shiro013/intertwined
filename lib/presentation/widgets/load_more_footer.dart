import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';

/// Baris terakhir daftar berhalaman: spinner saat memuat halaman berikutnya,
/// atau pesan + tombol Retry kalau gagal.
class LoadMoreFooter extends StatelessWidget {
  final String? error;
  final VoidCallback onRetry;

  const LoadMoreFooter({
    super.key,
    required this.error,
    required this.onRetry,
  });

  @override
  Widget build(BuildContext context) {
    if (error != null) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Column(
          children: [
            Text(
              error!,
              textAlign: TextAlign.center,
              style: const TextStyle(color: AppColors.textSecondary),
            ),
            TextButton(onPressed: onRetry, child: const Text('Retry')),
          ],
        ),
      );
    }
    return const Padding(
      padding: EdgeInsets.symmetric(vertical: 16),
      child: Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.primary),
        ),
      ),
    );
  }
}
