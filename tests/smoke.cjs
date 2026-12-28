'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

// Home shelves and movie synopses are optional extras: answered here unless a test opts in.
function fixture(providerFetch, initialStorage = {}, navigate = false, extras = null) {
  let streamsRequested = false;
  const fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    if (path.startsWith('/stream/')) streamsRequested = true;
    const optional = path.endsWith('/top.json') || (streamsRequested && path.startsWith('/meta/movie/'));
    if (!optional) return providerFetch(url, opts);
    if (extras) return extras(path);
    return {ok:true, status:200, json:async () => ({metas:[]})};
  };
  const storage = new Map(Object.entries(initialStorage));
  const nodes = new Map();
  const makeNode = tag => ({
    tagName: String(tag || '').toUpperCase(), hidden: true, textContent: '', children: [], value:'', attributes:{}, dataset:{}, isConnected:true,
    classList: {toggle() {}}, handlers:{}, addEventListener(name,fn) {this.handlers[name]=fn;},
    append(...items) {this.children.push(...items); if (this.children.length && items[0]?.tagName === 'OPTION' && this.value === '') this.value=String(items[0].value);},
    replaceChildren() {this.children = []; this.value='';}, setAttribute(k,v){this.attributes[k]=v;}, removeAttribute(k){delete this.attributes[k];},
    focus(){this.focused=true;}, scrollIntoView(){}, querySelector(){return this.children[0]?.children[0] || null;},
    showModal(){this.open=true;}, close(){this.open=false;},
  });
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, makeNode());
    return nodes.get(id);
  };
  const location = new URL('https://example.invalid/');
  const history = {state:null, pushState(state, _, url) {this.state=state; location.href=new URL(url,location);},
    replaceState(state, _, url) {this.pushState(state, _, url);}};
  const app = runInNewContext(script + '\n({applyRoute, searchMedia, readMedia, readEpisodes, parseStreams, providerArray, filterReleases, episodeIndex, normalizeQuery, normalizeSaved, defaultFilters, selectMedia, loadStreams, parseRelease, readSaved, normalizePrefs, parseRoute, torrentioBaseUrl, buildMagnet, normalizeProviderOpts, responseCache, sanitizeHandoffUrl, resolveHandoffUrl, markGrabbed, isHashGrabbed, isStreamGrabbed, normalizeRecent, rankMedia, normalizeRecentTitles, normalizeList, readInfo, toggleList, latestAired})', {
    document: {getElementById: get, createElement: makeNode, documentElement:{dataset:{}}},
    localStorage:{getItem:k=>storage.get(k) ?? null,setItem:(k,v)=>storage.set(k,v)},
    matchMedia:()=>({matches:true}), fetch, setTimeout, clearTimeout, AbortController, URL, URLSearchParams,
    ...(navigate ? {location,history,window:{addEventListener(){}}} : {}),
  });
  return {app, get, storage, location};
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

