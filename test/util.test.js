import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  ROOT,
  PUBLIC_DIR,
  DEMO_DIR,
  ARTIFACT_DIR,
  APP_VERSION,
  sleep,
  ValidationError,
  normalizeUrl,
  parseJsonField,
  normalizeHeaders,
  normalizeCookies,
  normalizeBasicAuth,
  splitUrlCredentials,
  makeId,
  parseIgnoreSelectors,
  clampInt,
  normalizeText,
  truncate,
  escapeHtml,
  formatDuration,
  originOf,
  hostOf,
  canonicalizeOrigins,
  shortError,
} from '../lib/util.js';

describe('constants and helpers', () => {
  it('exposes project directories and app version', () => {
    assert.equal(PUBLIC_DIR, path.join(ROOT, 'public'));
    assert.equal(DEMO_DIR, path.join(ROOT, 'demo'));
    assert.equal(ARTIFACT_DIR, path.join(ROOT, '.artifacts'));
    assert.equal(typeof APP_VERSION, 'string');
    assert.ok(APP_VERSION.length > 0);
  });

  it('sleep resolves asynchronously', async () => {
    const start = Date.now();
    await sleep(15);
    assert.ok(Date.now() - start >= 5);
  });

  it('ValidationError sets status 400 and field', () => {
    const err = new ValidationError('Bad input', 'localUrl');
    assert.ok(err instanceof Error);
    assert.equal(err.name, 'ValidationError');
    assert.equal(err.message, 'Bad input');
    assert.equal(err.field, 'localUrl');
    assert.equal(err.status, 400);
  });

  it('makeId generates timestamped unique IDs', () => {
    const id1 = makeId();
    const id2 = makeId();
    assert.match(id1, /^\d{14}-[a-z0-9]+$/);
    assert.notEqual(id1, id2);
  });
});

describe('normalizeUrl', () => {
  it('prepends http:// when scheme is omitted', () => {
    assert.equal(normalizeUrl('localhost:3000/test'), 'http://localhost:3000/test');
    assert.equal(normalizeUrl('  example.com  '), 'http://example.com/');
  });

  it('preserves http and https URLs', () => {
    assert.equal(normalizeUrl('https://staging.example.com/a?x=1'), 'https://staging.example.com/a?x=1');
    assert.equal(normalizeUrl('HTTP://example.com'), 'http://example.com/');
  });

  it('rejects empty, non-string, malformed, and non-HTTP URLs', () => {
    assert.throws(() => normalizeUrl(''), ValidationError);
    assert.throws(() => normalizeUrl('   '), ValidationError);
    assert.throws(() => normalizeUrl(null), ValidationError);
    assert.throws(() => normalizeUrl(123), ValidationError);
    assert.throws(() => normalizeUrl('not a valid url'), ValidationError);
    assert.throws(() => normalizeUrl('ftp://example.com/file'), ValidationError);
    assert.throws(() => normalizeUrl('file:///etc/passwd'), ValidationError);
    assert.throws(() => normalizeUrl('javascript:alert(1)'), ValidationError);
  });
});

describe('parseJsonField', () => {
  it('returns fallback for undefined, null, and empty string', () => {
    const fallback = { a: 1 };
    assert.equal(parseJsonField(undefined, fallback, 'f'), fallback);
    assert.equal(parseJsonField(null, fallback, 'f'), fallback);
    assert.equal(parseJsonField('', fallback, 'f'), fallback);
  });

  it('returns objects as-is and parses valid JSON strings', () => {
    const obj = { x: 2 };
    assert.equal(parseJsonField(obj, {}, 'f'), obj);
    assert.deepEqual(parseJsonField('{"x":2}', {}, 'f'), { x: 2 });
    assert.deepEqual(parseJsonField('[1,2]', [], 'f'), [1, 2]);
  });

  it('throws ValidationError with field name on invalid JSON', () => {
    assert.throws(
      () => parseJsonField('{bad', {}, 'headers'),
      (err) => err instanceof ValidationError && err.field === 'headers',
    );
  });
});

describe('normalizeHeaders', () => {
  it('normalizes objects and JSON strings and drops nullish values', () => {
    assert.deepEqual(normalizeHeaders(undefined, 'h'), {});
    assert.deepEqual(
      normalizeHeaders('{"X-Num": 42, "X-Drop": null, "Authorization": "Bearer abc"}', 'h'),
      { 'X-Num': '42', Authorization: 'Bearer abc' },
    );
    assert.deepEqual(normalizeHeaders({ 'x-flag': true, 'x-empty': undefined }, 'h'), {
      'x-flag': 'true',
    });
  });

  it('rejects arrays, primitives, and invalid JSON', () => {
    assert.throws(() => normalizeHeaders(['a'], 'h'), ValidationError);
    assert.throws(() => normalizeHeaders('"hello"', 'h'), ValidationError);
    assert.throws(() => normalizeHeaders('null', 'h'), ValidationError);
    assert.throws(() => normalizeHeaders('{', 'h'), ValidationError);
  });
});

