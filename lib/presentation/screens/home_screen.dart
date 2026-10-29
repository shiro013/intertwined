import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:flutter_staggered_animations/flutter_staggered_animations.dart';

import '../view_models/home_view_model.dart';
import '../widgets/book_card.dart';
import '../widgets/book_skeleton.dart';
import '../widgets/load_more_footer.dart';
import '../screens/book_detail_screen.dart';
import '../../core/theme/app_colors.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  // Controller disimpan di State (bukan dibuat ulang di build) supaya teks
  // tidak hilang saat halaman di-rebuild.
  final TextEditingController _searchController = TextEditingController();

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<HomeViewModel>().loadBooks();
    });
  }

  @override
  Widget build(BuildContext context) {
    final viewModel = context.watch<HomeViewModel>();
    final categories = [
      'All',
      'Fiction',
      'Non-Fiction',
      'Fantasy',
      'Mystery',
      'Biography',
      'Textbook',
      'Philosophy',
    ];

    return Scaffold(
      body: AnimationConfiguration.staggeredList(
              position: 0,
              delay: const Duration(milliseconds: 300),
              child: AnimationLimiter(
                child: RefreshIndicator(
                  color: AppColors.primary,
                  onRefresh: viewModel.refreshHome,
                  child: CustomScrollView(
                  slivers: [
                    // --- EDITORIAL HEADER ---
                    SliverAppBar(
                      expandedHeight: 180.0,
                      floating: false,
                      pinned: true,
                      stretch: true,
                      backgroundColor: AppColors.background,
                      flexibleSpace: FlexibleSpaceBar(
                        stretchModes: const [
                          StretchMode.zoomBackground,
                          StretchMode.blurBackground,
                        ],
                        title: Text(
                          'Intertwined',
                          style: Theme.of(context).textTheme.displaySmall
                              ?.copyWith(
                                color: AppColors.primary,
                                fontWeight: FontWeight.bold,
                                fontSize: 24,
                              ),
                        ),
                        centerTitle: false,
                        titlePadding: const EdgeInsets.only(
                          left: 24,
                          bottom: 24,
                        ),
                        background: Container(
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                              colors: [
                                AppColors.background,
                                AppColors.surface.withValues(alpha: 0.3),
                                AppColors.background,
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),

                    // --- SEARCH & FILTER (BENTO BLOCK 1) ---
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(24, 20, 24, 10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            TextField(
                              controller: _searchController,
                              onChanged: viewModel.searchBooks,
                              onSubmitted: viewModel.submitSearch,
                              textInputAction: TextInputAction.search,
                              style: const TextStyle(
                                color: AppColors.textPrimary,
                              ),
                              decoration: InputDecoration(
                                hintText: 'Search by title, author or ISBN',
                                hintStyle: const TextStyle(
                                  color: AppColors.textSecondary,
                                ),
                                prefixIcon: viewModel.isSearching
                                    ? const Padding(
                                        padding: EdgeInsets.all(14),
                                        child: SizedBox(
                                          width: 20,
                                          height: 20,
                                          child: CircularProgressIndicator(
                                            strokeWidth: 2,
                                            color: AppColors.primary,
                                          ),
                                        ),
                                      )
                                    : const Icon(
                                        Icons.search_rounded,
                                        color: AppColors.primary,
                                      ),
                                suffixIcon: viewModel.searchQuery.isNotEmpty
                                    ? IconButton(
                                        tooltip: 'Clear search',
                                        icon: const Icon(
                                          Icons.close,
                                          color: AppColors.textSecondary,
                                        ),
                                        onPressed: () {
                                          _searchController.clear();
                                          viewModel.clearSearch();
                                        },
                                      )
                                    : null,
                                filled: true,
                                fillColor: AppColors.surface,
                                border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(16),
                                  borderSide: BorderSide.none,
                                ),
                                focusedBorder: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(16),
                                  borderSide: const BorderSide(
                                    color: AppColors.primary,
                                    width: 1,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 16),
                            SizedBox(
                              height: 44,
                              child: ListView.builder(
                                scrollDirection: Axis.horizontal,
                                itemCount: categories.length,
                                itemBuilder: (context, index) {
                                  final category = categories[index];
                                  final isSelected =
                                      viewModel.selectedCategory == category;
                                  return Padding(
                                    padding: const EdgeInsets.only(right: 10.0),
                                    child: ChoiceChip(
                                      label: Text(category),
                                      selected: isSelected,
                                      onSelected: (selected) {
                                        if (selected) {
                                          viewModel.filterByCategory(category);
                                        }
                                      },
                                      selectedColor: AppColors.primary,
                                      labelStyle: TextStyle(
                                        color: isSelected
                                            ? AppColors.onPrimary
                                            : AppColors.textSecondary,
                                        fontWeight: isSelected
                                            ? FontWeight.bold
                                            : FontWeight.normal,
                                        fontSize: 13,
                                      ),
                                      backgroundColor: AppColors.surface,
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(12),
                                        side: BorderSide(
                                          color: isSelected
                                              ? AppColors.primary
                                              : AppColors.surfaceVariant,
                                        ),
                                      ),
                                    ),
                                  );
                                },
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),

                    // --- TRENDING SECTION (BENTO BLOCK 2 - HERO) ---
                    if (!viewModel.isSearchActive)
                    SliverToBoxAdapter(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Padding(
                            padding: EdgeInsets.fromLTRB(24, 24, 24, 12),
                            child: Text(
                              'Trending Among Lovers',
                              style: TextStyle(
                                fontSize: 22,
                                fontWeight: FontWeight.bold,
                                color: AppColors.textPrimary,
                                fontFamily: 'PlayfairDisplay',
                              ),
                            ),
                          ),
                          SizedBox(
                            height: 340,
                            child: viewModel.trendingBooks.isEmpty
                                ? _sectionPlaceholder(
                                    loading: viewModel.isLoadingTrending,
                                    error: viewModel.trendingError,
                                    emptyText: 'No trending books yet',
                                    onRetry: viewModel.retryTrending,
                                    skeleton: _trendingSkeleton(),
                                  )
                                : ListView.builder(
                                    scrollDirection: Axis.horizontal,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 16,
                                    ),
                                    itemCount: viewModel.trendingBooks.length,
                                    itemBuilder: (context, index) {
                                      final book =
                                          viewModel.trendingBooks[index];
                                      return SlideAnimation(
                                        horizontalOffset: -100.0,
                                        child: BookCard(
                                          book: book,
                                          onTap: () => _navigateToDetail(
                                            context,
                                            book.id,
                                          ),
                                        ),
                                      );
                                    },
                                  ),
                          ),
                        ],
                      ),
                    ),

                    // --- BOOK SERVICE NOTICE (Google Books bermasalah) ---
                    if (viewModel.booksNotice != null && !viewModel.isSearchActive)
                      SliverToBoxAdapter(
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
                          child: Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: AppColors.surface,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: Colors.orange.withValues(alpha: 0.6),
                              ),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Icon(Icons.cloud_off, color: Colors.orange, size: 20),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    viewModel.booksNotice!,
                                    style: const TextStyle(
                                      color: AppColors.textSecondary,
                                      fontSize: 13,
                                      height: 1.35,
                                    ),
                                  ),
                                ),
                                TextButton(
                                  onPressed: viewModel.refreshHome,
                                  child: const Text('Retry'),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    // --- FILTERED BOOKS GRID (BENTO BLOCK 4 - STAGGERED) ---
                    if (viewModel.isSearchActive)
                      SliverToBoxAdapter(
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Results for "${viewModel.searchQuery.trim()}"',
                                style: const TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.bold,
                                  color: AppColors.textPrimary,
                                ),
                              ),
                              if (viewModel.isSearching) ...[
                                const SizedBox(height: 12),
                                const LinearProgressIndicator(
                                  minHeight: 2,
                                  color: AppColors.primary,
                                  backgroundColor: AppColors.surfaceVariant,
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                    SliverPadding(
                      padding: const EdgeInsets.fromLTRB(24, 32, 24, 40),
                      sliver: viewModel.showGridSkeleton
                          ? SliverGrid(
                              gridDelegate:
                                  const SliverGridDelegateWithFixedCrossAxisCount(
                                    crossAxisCount: 2,
                                    mainAxisSpacing: 20,
                                    crossAxisSpacing: 20,
                                    childAspectRatio: 0.65,
                                  ),
                              delegate: SliverChildBuilderDelegate(
                                (context, index) =>
                                    const BookSkeleton(width: 160, height: 250),
                                childCount: 6,
                              ),
                            )
                          : viewModel.filteredBooks.isEmpty
                          ? SliverToBoxAdapter(
                              child: Center(
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(
                                      Icons.book_outlined,
                                      size: 64,
                                      color: AppColors.surfaceVariant,
                                    ),
                                    const SizedBox(height: 16),
                                    Text(
                                      viewModel.errorMessage ??
                                          viewModel.categoryError ??
                                          (viewModel.isSearchActive
                                              ? (viewModel.isSearching
                                                  ? 'Searching...'
                                                  : 'No books found for "${viewModel.searchQuery.trim()}"')
                                              : 'No books found in this category'),
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        color: AppColors.textSecondary,
                                      ),
                                    ),
                                    if (viewModel.selectedCategory != 'All' &&
                                        !viewModel.isSearchActive &&
                                        !viewModel.isLoadingCategory)
                                      TextButton(
                                        onPressed: viewModel.retryCategory,
                                        child: const Text('Retry'),
                                      ),
                                  ],
                                ),
                              ),
                            )
                          : SliverGrid(
                              gridDelegate:
                                  const SliverGridDelegateWithFixedCrossAxisCount(
                                    crossAxisCount: 2,
                                    mainAxisSpacing: 20,
                                    crossAxisSpacing: 20,
                                    childAspectRatio: 0.65,
                                  ),
                              delegate: SliverChildBuilderDelegate((
                                context,
                                index,
                              ) {
                                final book = viewModel.filteredBooks[index];
                                // dekat ujung kotak: ambil halaman berikutnya dari Google Books
                                if (viewModel.canLoadMoreCategory &&
                                    index >= viewModel.filteredBooks.length - 6) {
                                  WidgetsBinding.instance.addPostFrameCallback(
                                    (_) => viewModel.loadMoreCategory(),
                                  );
                                }
                                return FadeInAnimation(
                                  child: BookCard(
                                    book: book,
                                    isCompact: true,
                                    onTap: () =>
                                        _navigateToDetail(context, book.id),
                                  ),
                                );
                              }, childCount: viewModel.filteredBooks.length),
                            ),
                    ),
                    if (viewModel.showCategoryFooter)
                      SliverToBoxAdapter(
                        child: Padding(
                          padding: const EdgeInsets.only(bottom: 32),
                          child: LoadMoreFooter(
                            error: viewModel.categoryMoreError,
                            onRetry: viewModel.loadMoreCategory,
                          ),
                        ),
                      ),
                                    ],
                  ),
                ),
              ),
            ),
    );
  }

  /// Isi sebuah bagian Home yang belum punya data: skeleton saat memuat,
  /// pesan + tombol Retry saat gagal, atau teks kosong biasa.
  Widget _sectionPlaceholder({
    required bool loading,
    required String? error,
    required String emptyText,
    required VoidCallback onRetry,
    required Widget skeleton,
  }) {
    if (loading) return skeleton;
    if (error != null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.cloud_off, color: AppColors.textSecondary),
            const SizedBox(height: 8),
            Text(
              error,
              textAlign: TextAlign.center,
              style: const TextStyle(color: AppColors.textSecondary),
            ),
            TextButton(onPressed: onRetry, child: const Text('Retry')),
          ],
        ),
      );
    }
    return Center(
      child: Text(
        emptyText,
        textAlign: TextAlign.center,
        style: const TextStyle(color: AppColors.textSecondary),
      ),
    );
  }

  Widget _trendingSkeleton() {
    return ListView(
      scrollDirection: Axis.horizontal,
      physics: const NeverScrollableScrollPhysics(),
      padding: const EdgeInsets.symmetric(horizontal: 24),
      children: const [
        Padding(
          padding: EdgeInsets.only(right: 16),
          child: BookSkeleton(width: 160, height: 250),
        ),
        Padding(
          padding: EdgeInsets.only(right: 16),
          child: BookSkeleton(width: 160, height: 250),
        ),
        Padding(
          padding: EdgeInsets.only(right: 16),
          child: BookSkeleton(width: 160, height: 250),
        ),
      ],
    );
  }

  void _navigateToDetail(BuildContext context, String bookId) {
    Navigator.push(
      context,
      MaterialPageRoute(builder: (context) => BookDetailScreen(bookId: bookId)),
    );
  }
}