const response = data => ({ok:true,status:200,json:async()=>data});
const item = {id:'tt1234567',name:'Fixture',type:'movie',year:'2020',poster:''};
test('empty or unsupported URL searches do not disclose input to a provider', async () => {
  const {app,get} = fixture(()=>assert.fail('unexpected provider request'));
  await app.searchMedia('   ','all');
  assert.match(get('searchStatus').textContent,/Enter a title/);
  await app.searchMedia('https://imdb.com.evil.invalid/title/tt1234567/','all');
  assert.match(get('searchStatus').textContent,/IMDb title link/);
  assert.equal(app.normalizeQuery('www.imdb.com/title/tt1234567/'),'tt1234567');
});
test('refresh remains available after empty results and a successful refresh renders releases', async () => {
  let calls=0;
  const {app,get} = fixture(async()=>response({streams:++calls===1?[]:[{infoHash:'ab'.repeat(20),title:'Fixture'}]}));
  await app.selectMedia(item);
  assert.equal(get('refreshTools').hidden,false);
  assert.equal(get('resultsTools').hidden,true);
  assert.equal(get('refreshReleases').attributes['aria-disabled'],'false');
  await get('refreshReleases').onclick();
  assert.equal(calls,2);
  assert.equal(get('resultsTools').hidden,false);
  assert.equal(get('torrentResults').children.length,1);
});
test('a superseded search is aborted and cannot overwrite newer results', async () => {
  let oldSignal,finish;
  const {app,get} = fixture(async(url,{signal})=>{
    if(url.includes('old')) {oldSignal=signal;return new Promise(resolve=>{finish=resolve;});}
    return response({metas:[{id:'tt1234567',name:'New'}]});
  });
  const first=app.searchMedia('old','movie');
  await app.searchMedia('new','movie');
  assert.equal(oldSignal.aborted,true);
  finish(response({metas:[]}));
  await first;
  assert.match(get('searchStatus').textContent,/1 title found/);
});
test('leaving a title aborts its pending stream request and clears refresh state', async()=>{
  let signal,finish;
  const {app,get}=fixture(async(url,opts)=>{signal=opts.signal;return new Promise(resolve=>{finish=resolve;});});
  const pending=app.selectMedia(item);
  get('changeTitle').onclick();
  assert.equal(signal.aborted,true);
  finish(response({streams:[{infoHash:'ab'.repeat(20)}]}));
  await pending;
  assert.equal(get('refreshTools').hidden,true);
  assert.equal(get('resultsTools').hidden,true);
});
test('mismatched series metadata fails without requesting unrelated streams',async()=>{
  let calls=0;
  const {app,get}=fixture(async()=>{calls++;return response({meta:{id:'tt9999999',videos:[{season:1,episode:1}]}});});
  await app.selectMedia({...item,type:'series'});
  assert.equal(calls,1);
  assert.equal(get('lookupRetry').hidden,false);
  assert.match(get('lookupStatus').textContent,/Unexpected provider response/);
});
test('saved title toggles persist and removal preserves search status',async()=>{
  const {app,get,storage}=fixture(async()=>response({streams:[]}));
  await app.selectMedia(item);
  get('saveTitle').onclick();
  assert.equal(app.readSaved().length,1);
  assert.equal(get('saveTitle').attributes['aria-pressed'],'true');
  get('changeTitle').onclick();
  get('searchStatus').textContent='2 titles found.';
  get('savedList').children[0].children[1].onclick();
  assert.equal(get('searchStatus').textContent,'2 titles found.');
  assert.equal(app.readSaved().length,0);
  assert.equal(storage.get('magnet-finder.saved.v1'),'[]');
});
test('grouped sizes parse accurately and malformed fractional seed counts stay unknown',()=>{
  const {app}=fixture();
  const r=app.parseRelease({infoHash:'ab'.repeat(20),title:'Fixture 1,024 MB seeders: 1,234',sources:['tracker:udp://example.invalid:1/announce','tracker:udp://example.invalid:1/announce']});
  assert.equal(r.sizeBytes,1024e6);
  assert.equal(r.seeds,1234);
  assert.equal((r.magnet.match(/&tr=/g)||[]).length,1);
  assert.equal(app.parseRelease({infoHash:'ab'.repeat(20),title:'Fixture seeders: 12.5'}).seeds,null);
});
test('every referenced DOM ID exists and all HTML IDs are unique',()=>{
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  for (const match of script.matchAll(/\$\('([^']+)'\)/g)) assert.equal(ids.includes(match[1]),true);
});
test('best match ranks quality, seeds and tags, and buries cam releases',()=>{
  const {app}=fixture();
  const mk=title=>app.parseRelease({infoHash:'ab'.repeat(20),title});
  const rows=[mk('Cam 1080p HDCAM seeders: 900'),mk('Plain 720p seeders: 500'),mk('Good 1080p WEB-DL x265 seeders: 200')];
  assert.deepEqual(plain(rows.map(r=>r.tags)),[['CAM/TS'],[],['WEB-DL','HEVC']]);
  assert.deepEqual(plain(app.filterReleases(rows,app.defaultFilters(),'best')).map(r=>r.name),['Good 1080p WEB-DL x265 seeders: 200','Plain 720p seeders: 500','Cam 1080p HDCAM seeders: 900']);
});
test('saved defaults are validated field by field',()=>{
  const {app}=fixture();
  assert.deepEqual(plain(app.normalizePrefs({filters:{quality:'1080p',maxGb:3,minSeeds:5,text:' HEVC '},sort:'best'})),{filters:{quality:'1080p',maxGb:3,minSeeds:5,text:'HEVC'},sort:'best'});
  assert.deepEqual(plain(app.normalizePrefs({filters:{quality:'8k',maxGb:-1,minSeeds:1.5,text:7},sort:'x'})),{filters:plain(app.defaultFilters()),sort:'provider'});
  assert.equal(app.normalizePrefs(null).sort,'provider');
});

test('deep links accept exact title and episode identities only',()=>{
  const {app}=fixture();
  assert.deepEqual(plain(app.parseRoute('#/s/all/a%2Fb')), {kind:'s',type:'all',value:'a/b',want:null});
  assert.deepEqual(plain(app.parseRoute('#/t/series/tt1234567/0/2')), {
    kind:'t',type:'series',value:'tt1234567',want:{season:0,episode:2},
  });
  for (const hash of ['#/t/all/tt1234567','#/t/movie/tt1234567/1/2',
    '#/t/series/tt1234567/1/999999999999999999','#/t/movie/%FF','#/t/movie/tt0000000',
    '#/s/all/test/1/2','#/s/all/'+'a'.repeat(201)]) {
    assert.equal(app.parseRoute(hash), null, hash);
  }
});

test('an unlisted deep-linked episode does not look up a different episode',async()=>{
  const calls=[];
  const {app,get}=fixture(async url=>{
    calls.push(url);
    return response({meta:{id:'tt1234567',type:'series',videos:[{season:1,episode:1}]}});
  });
  await app.selectMedia({id:'tt1234567',name:'Fixture',type:'series'},null,{season:8,episode:3});
  assert.equal(calls.length,1);
  assert.equal(get('episode').value,'');
  assert.match(get('lookupStatus').textContent,/Episode not found/);
});

test('Back restores incomplete-provider search results and the search retry action', async () => {
  let seriesSearches = 0;
  const {app,get,location} = fixture(async url => {
    if (url.includes('/catalog/movie/')) return response({metas:[item]});
    if (url.includes('/catalog/series/')) {
      seriesSearches++;
      return {ok:false,status:503};
    }
    return response({streams:[]});
  }, {}, true);
  await app.searchMedia('fixture','all');
  const search = location.hash;
  await get('mediaResults').children[0].onclick();
  get('query').value = 'a different draft';
  get('type').value = 'movie';
  get('filterDialog').showModal();
  location.hash = search;
  await app.applyRoute();
  assert.equal(get('filterDialog').open,false);
  assert.equal(get('query').value,'fixture');
  assert.equal(get('type').value,'all');
  assert.match(get('searchStatus').textContent,/Some searches failed/);
  assert.equal(get('searchRetry').textContent,'Retry search');
  assert.equal(get('searchRetry').hidden,false);
  assert.equal(seriesSearches,1);
});

test('the landing route clears prior results and Forward restores the search', async () => {
  const {app,get,location} = fixture(async () => response({metas:[item]}), {}, true);
  await app.searchMedia('fixture','movie');
  const hash = location.hash;
  location.hash = '';
  await app.applyRoute();
  assert.equal(get('query').value,'');
  assert.equal(get('mediaResults').children.length,0);
  location.hash = hash;
  await app.applyRoute();
  assert.equal(get('mediaResults').children.length,1);
});

test('linked episodes share one series metadata fetch and same-title navigation retains sort', async () => {
  const calls = [];
  const {app,get,location} = fixture(async url => {
    const path = new URL(url).pathname;
    calls.push(path);
    return response(path.startsWith('/meta') ? {meta:{...item,type:'series',
      videos:[{season:1,episode:1},{season:2,episode:3}]}} : {streams:[{infoHash:'ab'.repeat(20)}]});
  }, {}, true);
  location.hash = '#/t/series/tt1234567/2/3';
  await app.applyRoute();
  get('sort').value = 'best';
  location.hash = '#/t/series/tt1234567/1/1';
  await app.applyRoute();
  assert.equal(get('sort').value,'best');
  location.hash = '#/t/series/tt1234567/8/3';
  await app.applyRoute();
  assert.deepEqual(calls,[
    '/meta/series/tt1234567.json','/stream/series/tt1234567:2:3.json','/stream/series/tt1234567:1:1.json',
  ]);
  assert.equal(get('torrentResults').children.length,0);
  assert.equal(get('refreshTools').hidden,true);
  assert.match(get('lookupStatus').textContent,/Episode not found/);
});

test('saving a default honors native form validation even when invalid numeric text reads as blank', () => {
  const {get,storage} = fixture();
  get('filterForm').reportValidity = () => false;
  get('quality').value = 'all';
  get('saveDefaults').onclick();
  assert.equal(storage.has('magnet-finder.defaults.v1'),false);
});

test('search completion does not overwrite a draft typed during the request', async () => {
  let finish;
  const {app,get} = fixture(() => new Promise(resolve => {finish=resolve;}));
  const pending = app.searchMedia('fixture','movie');
  get('query').value = 'unsubmitted draft';
  get('type').value = 'series';
  finish(response({metas:[item]}));
  await pending;
  assert.equal(get('query').value,'unsubmitted draft');
  assert.equal(get('type').value,'series');
  assert.equal(get('mediaResults').children.length,1);
});

test('detects season packs and complete series packs and uses pack title instead of episode filename', () => {
  const {app} = fixture();
  const h = n => n.repeat(40);
  const ep = app.parseRelease({
    infoHash: h('1'),
    title: 'Show.S01E01.1080p.WEB-DL\n👤 50 💾 1.5 GB',
    behaviorHints: {filename: 'Show.S01E01.1080p.WEB-DL.mkv'},
  });
  const season = app.parseRelease({
    infoHash: h('2'),
    title: 'Show.S01.1080p.BluRay.x265\nShow.S01E01.mkv\n👤 80 💾 24 GB',
    behaviorHints: {filename: 'Show.S01E01.mkv'},
    fileIdx: 0,
  });
  const series = app.parseRelease({
    infoHash: h('3'),
    title: 'Show.S01-S05.COMPLETE.1080p.BluRay\nSeason 1/Show.S01E01.mkv\n👤 120 💾 110 GB',
    behaviorHints: {filename: 'Show.S01E01.mkv'},
    fileIdx: 0,
  });
  assert.equal(ep.packScope, 'episode');
  assert.equal(ep.name, 'Show.S01E01.1080p.WEB-DL.mkv');
  assert.equal(season.packScope, 'season');
  assert.equal(season.name, 'Show.S01.1080p.BluRay.x265');
  assert.equal(series.packScope, 'series');
  assert.equal(series.name, 'Show.S01-S05.COMPLETE.1080p.BluRay');
  assert.equal(app.filterReleases([ep, season, series], app.defaultFilters(), 'provider', 'episode').length, 3);
  assert.deepEqual(plain(app.filterReleases([ep, season, series], app.defaultFilters(), 'provider', 'season')).map(r => r.packScope), ['season']);
  assert.deepEqual(plain(app.filterReleases([ep, season, series], app.defaultFilters(), 'provider', 'series')).map(r => r.packScope), ['series']);
});

test('deep links support season pack and complete series scopes for series only', () => {
  const {app} = fixture();
  assert.deepEqual(plain(app.parseRoute('#/t/series/tt1234567/season/2')), {
    kind: 't', type: 'series', value: 'tt1234567', want: {scope: 'season', season: 2},
  });
  assert.deepEqual(plain(app.parseRoute('#/t/series/tt1234567/complete')), {
    kind: 't', type: 'series', value: 'tt1234567', want: {scope: 'series'},
  });
  assert.equal(app.parseRoute('#/t/movie/tt1234567/complete'), null);
  assert.equal(app.parseRoute('#/t/movie/tt1234567/season/1'), null);
});

test('switching between episode, season pack, and full series reuses anchor stream without redundant fetches', async () => {
  const calls = [];
  const streams = [
    {infoHash: '1'.repeat(40), title: 'Show.S01E01.1080p\n👤 40 💾 1.2 GB'},
    {infoHash: '2'.repeat(40), title: 'Show.S01.1080p.BluRay\nShow.S01E01.mkv\n👤 90 💾 20 GB', fileIdx: 0},
    {infoHash: '3'.repeat(40), title: 'Show.Complete.Series.S01-S03.1080p\nShow.S01E01.mkv\n👤 60 💾 60 GB', fileIdx: 0},
  ];
  const {app, get, location} = fixture(async url => {
    const path = new URL(url).pathname;
    calls.push(path);
    return response(path.startsWith('/meta')
      ? {meta: {...item, type: 'series', videos: [{season: 1, episode: 1}, {season: 2, episode: 1}]}}
      : {streams});
  }, {}, true);
  await app.selectMedia({...item, type: 'series'});
  assert.equal(get('torrentResults').children.length, 3);
  await get('scopeSeason').onclick();
  assert.equal(location.hash, '#/t/series/tt1234567/season/1');
  assert.equal(get('episodeField').hidden, true);
  assert.equal(get('torrentResults').children.length, 1);
  await get('scopeSeries').onclick();
  assert.equal(location.hash, '#/t/series/tt1234567/complete');
  assert.equal(get('episodePickers').hidden, true);
  assert.equal(get('torrentResults').children.length, 1);
  assert.deepEqual(calls, ['/meta/series/tt1234567.json', '/stream/series/tt1234567:1:1.json']);
});

test('parses audio/video/language tags and filters by structured language', () => {
  const {app} = fixture();
  const h = n => n.repeat(40);
  const r1 = app.parseRelease({infoHash: h('a'), title: 'Movie.2025.2160p.WEB-DL.DDP5.1.Atmos.AV1.Multi.🇮🇳.Hindi.mkv\n👤 95 💾 8.2 GB'});
  const r2 = app.parseRelease({infoHash: h('b'), title: 'Movie.2025.1080p.BluRay.TrueHD.English.mkv\n👤 40 💾 12 GB'});
  assert.equal(r1.tags.includes('Atmos'), true);
  assert.equal(r1.tags.includes('AV1'), true);
  assert.equal(r1.tags.includes('DDP5.1'), true);
  assert.equal(r1.languages.includes('Hindi'), true);
  assert.equal(r1.languages.includes('Multi'), true);
  assert.equal(r2.tags.includes('TrueHD'), true);
  assert.equal(r2.languages.includes('English'), true);
  const hindiOnly = app.filterReleases([r1, r2], {...app.defaultFilters(), lang: 'Hindi'}, 'provider');
  assert.equal(hindiOnly.length, 1);
  assert.equal(hindiOnly[0].hash, h('a'));
});

test('in-memory cache serves repeat episode lookups and refresh bypasses cache', async () => {
  let streamCalls = 0;
  const {app, get} = fixture(async url => {
    const path = new URL(url).pathname;
    if (path.startsWith('/meta')) return response({meta: {...item, type: 'series', videos: [{season: 1, episode: 1}, {season: 1, episode: 2}]}});
    streamCalls++;
    return response({streams: [{infoHash: String(streamCalls).repeat(40), title: 'Ep 1080p'}]});
  });
  await app.selectMedia({...item, type: 'series'});
  assert.equal(streamCalls, 1);
  await get('nextEpisode').onclick();
  assert.equal(streamCalls, 2);
  await get('previousEpisode').onclick();
  assert.equal(streamCalls, 2);
  await get('refreshReleases').onclick();
  assert.equal(streamCalls, 3);
});

test('readEpisodes preserves air dates and flags unreleased episodes', () => {
  const {app} = fixture();
  const rows = app.readEpisodes([
    {season: 1, episode: 1, title: 'Pilot', released: '2020-05-01T00:00:00.000Z'},
    {season: 1, episode: 2, title: 'Future Ep', released: '2099-12-31T00:00:00.000Z'},
  ]);
  assert.equal(rows[0].released, '2020-05-01');
  assert.equal(rows[0].unreleased, false);
  assert.equal(rows[1].released, '2099-12-31');
  assert.equal(rows[1].unreleased, true);
});

test('provider options configure Torrentio path and optional fallback trackers', () => {
  const {app, get} = fixture();
  assert.equal(app.torrentioBaseUrl(), 'https://torrentio.strem.fun');
  get('optExcludeCam').checked = true;
  get('optExtraTrackers').checked = true;
  get('optPriorityLang').value = 'hindi';
  get('quality').value = 'all';
  get('languageFilter').value = 'all';
  get('maxSize').value = '';
  get('minSeeds').value = '';
  get('releaseFilter').value = '';
  get('filterForm').handlers.submit({preventDefault() {}});
  assert.equal(app.torrentioBaseUrl(), 'https://torrentio.strem.fun/language=hindi|qualityfilter=cam,scr');
  const magnet = app.buildMagnet('a'.repeat(40), 'Fixture', []);
  assert.match(magnet, /tracker\.opentrackr\.org/);
});

test('double-episode releases stay episode scope while 3+ episode ranges classify as season packs', () => {
  const {app} = fixture();
  const h = n => n.repeat(40);
  const doubleEp = app.parseRelease({infoHash: h('c'), title: 'Show.S01E01-E02.1080p.WEB-DL\n👤 30 💾 2.8 GB'});
  const seasonRange = app.parseRelease({infoHash: h('d'), title: 'Show.S01E01-E08.1080p.WEB-DL\n👤 50 💾 14 GB'});
  assert.equal(doubleEp.packScope, 'episode');
  assert.equal(seasonRange.packScope, 'season');
});

test('custom hand-off URLs allow http/https templates and reject unsafe schemes', () => {
  const {app} = fixture();
  assert.equal(app.sanitizeHandoffUrl('javascript:alert(1)'), '');
  assert.equal(app.sanitizeHandoffUrl('https://real-debrid.com/torrents'), 'https://real-debrid.com/torrents');
  const resolved = app.resolveHandoffUrl('https://box.example/add?m={magnet}&h={hash}', 'magnet:?xt=urn:btih:abc', 'a'.repeat(40));
  assert.match(resolved, /^https:\/\/box\.example\/add\?m=magnet%3A/);
  assert.match(resolved, new RegExp('&h=' + 'a'.repeat(40) + '$'));
});

test('deep scan merges and deduplicates season packs from additional anchor episodes', async () => {
  const calls = [];
  const {app, get} = fixture(async url => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path.startsWith('/meta')) {
      return response({meta: {...item, type: 'series', videos: [{season: 1, episode: 1}, {season: 1, episode: 2}, {season: 1, episode: 3}]}});
    }
    if (path.endsWith(':1:1.json')) return response({streams: [{infoHash: '1'.repeat(40), title: 'Show.S01E01.1080p'}]});
    if (path.endsWith(':1:2.json')) return response({streams: [{infoHash: '2'.repeat(40), title: 'Show.S01.1080p.BluRay\nShow.S01E02.mkv', fileIdx: 1}]});
    return response({streams: [{infoHash: '2'.repeat(40), title: 'Show.S01.1080p.BluRay\nShow.S01E03.mkv', fileIdx: 2}]});
  });
  await app.selectMedia({...item, type: 'series'});
  await get('scopeSeason').onclick();
  assert.equal(get('torrentResults').children.length, 0);
  assert.equal(get('deepScanPacks').hidden, false);
  await get('deepScanPacks').onclick();
  assert.equal(get('torrentResults').children.length, 1);
  assert.deepEqual(calls, ['/meta/series/tt1234567.json', '/stream/series/tt1234567:1:1.json', '/stream/series/tt1234567:1:2.json', '/stream/series/tt1234567:1:3.json']);
});