describe('normalizeCookies', () => {
  it('returns empty array when omitted and filters invalid cookie entries', () => {
    assert.deepEqual(normalizeCookies('', 'c'), []);
    assert.deepEqual(
      normalizeCookies(
        [
          null,
          'bad',
          { value: 'missing-name' },
          { name: 'missing-value' },
          {
            name: 'sid',
            value: 123,
            domain: 'localhost',
            path: '/',
            httpOnly: true,
            secure: false,
            sameSite: 'Lax',
            extraIgnored: 'nope',
          },
        ],
        'c',
      ),
      [
        {
          name: 'sid',
          value: '123',
          domain: 'localhost',
          path: '/',
          httpOnly: true,
          secure: false,
          sameSite: 'Lax',
        },
      ],
    );
  });

  it('parses JSON string and rejects non-arrays', () => {
    assert.deepEqual(normalizeCookies('[{"name":"a","value":"b"}]', 'c'), [{ name: 'a', value: 'b' }]);
    assert.throws(() => normalizeCookies('{"name":"a"}', 'c'), ValidationError);
  });
});

describe('normalizeBasicAuth & splitUrlCredentials', () => {
  it('normalizes basic auth credentials', () => {
    assert.equal(normalizeBasicAuth(undefined, 'auth'), null);
    assert.equal(normalizeBasicAuth(null, 'auth'), null);
    assert.equal(normalizeBasicAuth('', 'auth'), null);
    assert.equal(normalizeBasicAuth({ username: '  ', password: '' }, 'auth'), null);

    assert.deepEqual(normalizeBasicAuth({ username: ' alice ', password: 'secret' }, 'auth'), {
      username: 'alice',
      password: 'secret',
    });
    assert.deepEqual(normalizeBasicAuth({ username: 'bob' }, 'auth'), {
      username: 'bob',
      password: '',
    });

    assert.throws(() => normalizeBasicAuth('alice:secret', 'auth'), ValidationError);
    assert.throws(() => normalizeBasicAuth([], 'auth'), ValidationError);
    assert.throws(() => normalizeBasicAuth({ username: '  ', password: 'secret' }, 'auth'), ValidationError);
  });

  it('splits embedded credentials from URLs and decodes them', () => {
    assert.deepEqual(splitUrlCredentials('https://example.com/path'), {
      url: 'https://example.com/path',
      credentials: null,
    });
    assert.deepEqual(splitUrlCredentials('https://alice%40co:p%3Ass@example.com/app?x=1'), {
      url: 'https://example.com/app?x=1',
      credentials: { username: 'alice@co', password: 'p:ss' },
    });
  });
});

describe('parseIgnoreSelectors & clampInt', () => {
  it('parses comma/newline separated selectors and arrays', () => {
    assert.deepEqual(parseIgnoreSelectors('.ad, #banner\n .toast , '), ['.ad', '#banner', '.toast']);
    assert.deepEqual(parseIgnoreSelectors(['.a', '', null, 42]), ['.a', '42']);
    assert.deepEqual(parseIgnoreSelectors(null), []);
  });

  it('clamps and rounds integers with fallback', () => {
    const opts = { min: 100, max: 1000, fallback: 500 };
    assert.equal(clampInt(50, opts), 100);
    assert.equal(clampInt(2000, opts), 1000);
    assert.equal(clampInt(250.6, opts), 251);
    assert.equal(clampInt('300', opts), 300);
    assert.equal(clampInt('abc', opts), 500);
    assert.equal(clampInt(undefined, opts), 500);
    assert.equal(clampInt(Infinity, opts), 500);
  });
});

describe('text and HTML helpers', () => {
  it('normalizeText cleans whitespace, nbsp, line endings, and blank lines', () => {
    assert.equal(normalizeText(null), '');
    assert.equal(
      normalizeText('  hello\u00a0\tworld   \r\n\r\n\r\nfoo   bar \r  baz  '),
      'hello world\n\nfoo bar\n baz',
    );
  });

  it('truncate shortens long strings with ellipsis', () => {
    assert.equal(truncate('hello', 5), 'hello');
    assert.equal(truncate('hello world', 5), 'hello…');
    assert.equal(truncate(null, 5), '');
  });

  it('escapeHtml escapes special characters', () => {
    assert.equal(
      escapeHtml(`<a href="x" title='y'>a & b</a>`),
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;a &amp; b&lt;/a&gt;',
    );
    assert.equal(escapeHtml(undefined), '');
  });

  it('formatDuration formats ms, seconds, and non-finite numbers', () => {
    assert.equal(formatDuration(NaN), '—');
    assert.equal(formatDuration(Infinity), '—');
    assert.equal(formatDuration(42.4), '42 ms');
    assert.equal(formatDuration(999), '999 ms');
    assert.equal(formatDuration(1000), '1.0 s');
    assert.equal(formatDuration(2345), '2.3 s');
  });
});

describe('originOf, hostOf, canonicalizeOrigins, shortError', () => {
  it('extracts origin and host safely', () => {
    assert.equal(originOf('https://staging.example.com:8443/path'), 'https://staging.example.com:8443');
    assert.equal(hostOf('https://staging.example.com:8443/path'), 'staging.example.com:8443');
    assert.equal(originOf('not-a-url'), '');
    assert.equal(hostOf('not-a-url'), '');
  });

  it('canonicalizes origins, protocol-relative URLs, and hostnames', () => {
    const input = 'Visit http://localhost:3000/home or //localhost:3000/assets and host localhost:3000';
    assert.equal(
      canonicalizeOrigins(input, 'http://localhost:3000/page'),
      'Visit {{ORIGIN}}/home or {{ORIGIN}}/assets and host {{HOST}}',
    );
    assert.equal(canonicalizeOrigins('unchanged', 'invalid-url'), 'unchanged');
  });

  it('shortError takes first line capped at 500 chars', () => {
    assert.equal(shortError(new Error('first line\nsecond line')), 'first line');
    const longMsg = 'x'.repeat(600);
    assert.equal(shortError(longMsg).length, 500);
  });
});
