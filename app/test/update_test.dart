import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/widgets/app_update.dart';

void main() {
  final r = {
    'now': {
      'code': 10170,
      'name': '0.2.170',
      'notes': '',
      'force': true,
      'files': {
        'arm64': {'file': 'RivalX-arm64.apk', 'size': 20},
        'all': {'file': 'RivalX.apk', 'size': 48}
      }
    },
    'sites': ['https://totv.online/download/', 'http://bad.example/', 'https://cdn.totv.app/rivalx/']
  };
  test('a newer build is offered, with the file of this phone', () {
    final u = AppUpdate.from(r, mine: 10169, arm64: true)!;
    expect([u.size, u.force, u.urls], [20, true, ['https://totv.online/download/RivalX-arm64.apk?v=10170', 'https://cdn.totv.app/rivalx/RivalX-arm64.apk?v=10170']]);
    expect(AppUpdate.from(r, mine: 10169, arm64: false)!.size, 48);
  });
  test('nothing for the same build, a newer one, or when none was sent', () {
    expect(AppUpdate.from(r, mine: 10170, arm64: true), null);
    expect(AppUpdate.from(r, mine: 10171, arm64: true), null);
    expect(AppUpdate.from({'now': null, 'sites': []}, mine: 1, arm64: true), null);
    expect(AppUpdate.from(r, mine: 0, arm64: true), null);
  });
}
