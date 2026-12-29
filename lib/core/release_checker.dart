import 'package:dio/dio.dart';

import 'package:kazumi_web/request/core/dio_factory.dart';

const String repositoryUrl = 'https://github.com/0Chencc/KazumiWeb';

/// GitHub Releases 上的一个发布版本。
class AppRelease {
  const AppRelease({required this.tag, required this.url});

  final String tag;
  final String url;

  String get version => tag.replaceFirst(RegExp('^v'), '');

  bool isNewerThan(String current) {
    final a = _parse(version);
    final b = _parse(current);
    for (var i = 0; i < 3; i++) {
      if (a[i] != b[i]) return a[i] > b[i];
    }
    return false;
  }

  /// 主、次、修订三段；缺失或非数字按 0 计。
  static List<int> _parse(String version) {
    final parts = version.split('.');
    return List.generate(
        3, (i) => i < parts.length ? int.tryParse(parts[i]) ?? 0 : 0);
  }
}

/// 最新发布；响应里没有版本号时返回 null，请求失败（含尚无 release 的 404）抛出异常。
Future<AppRelease?> fetchLatestRelease() async {
  final response = await DioFactory.rulesRepoDio.get<Map<String, dynamic>>(
    'https://api.github.com/repos/0Chencc/KazumiWeb/releases/latest',
    options: Options(responseType: ResponseType.json),
  );
  final tag = response.data?['tag_name'] as String?;
  if (tag == null) return null;
  final url = response.data?['html_url'] as String?;
  return AppRelease(tag: tag, url: url ?? '$repositoryUrl/releases');
}
