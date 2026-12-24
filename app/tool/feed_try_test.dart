// The phone's own way to the football list, over the real network.
import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/sports/sports_data.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('the list arrives while the feed is closed', () async {
    SharedPreferences.setMockInitialValues({});
    final d = await SportsData.matches();
    // ignore: avoid_print
    print('FEED ${(d['matches'] as List).length} matches, badge ${SportsData.url('logos/x.png')}');
    expect(d['matches'], isNotEmpty);
  });
}