test('grabbed markers persist per hash and stream and clear for the active title', async () => {
  const {app, get} = fixture(async () => response({streams: [{infoHash: 'a'.repeat(40), title: 'Fixture 1080p'}]}));
  await app.selectMedia(item);
  app.markGrabbed('a'.repeat(40), item.id);
  assert.equal(app.isHashGrabbed('a'.repeat(40)), true);
  assert.equal(app.isStreamGrabbed(item.id), true);
  assert.equal(get('clearGrabbed').hidden, false);
  get('clearGrabbed').onclick();
  assert.equal(app.isHashGrabbed('a'.repeat(40)), false);
  assert.equal(app.isStreamGrabbed(item.id), false);
});

test('recent searches deduplicate case-insensitively and cap at 8 entries', () => {
  const {app} = fixture();
  const rows = [
    {q: '  Dune  ', type: 'movie'},
    {q: 'dune', type: 'movie'},
    ...Array.from({length: 10}, (_, i) => ({q: 'Title ' + i, type: 'all'})),
  ];
  const out = app.normalizeRecent(rows);
  assert.equal(out.length, 8);
  assert.equal(out[0].q, 'Dune');
});

test('release text filter ANDs words, keeps quoted phrases and excludes with a minus', () => {
  const {app} = fixture();
  const rows = ['Film HEVC Atmos','Film HEVC HDR','Film WEB DL','Film DL WEB'].map(raw => ({raw, quality:'1080p'}));
  const match = text => plain(app.filterReleases(rows, {...app.defaultFilters(), text}, 'provider')).map(r => r.raw);
  assert.deepEqual(match('atmos hevc'), ['Film HEVC Atmos']);
  assert.deepEqual(match('HEVC -hdr'), ['Film HEVC Atmos']);
  assert.deepEqual(match('"web dl"'), ['Film WEB DL']);
  assert.equal(match(' - ').length, 4);
});

