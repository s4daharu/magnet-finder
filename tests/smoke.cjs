'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function fixture(fetch) {
  const nodes = new Map();
  const makeNode = () => ({
    hidden: true, textContent: '', children: [], classList: {toggle() {}},
    addEventListener() {}, append(...items) {this.children.push(...items);},
    replaceChildren() {this.children = [];},
  });
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, makeNode());
    return nodes.get(id);
  };
  const app = runInNewContext(script + '\n({searchMedia, readMedia, readEpisodes, parseStreams, providerArray, filterReleases, episodeIndex, normalizeQuery, normalizeSaved, defaultFilters})', {
    document: {getElementById: get, createElement: makeNode},
    fetch, setTimeout, clearTimeout, AbortController, URL, URLSearchParams,
  });
  return {app, get};
}

const plain = data => JSON.parse(JSON.stringify(data));

test('rejects all-zero IMDb IDs without a provider request', async () => {
  const {app, get} = fixture(() => assert.fail('unexpected provider request'));
  await app.searchMedia('TT0000000', 'all');
  assert.match(get('searchStatus').textContent, /valid IMDb/);
  assert.equal(get('mediaResults').children.length, 0);
});

test('valid IMDb lookups accept mixed case and ignore a wrong-type 404', async () => {
  const paths = [];
  const {app, get} = fixture(async url => {
    paths.push(new URL(url).pathname);
    return url.includes('/series/')
      ? {status: 404, ok: false}
      : {status: 200, ok: true, json: async () => ({meta: {id:'tt1234567', name:'Fixture'}})};
  });
  await app.searchMedia('TT1234567', 'all');
  assert.deepEqual(paths, ['/meta/movie/tt1234567.json', '/meta/series/tt1234567.json']);
  assert.match(get('searchStatus').textContent, /^1 title found/);
  assert.equal(get('searchRetry').hidden, true);
});

test('ID-only placeholders and mismatched metadata are not titles', () => {
  const {app} = fixture();
  const id = 'tt1234567';
  for (const meta of [{id}, {id, name:id}, {id, name:'Wrong type', type:'series'},
    {id:'tt7654321', name:'Wrong ID'}, {id, imdb_id:'tt7654321', name:'Wrong alias'}]) {
    assert.equal(app.readMedia({meta}, 'movie', id).length, 0);
  }
});

test('catalog deduplication keeps display fields primitive', () => {
  const {app} = fixture();
  const id = 'tt1234567';
  const bogusText = {toString:'not a function'};
  const rows = app.readMedia({metas:[null, {id, name:bogusText, poster:bogusText, year:bogusText},
    {id, name:'Duplicate'}]}, 'movie', null);
  assert.deepEqual(plain(rows), [{id, type:'movie', name:id, poster:'', year:''}]);
});

test('episode choices ignore invalid numbers, sort, and retain a useful title for duplicates', () => {
  const {app} = fixture();
  const rows = [{season:2, episode:1}, {season:0, episode:1, title:'Special'},
    {season:2, episode:1, name:'Named episode'}, {season:-1, episode:2},
    {season:2, episode:Number.MAX_VALUE}];
  assert.deepEqual(plain(app.readEpisodes(rows)), [
    {season:0, episode:1, title:'Special'}, {season:2, episode:1, title:'Named episode'},
  ]);
});

test('malformed lists differ from empty lists; stream rows are normalized and deduplicated', () => {
  const {app} = fixture();
  assert.throws(() => app.providerArray({}), /Unexpected provider response/);
  assert.throws(() => app.readEpisodes('broken'), /Unexpected provider response/);
  assert.equal(app.providerArray([]).length, 0);
  const hash = 'ab'.repeat(20);
  const releases = app.parseStreams([null, {infoHash:'invalid'}, {
    infoHash:hash.toUpperCase(), title:'Fixture 1080p 1 GiB seeders: 12',
    sources:['tracker:udp://example.invalid:1/announce', 'tracker:javascript://invalid'],
  }, {infoHash:hash}]);
  assert.equal(releases.length, 1);
  const release = releases[0];
  assert.equal(release.hash, hash);
  assert.equal(release.sizeBytes, 1024 ** 3);
  assert.equal(release.seeds, 12);
  assert.equal(release.quality, '1080p');
  assert.match(release.magnet, /tr=udp%3A%2F%2Fexample.invalid/);
  assert.doesNotMatch(release.magnet, /javascript/);
});

