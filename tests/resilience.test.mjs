import test from "node:test";
import assert from "node:assert/strict";
import state from "../api/state.js";
import visit from "../api/visit.js";

process.env.SUPABASE_URL = "https://test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
async function request(handler, query = {}, headers = {}) {
  const res = {
    headers: {}, status(code) { this.code = code; },
    setHeader(k,v) { this.headers[k] = v; },
    hasHeader(k) { return k in this.headers; },
    end(body) { this.body = JSON.parse(body); }
  };
  await handler({ method: handler === state ? "GET" : "POST", headers, query, body: {} }, res);
  return res;
}

test("public snapshot, isolation, backoff, recovery and visit timeout", async t => {
  let fail = false, hitsFail = false, calls = 0, now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async url => {
    calls++;
    const hits = String(url).includes("post_hit_counts");
    if (fail || (hits && hitsFail)) return Response.json({code:"PGRST003"}, {status:504});
    return Response.json(hits ? [] : [{id:"default",data:{
      members:["private"], boards:{day:{posts:[{id:1,title:"test"}]}}
    }}]);
  });
  const day = { public:"1", bo_table:"day" };
  const [a,b] = await Promise.all([request(state, day), request(state)]);
  assert.equal(calls,2);
  assert.equal(a.code,200);
  assert.equal(b.body.data.members,undefined);
  hitsFail = true;
  assert.equal((await request(state, day)).code,200);
  fail = true;
  const cached = await request(state, day);
  assert.equal(cached.body.stale,true);
  assert.equal(cached.headers["Cache-Control"],"private, no-store");
  assert.equal(cached.body.data.boards.day.posts[0].title,"test");
  const before = calls;
  assert.equal((await request(state,{...day,wr_id:"1"})).code,503);
  assert.equal((await request(state,day,{authorization:"Bearer invalid"})).code,401);
  assert.equal(calls,before);
  assert.equal((await request(visit)).code,503);
  assert.equal(calls,before+1);
  now += 10800001;
  assert.equal((await request(state,day)).code,503);
  now += 11000;
  fail = false;
  assert.equal((await request(state,day)).body.stale,undefined);
});