test('search ranking puts exact names first and alternates movies with shows', () => {
  const {app} = fixture();
  const row = (type, name) => ({id:'tt1', type, name});
  const ranked = app.rankMedia([row('movie','The Dark One'), row('movie','Dark Matter'), row('series','Darkest'), row('series','DARK!')], 'dark');
  assert.deepEqual(plain(ranked).map(r => r.name), ['DARK!','Dark Matter','The Dark One','Darkest']);
});

test('recently opened titles validate, deduplicate, cap and remember the last episode', async () => {
  const {app, get, storage} = fixture(async url => response(url.includes('/meta/')
    ? {meta:{videos:[{season:1,episode:1},{season:1,episode:2}]}} : {streams:[]}));
  assert.deepEqual(plain(app.normalizeRecentTitles([
    {...item, want:{season:1,episode:1}}, item, {id:'bad',type:'movie'}, {...item,type:'series',want:{season:-1,episode:2}},
  ])).map(r => [r.type, r.want]), [['movie',null],['series',null]]);
  assert.equal(app.normalizeRecentTitles(Array.from({length:30},(_,i)=>({id:'tt'+(i+1),type:'movie'}))).length, 12);
  await app.selectMedia({...item, type:'series'});
  await get('nextEpisode').onclick();
  const stored = JSON.parse(storage.get('magnet-finder.titles.v1'));
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].want, {season:1,episode:2});
});

