import 'dart:io';

// 与上游 Kazumi 的差异：运行环境变量优先，缺省时才用编译期 --dart-define 注入的值，
// 这样现成的发布包和 Docker 镜像无需重新构建就能填入凭证。
final Map<String, String> dandanCredentials = {
  'id': _credential(
      'DANDANAPI_APPID', const String.fromEnvironment('DANDANAPI_APPID')),
  'value': _credential(
      'DANDANAPI_KEY', const String.fromEnvironment('DANDANAPI_KEY')),
};

String _credential(String name, String builtIn) {
  final value = Platform.environment[name]?.trim() ?? '';
  return value.isEmpty ? builtIn : value;
}
