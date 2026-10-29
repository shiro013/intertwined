import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/theme/app_colors.dart';
import '../../domain/entities/feed_activity_entity.dart';
import '../view_models/feed_view_model.dart';
import '../widgets/feed_activity_card.dart';
import '../widgets/load_more_footer.dart';
import 'book_detail_screen.dart';
import 'discussion_detail_screen.dart';

/// Tab "Activity": kutipan, review, repost, dan diskusi dari diri sendiri,
/// sesama anggota klub, dan orang yang di-follow. Berhalaman (scroll tanpa batas).
/// Data dimuat saat tab ini pertama dibuka (lihat MainScreen), bukan saat aplikasi start.
class ActivityScreen extends StatelessWidget {
  const ActivityScreen({super.key});

  void _openActivity(BuildContext context, FeedActivityEntity activity) {
    final discussion = activity.discussion;
    if (discussion != null) {
      Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => DiscussionDetailScreen(discussion: discussion)),
      );
      return;
    }
    final bookId = activity.bookExternalId;
    if (bookId != null && bookId.isNotEmpty) {
      Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => BookDetailScreen(bookId: bookId)),
      );
    }
  }

  Future<void> _repost(
    BuildContext context,
    FeedViewModel viewModel,
    FeedActivityEntity activity,
  ) async {
    final messenger = ScaffoldMessenger.of(context); // diambil sebelum await
    final result = await viewModel.repostActivity(activity);
    final message = switch (result) {
      FeedActionResult.done => 'Reposted to your feed. Pull down to refresh and see it.',
      FeedActionResult.alreadyDone => 'You already reposted this',
      FeedActionResult.failed => 'Could not repost. Please try again.',
    };
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(message),
          backgroundColor: result == FeedActionResult.failed ? AppColors.error : null,
        ),
      );
  }

  Widget _emptyState(FeedViewModel viewModel) {
    final failed = viewModel.error != null;
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              failed ? Icons.cloud_off : Icons.dynamic_feed_outlined,
              size: 64,
              color: AppColors.surfaceVariant,
            ),
            const SizedBox(height: 16),
            Text(
              viewModel.error ??
                  'Nothing here yet.\nFollow readers, join a club, or share a quote to get the feed going!',
              textAlign: TextAlign.center,
              style: const TextStyle(color: AppColors.textSecondary, height: 1.4),
            ),
            if (failed)
              TextButton(onPressed: viewModel.refresh, child: const Text('Retry')),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final viewModel = context.watch<FeedViewModel>();
    final items = viewModel.items;
    final myId = viewModel.currentUserId;
    final showFooter = viewModel.hasMore || viewModel.loadMoreError != null;

    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: false, // ini tab, bukan layar yang dibuka dari layar lain
        title: const Text(
          'Community Activity',
          style: TextStyle(
            color: AppColors.textPrimary,
            fontWeight: FontWeight.bold,
            fontFamily: 'PlayfairDisplay',
          ),
        ),
        backgroundColor: AppColors.background,
        elevation: 0,
      ),
      body: viewModel.isLoading && items.isEmpty
          ? const Center(child: CircularProgressIndicator(color: AppColors.primary))
          : RefreshIndicator(
              color: AppColors.primary,
              onRefresh: viewModel.refresh,
              child: items.isEmpty
                  ? ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      children: [SizedBox(height: 420, child: _emptyState(viewModel))],
                    )
                  : ListView.builder(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
                      itemCount: items.length + (showFooter ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (index >= items.length) {
                          return LoadMoreFooter(
                            error: viewModel.loadMoreError,
                            onRetry: viewModel.loadMore,
                          );
                        }
                        // dekat ujung daftar: muat halaman berikutnya
                        if (index >= items.length - 3 &&
                            viewModel.hasMore &&
                            viewModel.loadMoreError == null) {
                          WidgetsBinding.instance
                              .addPostFrameCallback((_) => viewModel.loadMore());
                        }
                        final activity = items[index];
                        return FeedActivityCard(
                          activity: activity,
                          onTap: () => _openActivity(context, activity),
                          onRepost: activity.canBeReposted && activity.userId != myId
                              ? () => _repost(context, viewModel, activity)
                              : null,
                        );
                      },
                    ),
            ),
    );
  }
}
