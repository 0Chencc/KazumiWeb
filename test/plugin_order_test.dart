// 规则的展示顺序由用户排定：重排要落盘，更新规则不能打乱它。
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:kazumi_web/core/plugin_registry.dart';

void main() {
  late Directory dir;
  late PluginRegistry registry;

  List<String> names(PluginRegistry r) => [for (final p in r.plugins) p.name];

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('plugin_order_');
    registry = PluginRegistry();
    await registry.init(dir.path);
    for (final name in ['a', 'b', 'c', 'd']) {
      await registry.importRaw({'name': name, 'version': '1.0'});
    }
  });
  tearDown(() => dir.delete(recursive: true));

  test('reorder persists and appends rules it was not told about', () async {
    await registry.reorder(['c', 'missing', 'a', 'c']);
    expect(names(registry), ['c', 'a', 'b', 'd']);

    final reloaded = PluginRegistry();
    await reloaded.init(dir.path);
    expect(names(reloaded), ['c', 'a', 'b', 'd']);
  });

  test('updating a rule keeps its position', () async {
    await registry.importRaw({'name': 'b', 'version': '2.0'});
    expect(names(registry), ['a', 'b', 'c', 'd']);
    expect(registry.find('b')!.version, '2.0');
  });
}
