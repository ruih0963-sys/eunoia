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
