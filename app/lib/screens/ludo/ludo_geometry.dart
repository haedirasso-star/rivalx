import 'dart:ui';

/// Maps the server's token progress values to cells on a 15 x 15 board.
/// Progress: -1 yard · 0..50 shared track · 51..55 home column · 56 finished.
/// Colours: 0 red (top-left yard), 1 green (top-right), 2 yellow (bottom-right), 3 blue (bottom-left).
class LudoGeometry {
  /// The 52 shared-track squares as (row, col), starting at red's start square.
  /// Index i is the server's absolute square i, so colour c starts at index c * 13.
  static const List<(int, int)> track = [
    (6, 1), (6, 2), (6, 3), (6, 4), (6, 5), //
    (5, 6), (4, 6), (3, 6), (2, 6), (1, 6), (0, 6), //
    (0, 7), //
    (0, 8), (1, 8), (2, 8), (3, 8), (4, 8), (5, 8), //
    (6, 9), (6, 10), (6, 11), (6, 12), (6, 13), (6, 14), //
    (7, 14), //
    (8, 14), (8, 13), (8, 12), (8, 11), (8, 10), (8, 9), //
    (9, 8), (10, 8), (11, 8), (12, 8), (13, 8), (14, 8), //
    (14, 7), //
    (14, 6), (13, 6), (12, 6), (11, 6), (10, 6), (9, 6), //
    (8, 5), (8, 4), (8, 3), (8, 2), (8, 1), (8, 0), //
    (7, 0), //
    (6, 0),
  ];

  static const safeSquares = [0, 8, 13, 21, 26, 34, 39, 47];

  /// Home column cells for each colour, progress 51..55 in order.
  static const List<List<(int, int)>> homeColumn = [
    [(7, 1), (7, 2), (7, 3), (7, 4), (7, 5)],
    [(1, 7), (2, 7), (3, 7), (4, 7), (5, 7)],
    [(7, 13), (7, 12), (7, 11), (7, 10), (7, 9)],
    [(13, 7), (12, 7), (11, 7), (10, 7), (9, 7)],
  ];

  /// Top-left cell of each colour's 6 x 6 yard.
  static const List<(int, int)> yardOrigin = [(0, 0), (0, 9), (9, 9), (9, 0)];

  /// Where finished tokens rest, in cell units (inside the centre square, on the colour's side).
  static const List<Offset> finishSpot = [Offset(6.75, 7.5), Offset(7.5, 6.75), Offset(8.25, 7.5), Offset(7.5, 8.25)];

  /// Centre of a token, in cell units (x = column + 0.5, y = row + 0.5).
  static Offset tokenCenter(int color, int progress, int tokenIndex) {
    if (progress < 0) {
      final o = yardOrigin[color];
      final dx = tokenIndex % 2 == 0 ? 2.0 : 4.0;
      final dy = tokenIndex < 2 ? 2.0 : 4.0;
      return Offset(o.$2 + dx, o.$1 + dy);
    }
    if (progress >= 56) {
      final f = finishSpot[color];
      final spread = (tokenIndex - 1.5) * 0.22;
      return color % 2 == 0 ? Offset(f.dx, f.dy + spread) : Offset(f.dx + spread, f.dy);
    }
    final (int, int) cell = progress <= 50 ? track[(color * 13 + progress) % 52] : homeColumn[color][progress - 51];
    return Offset(cell.$2 + 0.5, cell.$1 + 0.5);
  }
}
