import 'package:flutter_test/flutter_test.dart';

import 'package:kazumi_web/core/release_checker.dart';

void main() {
  test('compares versions numerically, segment by segment', () {
    bool newer(String tag, String current) =>
        AppRelease(tag: tag, url: '').isNewerThan(current);

    expect(newer('v0.10.0', '0.9.3'), isTrue);
    expect(newer('v1.0', '0.9.9'), isTrue);
    expect(newer('v0.2.0', '0.2.0'), isFalse);
    expect(newer('v0.1.9', '0.2.0'), isFalse);
  });
}