test('grab list accepts only magnets matching their hash, and toggles and persists', async () => {
  const hash = 'ab'.repeat(20);
  const {app, get, storage} = fixture(async () => response({streams:[{infoHash:hash,title:'Fixture'}]}));
  const good = {hash, name:'Fixture', magnet:'magnet:?xt=urn:btih:' + hash + '&dn=x'};
  assert.equal(app.normalizeList([good, good]).length, 1);
  assert.equal(app.normalizeList([{...good, magnet:'https://example.invalid/'}, {...good, magnet:good.magnet + '\nx'},
    {...good, hash:'cd'.repeat(20)}]).length, 0);
  await app.selectMedia(item);
  const release = app.parseRelease({infoHash:hash,title:'Fixture'});
  app.toggleList(release);
  assert.equal(JSON.parse(storage.get('magnet-finder.list.v1'))[0].stream, 'tt1234567');
  assert.equal(get('openList').hidden, false);
  app.toggleList(release);
  assert.equal(get('openList').hidden, true);
});

test('title info keeps only well-formed ratings and trailer IDs', () => {
  const {app} = fixture();
  const info = app.readInfo({imdbRating:'8.0', trailers:[{source:'"><script>'},{source:'w0HgHet0sxg'}], genres:['A',{},'B'], description:' Plot '});
  assert.deepEqual([info.rating, info.trailer, plain(info.genres), info.plot], ['8.0','w0HgHet0sxg',['A','B'],'Plot']);
  assert.equal(app.readInfo({imdbRating:'99'}).rating, '');
  assert.equal(app.readInfo(null), null);
});

