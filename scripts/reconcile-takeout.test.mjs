import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inspectImportedMarkdown,
  inspectSourceHtml,
  normalizeBloggerId,
  parseTakeoutFeed,
  reconcileEntries,
} from './reconcile-takeout.mjs';

const origin = 'https://ghana2022.danquah.dk';
const date = '2022-10-01T10:00:00.000Z';
const importedDate = '2022-10-01T10:00:00.000+00:00';
const feed = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:blogger="http://schemas.google.com/blogger/2018">
  <entry>
    <id>tag:blogger.com,1999:blog-123.post-1</id><title>Story</title>
    <link rel="alternate" href="${origin}/2022/10/story.html" />
    <published>${date}</published><blogger:type>POST</blogger:type><blogger:status>LIVE</blogger:status>
    <content type="html">&lt;p&gt;Hello &lt;strong&gt;world&lt;/strong&gt;.&lt;/p&gt;&lt;p&gt;&lt;a href="/p/animals.html#week01"&gt;Animals&lt;/a&gt;&lt;/p&gt;&lt;h2 id="intro"&gt;Introduction&lt;/h2&gt;&lt;iframe src="https://www.youtube.com/embed/abcdefghijk"&gt;&lt;/iframe&gt;</content>
  </entry>
  <entry>
    <id>tag:blogger.com,1999:blog-123.post-2</id><title>Draft ignored</title>
    <link rel="alternate" href="${origin}/2022/10/draft.html" />
    <published>${date}</published><blogger:type>POST</blogger:type><blogger:status>DRAFT</blogger:status>
    <content type="html">Do not include draft content</content>
  </entry>
  <entry>
    <id>tag:blogger.com,1999:blog-123.post-3</id><title>Comment ignored</title>
    <link rel="alternate" href="${origin}/2022/10/story.html" />
    <published>${date}</published><blogger:type>COMMENT</blogger:type><blogger:status>LIVE</blogger:status>
    <content type="html">Do not include comment content</content>
  </entry>
  <entry>
    <id>tag:blogger.com,1999:blog-123.post-101</id><title>Animals</title>
    <link rel="alternate" href="${origin}/p/animals.html" />
    <published>${date}</published><blogger:type>PAGE</blogger:type><blogger:status>LIVE</blogger:status>
    <content type="html">&lt;h2 id="week01"&gt;Week 1&lt;/h2&gt;</content>
  </entry>
</feed>`;

const storyMarkdown = `+++\ntitle = "Story"\ndate = "${importedDate}"\nurl = "/2022/10/story.html"\n+++\n\nHello **world**.\n\n[Animals](/p/animals.html#week01)\n\n## Introduction {#intro}\n\n{{< youtube id="abcdefghijk" loading="lazy" >}}\n\n<!-- takeout-preserved-comment:start -->\n## Kommentar\n\n> Public comment excluded from body reconciliation.\n<!-- takeout-preserved-comment:end -->\n`;
const animalMarkdown = `+++\ntitle = "Animals"\ndate = "${importedDate}"\nurl = "/p/animals.html"\n+++\n\n## Week 1 {#week01}\n`;

function fixtureInventory() {
  return {
    origin,
    entries: [
      {
        id: 'tag:blogger.com,1999:blog-123.post-1', title: 'Story', date: importedDate,
        url: '/2022/10/story.html', bundle: 'posts/story',
        internalLinks: ['/p/animals.html#week01'], anchors: ['intro'], embeds: [{ youtube: 'abcdefghijk' }],
      },
      {
        // Takeout can use post- for the same numeric page ID that Blogger's public pages feed calls page-.
        id: 'tag:blogger.com,1999:blog-123.page-101', title: 'Animals', date: importedDate,
        url: '/p/animals.html', bundle: 'animals', internalLinks: [], anchors: ['week01'], embeds: [],
      },
    ],
  };
}

test('normalizes Takeout page IDs against imported inventory IDs', () => {
  assert.equal(
    normalizeBloggerId('tag:blogger.com,1999:blog-123.post-101'),
    normalizeBloggerId('tag:blogger.com,1999:blog-123.page-101'),
  );
});

test('parses only live posts and pages, excluding drafts and comments', () => {
  const entries = parseTakeoutFeed(feed);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map(entry => entry.type), ['posts', 'pages']);
  assert.equal(entries[0].html.includes('Do not include'), false);
});

