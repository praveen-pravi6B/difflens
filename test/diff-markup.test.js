import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffMarkup } from '../lib/diff-markup.js';

describe('diffMarkup', () => {
  it('reports no diffs when elements are identical', () => {
    const elements = [
      { path: 'main > h1', tag: 'h1', text: '  Hello   World  ', attrs: { class: 'title' } },
      { path: 'main > p', tag: 'p', text: 'Body copy', attrs: {} },
    ];
    const result = diffMarkup({ elements }, { elements });

    assert.deepEqual(result.stats, {
      added: 0,
      removed: 0,
      changed: 0,
      moved: 0,
      compared: 2,
      localElements: 2,
      stagingElements: 2,
    });
    assert.deepEqual(result.added, []);
    assert.deepEqual(result.removed, []);
    assert.deepEqual(result.changed, []);
    assert.deepEqual(result.truncated, { added: false, removed: false, changed: false });
  });

  it('detects added, removed, text-changed, and attribute-changed elements', () => {
    const staging = {
      elements: [
        { path: 'header > h1', tag: 'h1', text: 'Old Title', attrs: { id: 'hero' } },
        { path: 'main > a', tag: 'a', text: 'Docs', attrs: { href: '/v1/docs', target: '_self' } },
        { path: 'footer > span', tag: 'span', text: 'Deprecated notice', attrs: {} },
      ],
    };
    const local = {
      elements: [
        { path: 'header > h1', tag: 'h1', text: 'New Title', attrs: { id: 'hero' } },
        { path: 'main > a', tag: 'a', text: 'Docs', attrs: { href: '/v2/docs', rel: 'noopener' } },
        { path: 'aside > div', tag: 'div', text: 'Brand new banner', attrs: { role: 'status' } },
      ],
    };

    const result = diffMarkup(local, staging);

    assert.equal(result.stats.added, 1);
    assert.equal(result.stats.removed, 1);
    assert.equal(result.stats.changed, 2);
    assert.equal(result.stats.compared, 2);

    assert.deepEqual(result.added, [
      { path: 'aside > div', tag: 'div', text: 'Brand new banner', attrs: { role: 'status' } },
    ]);
    assert.deepEqual(result.removed, [
      { path: 'footer > span', tag: 'span', text: 'Deprecated notice', attrs: {} },
    ]);

    const h1Change = result.changed.find((c) => c.path === 'header > h1');
    assert.deepEqual(h1Change, {
      path: 'header > h1',
      tag: 'h1',
      text: { from: 'Old Title', to: 'New Title' },
      attrs: [],
    });

    const linkChange = result.changed.find((c) => c.path === 'main > a');
    assert.equal(linkChange.text, null);
    assert.deepEqual(
      linkChange.attrs.sort((a, b) => a.name.localeCompare(b.name)),
      [
        { name: 'href', from: '/v1/docs', to: '/v2/docs' },
        { name: 'rel', from: '', to: 'noopener' },
        { name: 'target', from: '_self', to: '' },
      ],
    );
  });

  it('can skip attribute comparisons via compareAttributes: false', () => {
    const staging = { elements: [{ path: 'a', tag: 'a', text: 'Click', attrs: { href: '/old' } }] };
    const local = { elements: [{ path: 'a', tag: 'a', text: 'Click', attrs: { href: '/new' } }] };

    const result = diffMarkup(local, staging, { compareAttributes: false });
    assert.equal(result.stats.changed, 0);
    assert.deepEqual(result.changed, []);
  });

  it('treats different tags at the same path as removed + added', () => {
    const staging = { elements: [{ path: 'main > .cta', tag: 'a', text: 'Go ahead', attrs: {} }] };
    const local = { elements: [{ path: 'main > .cta', tag: 'button', text: 'Go ahead', attrs: {} }] };

    const result = diffMarkup(local, staging);
    assert.equal(result.stats.removed, 1);
    assert.equal(result.stats.added, 1);
    assert.equal(result.stats.changed, 0);
    assert.equal(result.removed[0].tag, 'a');
    assert.equal(result.added[0].tag, 'button');
  });

  it('disambiguates duplicate CSS paths with occurrence suffixes', () => {
    const staging = {
      elements: [
        { path: 'ul > li', tag: 'li', text: 'First item', attrs: {} },
        { path: 'ul > li', tag: 'li', text: 'Second item', attrs: {} },
      ],
    };
    const local = {
      elements: [
        { path: 'ul > li', tag: 'li', text: 'First item', attrs: {} },
        { path: 'ul > li', tag: 'li', text: 'Second item edited', attrs: {} },
      ],
    };

    const result = diffMarkup(local, staging);
    assert.equal(result.stats.changed, 1);
    assert.deepEqual(result.changed[0].text, {
      from: 'Second item',
      to: 'Second item edited',
    });
  });

  it('normalizes same-side origins by default and respects normalizeOrigins: false', () => {
    const staging = {
      finalUrl: 'https://staging.example.com/home',
      elements: [
        {
          path: 'a[href="https://staging.example.com/pricing"]',
          tag: 'a',
          text: 'Visit staging.example.com',
          attrs: { href: 'https://staging.example.com/pricing' },
        },
      ],
    };
    const local = {
      finalUrl: 'http://localhost:3000/home',
      elements: [
        {
          path: 'a[href="http://localhost:3000/pricing"]',
          tag: 'a',
          text: 'Visit localhost:3000',
          attrs: { href: 'http://localhost:3000/pricing' },
        },
      ],
    };

    const normalized = diffMarkup(local, staging);
    assert.equal(normalized.stats.added, 0);
    assert.equal(normalized.stats.removed, 0);
    assert.equal(normalized.stats.changed, 0);
    assert.equal(normalized.stats.compared, 1);

    const raw = diffMarkup(local, staging, { normalizeOrigins: false });
    assert.equal(raw.stats.added, 1);
    assert.equal(raw.stats.removed, 1);
  });

  it('filters moved elements by text (>= 3 chars) or signature (< 3 chars)', () => {
    const staging = {
      elements: [
        { path: 'section:nth-child(1) > p', tag: 'p', text: 'Moved paragraph', attrs: {} },
        { path: 'section:nth-child(1) > img', tag: 'img', text: '', attrs: { src: '/logo.png', alt: 'Logo' } },
      ],
    };
    const local = {
      elements: [
        { path: 'section:nth-child(2) > p', tag: 'p', text: 'Moved paragraph', attrs: {} },
        { path: 'section:nth-child(2) > img', tag: 'img', text: '', attrs: { src: '/logo.png', alt: 'Logo' } },
      ],
    };

    const result = diffMarkup(local, staging);
    assert.equal(result.stats.added, 0);
    assert.equal(result.stats.removed, 0);
    assert.equal(result.stats.moved, 4);
  });

  it('caps added, removed, and changed lists and sets truncation flags', () => {
    const stagingElements = [];
    const localElements = [];

    for (let i = 0; i < 160; i += 1) {
      stagingElements.push({ path: `#rem-${i}`, tag: 'p', text: `Unique removed text ${i}`, attrs: {} });
      localElements.push({ path: `#add-${i}`, tag: 'p', text: `Unique added text ${i}`, attrs: {} });
    }
    for (let i = 0; i < 260; i += 1) {
      stagingElements.push({ path: `#chg-${i}`, tag: 'span', text: `Before ${i}`, attrs: {} });
      localElements.push({ path: `#chg-${i}`, tag: 'span', text: `After ${i}`, attrs: {} });
    }

    const result = diffMarkup({ elements: localElements }, { elements: stagingElements });

    assert.equal(result.stats.added, 160);
    assert.equal(result.stats.removed, 160);
    assert.equal(result.stats.changed, 260);
    assert.equal(result.added.length, 150);
    assert.equal(result.removed.length, 150);
    assert.equal(result.changed.length, 250);
    assert.deepEqual(result.truncated, { added: true, removed: true, changed: true });
  });

  it('truncates long attribute diff values to 400 characters', () => {
    const longA = 'a'.repeat(450);
    const longB = 'b'.repeat(450);
    const result = diffMarkup(
      { elements: [{ path: '#box', tag: 'div', text: '', attrs: { 'data-x': longB } }] },
      { elements: [{ path: '#box', tag: 'div', text: '', attrs: { 'data-x': longA } }] },
    );

    assert.equal(result.changed[0].attrs[0].from.length, 400);
    assert.equal(result.changed[0].attrs[0].to.length, 400);
  });
});