test('a failed synopsis request leaves releases untouched', async () => {
  const {app, get} = fixture(async () => response({streams:[{infoHash:'ab'.repeat(20),title:'Fixture'}]}), {}, false,
    async () => { throw new TypeError('offline'); });
  await app.selectMedia(item);
  assert.equal(get('torrentResults').children.length, 1);
  assert.equal(get('lookupStatus').textContent, '');
  assert.equal(get('titleInfo').hidden, true);
});

test('home shelves appear on the landing route only and stay hidden on failure', async () => {
  const {app, get, location} = fixture(async () => response({metas:[item]}), {}, true,
    async path => path.includes('/movie/') ? response({metas:[item]}) : {ok:false, status:503});
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(get('popularSection').hidden, false);
  assert.equal(get('popularMovies').hidden, false);
  assert.equal(get('popularSeries').hidden, true);
  await app.searchMedia('fixture', 'movie');
  assert.equal(get('popularSection').hidden, true);
  location.hash = '';
  await app.applyRoute();
  assert.equal(get('popularSection').hidden, false);
});

test('latest aired skips specials and unreleased episodes', async () => {
  const {app} = fixture(async url => response(url.includes('/meta/') ? {meta:{videos:[
    {season:0,episode:1,released:'2024-01-01'}, {season:1,episode:1,released:'2020-01-01'},
    {season:1,episode:2,released:'2020-01-08'}, {season:2,episode:1,released:'2999-01-01'}]}} : {streams:[]}));
  await app.selectMedia({...item, type:'series'});
  const latest = app.latestAired();
  assert.deepEqual([latest.season, latest.episode], [1,2]);
});

test('the release search box filters live, keeps other filters and clears on a new title', async () => {
  const {app, get} = fixture(async () => response({streams:[
    {infoHash:'1'.repeat(40),title:'Film 1080p HEVC'}, {infoHash:'2'.repeat(40),title:'Film 1080p AVC'}, {infoHash:'3'.repeat(40),title:'Film 720p HEVC'}]}));
  await app.selectMedia(item);
  const type = text => { get('resultSearch').value = text; get('resultSearch').handlers.input(); };
  type('hevc ');
  assert.equal(get('torrentResults').children.length, 2);
  get('qualityFacets').children[0].onclick();
  assert.equal(get('torrentResults').children.length, 1);
  type('nothing-like-this');
  assert.match(get('torrentStatus').textContent, /No matching releases/);
  type('');
  assert.equal(get('torrentResults').children.length, 2);
  type('avc');
  await app.selectMedia({...item, id:'tt7654321'});
  assert.equal(get('resultSearch').value, '');
  assert.equal(get('torrentResults').children.length, 3);
});
