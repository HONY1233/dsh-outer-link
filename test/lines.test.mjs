import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isTcAddress,
  legacyEquivalents,
  MAX_LINES,
  NAME_MAX,
  providerLinesOf,
  pushLine,
  safeForLog,
  toHostControlUrls,
  URL_MAX,
  validateAddress,
} from '../lib/lines.js';

test('tc 地址识别：大小写敏感、允许尾斜杠', () => {
  assert.equal(isTcAddress('tcabc'), true);
  assert.equal(isTcAddress('tcAbC/'), true, '允许 `/` 结尾');
  assert.equal(isTcAddress('TCabc'), false, '`TC` 不是 tc 地址');
  assert.equal(isTcAddress('http://a'), false);
  assert.equal(isTcAddress(''), false);
  assert.equal(isTcAddress(null), false);
});

test('★ 例外一：tc 地址尾斜杠原样保留，不补 scheme、不改大小写', () => {
  const raw = 'tcAbCdEf/';
  const v = validateAddress(raw);
  assert.equal(v.ok, true);
  assert.equal(v.url, raw, 'tc 地址必须一字不改');
  assert.equal(v.kind, 'tc');

  // 对照组：同样的尾斜杠在 http 地址上必须被剥掉
  assert.equal(validateAddress('http://h:1/').url, 'http://h:1');
});

test('http 地址：剥尾斜杠、保留原串大小写路径', () => {
  assert.equal(validateAddress('http://h:3080/').url, 'http://h:3080');
  assert.equal(validateAddress('http://h:3080///').url, 'http://h:3080');
  assert.equal(validateAddress('  http://h/Path  ').url, 'http://h/Path');
  assert.equal(validateAddress('https://dsh.flab.bid').url, 'https://dsh.flab.bid');
});

test('http 地址：拒绝凭据 / 查询串 / fragment / 非 http scheme', () => {
  assert.equal(validateAddress('http://u:p@h:1').reason, 'has-credentials');
  assert.equal(validateAddress('http://h:1/?a=1').reason, 'has-query');
  assert.equal(validateAddress('http://h:1/#x').reason, 'has-fragment');
  assert.equal(validateAddress('ftp://h:1').reason, 'bad-scheme');
  assert.equal(validateAddress('javascript:alert(1)').reason, 'bad-scheme');
  assert.equal(validateAddress('file:///etc/passwd').reason, 'bad-scheme');
});

test('空值 / 超长 / 非字符串 / 无法解析', () => {
  assert.equal(validateAddress('').reason, 'empty');
  assert.equal(validateAddress('   ').reason, 'empty');
  assert.equal(validateAddress(null).reason, 'not-string');
  assert.equal(validateAddress(123).reason, 'not-string');
  assert.equal(validateAddress(`http://h/${'a'.repeat(URL_MAX)}`).reason, 'too-long');
  assert.equal(validateAddress('not a url at all').reason, 'unparseable');
  assert.equal(validateAddress('::1:8080').reason, 'unparseable', '无方括号多冒号串不猜');
});

test('裸 IPv6 归一为 [v6]:port', () => {
  const v = validateAddress('[::1]:7000');
  assert.equal(v.ok, true);
  assert.equal(v.url, '[::1]:7000');
  assert.equal(v.kind, 'ipv6');

  const v2 = validateAddress('[2001:db8::1]:7000');
  assert.equal(v2.url, '[2001:db8::1]:7000');
});

test('name 截断到 80 字；空名从地址派生', () => {
  const list = [];
  pushLine(list, { url: 'http://h:1', name: 'x'.repeat(200) });
  assert.equal(list[0].name.length, NAME_MAX);

  const list2 = [];
  pushLine(list2, { url: 'http://example.com:8080' });
  assert.equal(list2[0].name, 'example.com');

  const list3 = [];
  pushLine(list3, { url: 'tcabc' });
  assert.equal(list3[0].name, 'P2P');
});

test('transport 只认 tcp，其它一律 http', () => {
  const list = [];
  pushLine(list, { url: 'http://a:1', transport: 'TCP' });
  assert.equal(list[0].transport, 'http', '大写不算');
  pushLine(list, { url: 'http://a:2', transport: 'tcp' });
  assert.equal(list[1].transport, 'tcp');
  pushLine(list, { url: 'http://a:3', transport: 'weird' });
  assert.equal(list[2].transport, 'http');
});

test('去重：同址留第一条；上限 16 条', () => {
  const list = [];
  pushLine(list, { url: 'http://h:1/', name: '第一' });
  pushLine(list, { url: 'http://h:1', name: '第二' });
  assert.equal(list.length, 1, '归一后同址应去重');
  assert.equal(list[0].name, '第一');

  for (let i = 0; i < 30; i += 1) pushLine(list, { url: `http://h:${1000 + i}` });
  assert.equal(list.length, MAX_LINES);
  assert.equal(MAX_LINES, 16);
});