test('uses Takeout filename paths even without alternate URLs', () => {
  const noAlternates = feed.replace(/<link rel="alternate"[^>]+\/>/g, '');
  const withFilename = noAlternates.replace('<title>Story</title>', '<title>Story</title><blogger:filename>/2022/10/source-path.html</blogger:filename>');
  const entries = parseTakeoutFeed(withFilename);
  assert.equal(entries[0].url, '/2022/10/source-path.html');
  assert.throws(() => parseTakeoutFeed(feed.replace('<title>Story</title>', '<title>Story</title><blogger:filename>/2022/10/wrong-path.html</blogger:filename>')), /Conflicting/);
});

test('known local bundle photo links are assets, not article routes', () => {
  const markdown = '+++\ntitle = "Story"\n+++\n\n[Photo](image-01.jpg) [Article](/2022/10/other.html)';
  const inspected = inspectImportedMarkdown(markdown, { url: '/2022/10/story.html', photos: [{ file: 'image-01.jpg' }] }, origin);
  assert.deepEqual(inspected.links, ['/2022/10/other.html']);
});

test('recognizes intentional HTML-to-Markdown formatting changes', () => {
  const source = {
    url: '/2022/10/story.html',
    html: '<p>Hello <strong>world</strong>.</p><h2 id="intro">Introduction</h2><iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>',
  };
  const markdown = `+++\ntitle = "Story"\n+++\n\nHello **world**.\n\n## Introduction {#intro}\n\n{{< youtube id="abcdefghijk" loading="lazy" >}}`;
  assert.deepEqual(inspectSourceHtml(source.html, source, origin), {
    text: 'Hello world. Introduction', links: [], embeds: ['abcdefghijk'], anchors: ['intro'],
  });
  assert.deepEqual(inspectImportedMarkdown(markdown, source, origin), {
    text: 'Hello world. Introduction', links: [], embeds: ['abcdefghijk'], anchors: ['intro'],
  });
});

test('compares live entries, content, metadata, internal links, anchors and YouTube IDs', async () => {
  const sourceEntries = parseTakeoutFeed(feed);
  const inventory = fixtureInventory();
  const contents = new Map([
    ['posts/story/index.md', storyMarkdown],
    ['animals/index.md', animalMarkdown],
  ]);
  const result = await reconcileEntries({
    sourceEntries,
    inventory,
    readContent: async path => {
      if (!contents.has(path)) throw new Error(`Missing fixture ${path}`);
      return contents.get(path);
    },
  });
  assert.equal(result.sourceCount, 2);
  assert.deepEqual(result.sourceTypeCounts, { posts: 1, pages: 1 });
  assert.deepEqual(result.findings, []);
});

test('reports a body-text and embed discrepancy without quoting source text', async () => {
  const sourceEntries = parseTakeoutFeed(feed);
  const inventory = fixtureInventory();
  const changedStory = storyMarkdown
    .replace('Hello **world**.', 'Hello **Ghana**.')
    .replace('abcdefghijk', 'zyxwvutsrq');
  const contents = new Map([
    ['posts/story/index.md', changedStory],
    ['animals/index.md', animalMarkdown],
  ]);
  const result = await reconcileEntries({
    sourceEntries,
    inventory,
    readContent: async path => contents.get(path),
  });
  const finding = result.findings.find(item => item.url === '/2022/10/story.html');
  assert.deepEqual(finding.issues, ['body-text', 'youtube-embeds']);
  assert.equal(JSON.stringify(result).includes('Hello world'), false);
});