test('size limits exclude unknown and exact-boundary sizes; sorting keeps unknown values last', () => {
  const {app} = fixture();
  const rows = [
    {quality:'1080p', sizeBytes:null, raw:'unknown'},
    {quality:'1080p', sizeBytes:3e9, raw:'boundary'},
    {quality:'1080p', sizeBytes:2.5e9, raw:'HEVC'},
    {quality:'2160p', sizeBytes:1e9, raw:'wrong quality'},
    {quality:'1080p', sizeBytes:2e9, raw:'AVC'},
  ];
  const matches = app.filterReleases(rows, {quality:'1080p', maxGb:3, text:'hevc'}, 'small');
  assert.deepEqual(plain(matches).map(r => r.raw), ['HEVC']);
  const sorted = app.filterReleases(rows, {quality:'all', maxGb:null, text:''}, 'small');
  assert.deepEqual(plain(sorted).map(r => r.raw), ['wrong quality','AVC','HEVC','boundary','unknown']);
  assert.equal(rows[0].raw, 'unknown');
});

test('episode navigation identifies an exact season and episode without matching another season', () => {
  const {app} = fixture();
  const rows = [{season:1, episode:1}, {season:1, episode:4}, {season:2, episode:1}];
  assert.equal(app.episodeIndex(rows, 2, 1), 2);
  assert.equal(app.episodeIndex(rows, 1, 2), -1);
  assert.equal(app.episodeIndex(rows, 1, 4) + 1, 2);
});

test('IMDb title URLs are normalized only for allowed IMDb hosts', () => {
  const {app} = fixture();
  assert.equal(app.normalizeQuery(' https://www.imdb.com/title/tt1234567/?ref_=x '), 'tt1234567');
  assert.equal(app.normalizeQuery('TT1234567'), 'tt1234567');
  assert.equal(app.normalizeQuery('https://imdb.com.evil.invalid/title/tt1234567/'), 'https://imdb.com.evil.invalid/title/tt1234567/');
  assert.equal(app.normalizeQuery('Some title'), 'Some title');
});
test('saved titles validate type and ID, deduplicate and omit poster data', () => {
  const {app} = fixture();
  const items = [{id:'tt1234567',type:'movie',name:'  Fixture  ',poster:'https://example.invalid/p'},
    {id:'tt1234567',type:'movie',name:'Duplicate'}, {id:'tt0000',type:'movie'}, {id:'tt1234567',type:'bad'}];
  assert.deepEqual(plain(app.normalizeSaved(items)), [{id:'tt1234567',type:'movie',name:'Fixture',year:'',poster:''}]);
  assert.equal(app.normalizeSaved(Array.from({length:120},(_,i)=>({id:'tt'+(i+1),type:'movie'}))).length,100);
});
test('minimum seed count is inclusive and excludes unknown counts only when applied', () => {
  const {app} = fixture();
  const rows = [null,0,3,5,12].map(seeds=>({seeds,quality:'1080p',sizeBytes:1e9,raw:'Fixture'}));
  assert.deepEqual(plain(app.filterReleases(rows,{...app.defaultFilters(),minSeeds:5},'seeds')).map(r=>r.seeds),[12,5]);
  assert.equal(app.filterReleases(rows,{...app.defaultFilters(),minSeeds:0},'provider').length,4);
  assert.equal(app.filterReleases(rows,app.defaultFilters(),'provider').length,5);
});