test('providerLinesOf：多来源归一 + Cloudflare 不进清单', () => {
  const { lines, skipped } = providerLinesOf({
    manualLanUrl: 'http://192.168.1.5:3082/',
    manualTcpUrl: '192.168.1.5:7000',
    zeroNewsUrl: 'https://xx.zeronews.cc',
    frpUrl: 'http://frp.example.com:7500',
    jdxbUrl: 'https://jdxb.example.com',
    jdxbTcpUrl: '[::1]:7000',
    tailcatUrl: 'tcZZZ/',
    // 故意混入：Cloudflare 固定域名不该出现在清单里
    cloudflareUrl: 'https://dsh.flab.bid',
  });

  const urls = lines.map((l) => l.url);
  assert.ok(urls.includes('http://192.168.1.5:3082'), '尾斜杠已剥');
  assert.ok(urls.includes('tcZZZ/'), 'tc 尾斜杠保住');
  assert.ok(!urls.includes('https://dsh.flab.bid'), 'Cloudflare 不得进清单（§4.5）');
  assert.ok(urls.includes('192.168.1.5:7000'), '裸 host:port 是合法 TCP 线路');
  assert.deepEqual(skipped, []);

  const tc = lines.find((l) => l.url === 'tcZZZ/');
  assert.equal(tc.transport, 'tcp');
  assert.equal(tc.name, 'P2P');
});

test('providerLinesOf：空输入产出空数组（不是 null）', () => {
  assert.deepEqual(providerLinesOf().lines, []);
  assert.deepEqual(providerLinesOf({}).lines, []);
  assert.deepEqual(providerLinesOf({ manualLanUrl: '' }).lines, []);
  assert.deepEqual(providerLinesOf({ manualLanUrl: '' }).skipped, []);
});

test('providerLinesOf：非法来源进 skipped 并带来源键与原因', () => {
  const { lines, skipped } = providerLinesOf({ frpUrl: 'not a url at all' });
  assert.deepEqual(lines, []);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].source, 'frpUrl');
  assert.equal(skipped[0].reason, 'unparseable');
});

test('★ tc 地址先于 URL_MAX 判定：350 字符不被静默丢弃', () => {
  const long = `tc${'a'.repeat(340)}`;
  assert.equal(long.length, 342);
  assert.equal(validateAddress(long).ok, true);
  assert.equal(providerLinesOf({ tailcatUrl: long }).lines.length, 1);
});

test('★ 带路径的 http 地址不剥尾斜杠，纯 origin 才剥', () => {
  assert.equal(validateAddress('http://h:3080/api/').url, 'http://h:3080/api/');
  assert.equal(validateAddress('http://h:3080/').url, 'http://h:3080');
  assert.equal(validateAddress('https://h/path//').url, 'https://h/path//');
});

test('★ 裸 host:port（TCP）归一且端口合法才收', () => {
  assert.equal(validateAddress('10.2.200.213:5555').url, '10.2.200.213:5555');
  assert.equal(validateAddress('dev-box:7000').url, 'dev-box:7000');
  assert.equal(validateAddress('10.0.0.1:99999').ok, false);
  assert.equal(validateAddress(':5555').ok, false);
});

test('★ 例外二：host-control 不静默丢，tc/tcp 进 skipped 带原因', () => {
  const { lines } = providerLinesOf({
    manualLanUrl: 'http://192.168.1.5:3082',
    manualTcpUrl: 'http://192.168.1.5:7000',
    tailcatUrl: 'tcZZZ/',
  });
  const { urls, skipped } = toHostControlUrls(lines);

  assert.ok(urls.includes('http://192.168.1.5:3082'));
  assert.equal(urls.includes('tcZZZ/'), false);

  const tcSkip = skipped.find((s) => s.url === 'tcZZZ/');
  assert.ok(tcSkip, 'tc 必须出现在 skipped 里，不能凭空消失');
  assert.equal(tcSkip.reason, 'tc-needs-local-bridge');

  const tcpSkip = skipped.find((s) => s.reason === 'tcp-needs-native-forwarder');
  assert.ok(tcpSkip);
});

test('toHostControlUrls：脏输入不抛', () => {
  assert.deepEqual(toHostControlUrls(), { urls: [], skipped: [] });
  assert.deepEqual(toHostControlUrls(null), { urls: [], skipped: [] });
  assert.deepEqual(toHostControlUrls([null, {}, { url: '' }]), { urls: [], skipped: [] });
});

test('legacyEquivalents：http→direct，tcp→tcp', () => {
  const lines = [
    { url: 'http://a:1', name: 'A', transport: 'http' },
    { url: 'tcX', name: 'P2P', transport: 'tcp' },
  ];
  assert.deepEqual(legacyEquivalents(lines), [
    { kind: 'direct', url: 'http://a:1', name: 'A' },
    { kind: 'tcp', url: 'tcX', name: 'P2P' },
  ]);
  assert.deepEqual(legacyEquivalents(), []);
});

test('safeForLog：不泄漏 tc 全文与查询串', () => {
  const tcLong = `tc${'x'.repeat(60)}`;
  assert.equal(safeForLog(tcLong), `tc…(${tcLong.length})`);
  assert.equal(safeForLog('http://h:3080/?token=secret'), 'http://h:3080');
  assert.equal(safeForLog(''), '');
});
