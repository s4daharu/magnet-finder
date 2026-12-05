'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function fixture(fetch, initialStorage = {}) {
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
  const app = runInNewContext(script + '\n({searchMedia, readMedia, readEpisodes, parseStreams, providerArray, filterReleases, episodeIndex, normalizeQuery, normalizeSaved, defaultFilters, selectMedia, loadStreams, parseRelease, readSaved, normalizePrefs, parseRoute})', {
    document: {getElementById: get, createElement: makeNode, documentElement:{dataset:{}}},
    localStorage:{getItem:k=>storage.get(k) ?? null,setItem:(k,v)=>storage.set(k,v)},
    matchMedia:()=>({matches:true}), fetch, setTimeout, clearTimeout, AbortController, URL, URLSearchParams,
  });
  return {app, get, storage};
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
