import 'package:flutter_test/flutter_test.dart';
import 'package:kazumi_web/core/theme_export.dart';

void main() {
  test('typography tokens carry the Material 3 type scale', () {
    final tokens = exportTypographyTokens();
    expect(tokens, hasLength(15));
    for (final style in tokens.values) {
      expect(style.values, everyElement(isNotNull));
    }
    expect(tokens['headlineSmall']!['size'], 24);
    expect(tokens['bodyMedium']!['size'], 14);
  });
}
