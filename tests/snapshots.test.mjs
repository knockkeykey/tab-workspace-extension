import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const { outputFiles } = await build({ stdin: { contents: `
import * as snapshots from './snapshots';
import { createInitialState } from './storage';
globalThis.api={...snapshots,initial:createInitialState};`,
  resolveDir: fileURLToPath(new URL('../src/shared/', import.meta.url)), loader:'ts' },
  bundle:true,write:false,format:'iife',platform:'node' });
const context = vm.createContext({ console });vm.runInContext(outputFiles[0].text,context);
const api=context.api, copy=x=>JSON.parse(JSON.stringify(x));
function storage() {
  const data={};let fail=false;
  return {data,set fail(value){fail=value;},get:async key=>copy({[key]:data[key]}),
    set:async values=>{if(fail)throw new Error('QUOTA_BYTES');Object.assign(data,copy(values));}};
}
function fixture() {
  const s=api.initial();s.settings.deepseekApiKey='secret-for-test';
  s.workspaces=[{id:'ws',name:'工作',color:'red',chromeGroupId:7,windowId:1,todos:[{id:'todo',title:'待办'}],dividers:[{id:'line',label:'分类'}],rootOrder:[{kind:'divider',id:'line'},{kind:'tab',tabId:1}]}];
  s.tabs={1:{tabId:1,workspaceId:'ws',windowId:1,url:'https://example.test/',title:'接口文档',parentTabId:null,order:1,lastAccessed:1,active:true,discarded:false}};
  return s;
}
test('snapshot is detached, includes pending layouts, and excludes credentials and volatile state',async()=>{
 const db=storage(),repo=new api.SnapshotStore(db),s=fixture();
 s.workspaces[0].recoveryTabs=[{...s.tabs[1],tabId:-1,title:'待恢复',url:'https://pending.test/'}];
 const summary=await repo.capture(s,'manual','手动',Date.now());s.tabs[1].title='已修改';
 const snap=await repo.get(summary.id);
 assert.equal(snap.data.tabs[1].title,'接口文档');assert.equal(summary.tabCount,2);
 assert.equal(snap.data.workspaces[0].recoveryTabs[0].title,'待恢复');
 assert.equal(JSON.stringify(snap).includes('secret-for-test'),false);
 assert.equal('lastAccessed' in snap.data.tabs[1],false);
 assert.equal(snap.data.tabs[1].active,false);
});
test('scheduled captures skip unchanged data and browser status changes, manual captures always create a point',async()=>{
 const db=storage(),repo=new api.SnapshotStore(db),s=fixture(),now=Date.now();
 await repo.capture(s,'scheduled','定时',now);s.tabs[1].active=false;s.tabs[1].discarded=true;s.tabs[1].lastAccessed=222;s.tabs[1].muted=true;s.tabs[1].mutedByExtension=true;
 await repo.capture(s,'scheduled','定时',now+1000);assert.equal((await repo.list()).snapshots.length,1);
 s.workspaces[0].dividers[0].label='新分类';await repo.capture(s,'scheduled','定时',now+2000);
 assert.equal((await repo.list()).snapshots.length,2);
 await repo.capture(s,'manual','手动',now+3000);assert.equal((await repo.list()).snapshots.length,3);
});
test('quota/write failure keeps all previous snapshots, reports failure, and a retry succeeds',async()=>{
 const db=storage(),repo=new api.SnapshotStore(db),s=fixture();await repo.capture(s,'manual','原始');
 const before=copy(db.data);db.fail=true;s.tabs[1].title='变化';
 await assert.rejects(repo.capture(s,'manual','失败'),/QUOTA_BYTES/);
 assert.deepEqual(db.data,before);assert.match((await repo.list()).error,/保存失败/);
 db.fail=false;await repo.capture(s,'manual','重试');assert.equal((await repo.list()).error,null);
 assert.equal((await repo.list()).snapshots.length,2);
});
test('quota budget reserves room for live data and refuses oversized snapshots without deleting history',async()=>{
 const db=storage(),repo=new api.SnapshotStore(db),s=fixture();await repo.capture(s,'manual','原始');
 const before=copy(db.data);db.QUOTA_BYTES=2*1024*1024;db.getBytesInUse=async key=>key===null?1024*1024+200000:0;
 await assert.rejects(repo.capture(s,'manual','空间不足'),/空间不足/);assert.deepEqual(db.data,before);
});
test('retention preserves daily points, limits count and age, and survives a new worker',async()=>{
 const db=storage(),repo=new api.SnapshotStore(db),s=fixture(),now=Date.now();
 await repo.capture(s,'manual','过期',now-15*86400000);
 await repo.capture(s,'scheduled','昨天首份',now-86400000);
 for(let i=0;i<65;i++){s.tabs[1].title='版本'+i;await repo.capture(s,'before-change','修改前',now+i*1000);}
 const fresh=await new api.SnapshotStore(db).list();assert.equal(fresh.snapshots.length,50);
 assert.ok(fresh.snapshots.some(s=>s.label==='昨天首份'));assert.ok(!fresh.snapshots.some(s=>s.label==='过期'));
});
test('concurrent requests serialize without dropping snapshots or configuration',async()=>{
 const db=storage(),repo=new api.SnapshotStore(db),s=fixture();
 await Promise.all([repo.capture(s,'manual','一'),repo.configure(30),repo.capture(s,'manual','二')]);
 const fresh=await new api.SnapshotStore(db).list();assert.equal(fresh.intervalMinutes,30);assert.equal(fresh.snapshots.length,2);
});
test('corrupt snapshot history is preserved and cannot be silently replaced',async()=>{
 const db=storage();db.data[api.SNAPSHOT_STORAGE_KEY]={version:9,snapshots:'bad'};
 const before=copy(db.data),repo=new api.SnapshotStore(db);
 await assert.rejects(repo.capture(fixture(),'manual','新建'),/无法读取/);assert.deepEqual(db.data,before);
});

test('pending ungrouped records are snapshotted, counted and recoverable without live tabs', async () => {
  const db = storage(), repo = new api.SnapshotStore(db), s = api.initial();
  s.ungroupedRecoveryTabs = [{ tabId: -1, workspaceId: null, windowId: 1, url: 'https://pending.test/',
    title: '固定的未分组页面', positionPinned: true, parentTabId: null, order: 1 }];
  const summary = await repo.capture(s, 'startup', '重启前');
  assert.equal(summary.tabCount, 1);
  const snap = await repo.get(summary.id);
  assert.equal(api.snapshotTabs(snap.data, null)[0].positionPinned, true);
  s.ungroupedRecoveryTabs[0].title = '已修改';
  assert.equal(snap.data.ungroupedRecoveryTabs[0].title, '固定的未分组页面');
});
