import test from 'node:test';
import assert from 'node:assert/strict';
import {sameMessageBaseline,acheronBaseline,ashveilBaseline} from './amoret-auto-enroll.mjs';
test('Acheron baseline accepts exact restored history regardless of order, rejects edits, new rows and malformed dates',()=>{
 const a={id:1,sender:'user',timestamp:new Date(1000),text:'原消息'},b={id:2,sender:'对方',timestamp:new Date(2000),text:'回复'};
 const remote=JSON.parse(JSON.stringify([b,a]));
 assert.equal(sameMessageBaseline([a,b],remote,acheronBaseline),true);
 assert.equal(sameMessageBaseline([a,b],[{...a,text:'不同'},b],acheronBaseline),false);
 assert.equal(sameMessageBaseline([a,b],[a],acheronBaseline),false);
 assert.equal(sameMessageBaseline([{...a,timestamp:'invalid'}],[a],acheronBaseline),false);
});
test('Ashveil baseline rejects a different message id, contact message change or missing history',()=>{
 const a={id:1,created_at:1,sender:'me',content_type:'text',text:'原消息'};
 assert.equal(sameMessageBaseline([a],[{...a}],ashveilBaseline),true);
 assert.equal(sameMessageBaseline([a],[{...a,id:2}],ashveilBaseline),false);
 assert.equal(sameMessageBaseline([a],[{...a,recalled:1}],ashveilBaseline),false);
 assert.equal(sameMessageBaseline([a],[],ashveilBaseline),false);
});

import {mapAshveilLegacy,matchAshveilLegacy} from './amoret-auto-enroll.mjs';
test('legacy ID remapping verifies exact content, one-to-one identity and quote links',()=>{
 const remote=[{id:1,created_at:10,sender:'me',content_type:'text',text:'原文'},{id:2,created_at:11,sender:'contact',content_type:'text',text:'引用',quote_id:1,quote_text:'原文'}];
 const local=[{...remote[0],id:9},{...remote[1],id:10,quote_id:9}];
 assert.deepEqual(mapAshveilLegacy(local,remote),[{localId:9,remoteId:1},{localId:10,remoteId:2}]);
 assert.equal(mapAshveilLegacy([{...local[0]},{...local[1],quote_id:8}],remote),null);
 assert.equal(mapAshveilLegacy([...local,{...local[0],id:11}],remote),null);
 assert.equal(mapAshveilLegacy([local[0],{...local[0],id:10}],[remote[0],{...remote[0],id:2}]),null);
 const lc={id:3,kind:'person',name:'角色',avatar:'x',created_at:100};
 const rc={...lc,id:1,created_at:200};
 assert.equal(matchAshveilLegacy(lc,rc,local,remote).conversation,JSON.stringify([1,200,'person']));
 assert.equal(matchAshveilLegacy({...lc,avatar:'other'},rc,local,remote),null);
});

import {mapAshveilOverlap} from './amoret-auto-enroll.mjs';
test('partial remapped history retains each device-only row, refuses ambiguous matching',()=>{
 const a={id:1,created_at:1,sender:'me',content_type:'text',text:'common1'},b={id:2,created_at:2,sender:'contact',content_type:'text',text:'common2'};
 const local=[{...a,id:11},{...b,id:12},{...b,id:13,text:'local',created_at:3}];
 const remote=[a,b,{...b,id:3,text:'remote',created_at:4}];
 assert.deepEqual(mapAshveilOverlap(local,remote),[{localId:11,remoteId:1},{localId:12,remoteId:2}]);
 assert.equal(mapAshveilOverlap(local,[a]),null);
 assert.equal(mapAshveilOverlap([...local,{...local[0],id:14}],remote),null);
});