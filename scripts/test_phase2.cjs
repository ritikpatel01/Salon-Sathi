"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const guard = require("../apps/server/scripts/local-net.cjs");
const helper = require("../apps/server/scripts/local-check.cjs");
const { localMongo, localRedis } = require("../apps/server/src/config/localResources");
const { rendersApp } = require("./check-entry.cjs");

const fixture = "ss_local_00000000000000000000000000000000";
function isolated(mongo, redis) {
  return { SALONSATHI_RUNTIME: "isolated", SALONSATHI_LOCAL_RESOURCE_ID: fixture,
    SALONSATHI_DISPOSABLE_APPROVAL: fixture,
    MONGO_URI: "mongodb://127.0.0.1:" + mongo + "/salonsathi_test?replicaSet=" + fixture,
    REDIS_URL: "redis://127.0.0.1:" + redis };
}
const dedicated = isolated(27127, 6397);
const managed = { ...dedicated, SALONSATHI_MANAGED: "1" };

test("generic integration fixtures stay configurable and cannot claim either managed listener", () => {
  const generic = isolated(31234, 31235);
  assert.equal(localMongo(generic).seedPort, 31234);
  assert.equal(localRedis(generic), fixture);
  for (const env of [dedicated, isolated(6397,27127), managed,
    { ...generic, SALONSATHI_MANAGED:"1" }, { ...generic, SALONSATHI_PROOF:"{}" }]) {
    assert.throws(() => localMongo(env));
    assert.throws(() => localRedis(env));
  }
});

test("managed configuration enforces both exact targets before attestation", () => {
  assert.equal(helper.target("mongo",managed).seedPort,27127);
  assert.equal(helper.target("redis",managed),fixture);
  for (const p of [1, 31234, 65535]) {
    assert.throws(() => helper.target("mongo",isolated(p,p)));
    assert.throws(() => helper.target("redis",isolated(p,p)));
  }
  assert.throws(() => guard.attest("mongo"));
  assert.throws(() => guard.attest("redis"));
});

test("only transient read-only probes are retryable", () => {
  for (const err of [{code:"ECONNRESET"}, {message:"LOADING data"}, {code:11602}]) {
    for (const name of ["mongo", "redis"]) {
      assert.equal(helper.failureCode(name+"-probe",err),4);
      assert.equal(helper.failureCode(name+"-init",err),1);
      assert.equal(helper.failureCode(name,err),1);
    }
    assert.equal(helper.failureCode("indexes",err),1);
  }
  assert.equal(helper.failureCode("redis-probe",Error("owner")),1);
});

test("effective configuration mismatches fail permanently", () => {
  const info = "process_id:42\nconfig_file:"+guard.home+"/config/redis.conf\nredis_mode:standalone";
  for (const override of [{"tls-port":"1"}, {unixsocket:"unknown"}, {dir:"unknown"}]) {
    assert.throws(()=>helper.redisEffective({...helper.redisSettings,...override}, info,42),
      err => helper.failureCode("redis-probe",err)===5);
  }
  const opts = {net:{bindIp:"127.0.0.1",port:27127,unixDomainSocket:{enabled:false}},
    storage:{dbPath:guard.home+"/mongo"}, replication:{replSetName:fixture}};
  helper.mongoEffective(opts,42,42,fixture);
  for (const bad of [{...opts,replication:{}},{...opts,net:{...opts.net,unixDomainSocket:{enabled:true}}}])
    assert.throws(()=>helper.mongoEffective(bad,42,42,fixture),
      err => helper.failureCode("mongo-probe",err)===5);
});

test("MongoDB effective configuration rejects wrong PID, bind, port, data path and replica set", () => {
  const opts = {net:{bindIp:"127.0.0.1",port:27127,unixDomainSocket:{enabled:false}},
    storage:{dbPath:guard.home+"/mongo"},replication:{replSetName:fixture}};
  helper.mongoEffective(opts,57525,57525,fixture);
  assert.throws(()=>helper.mongoEffective(opts,57526,57525,fixture));
  for (const bad of [
    {...opts,net:{...opts.net,bindIp:"0.0.0.0"}},
    {...opts,net:{...opts.net,port:27017}},
    {...opts,storage:{dbPath:"/other/mongo"}},
    {...opts,replication:{replSetName:"ss_local_11111111111111111111111111111111"}},
  ]) assert.throws(()=>helper.mongoEffective(bad,57525,57525,fixture));
});

function mongoFixture(initialized) {
  const calls = [];
  let ready = initialized;
  const opts = {net:{bindIp:"127.0.0.1",port:27127,unixDomainSocket:{enabled:false}},
    storage:{dbPath:guard.home+"/mongo"},replication:{replSetName:fixture}};
  const admin = { async command(command) {
    calls.push(Object.keys(command)[0]);
    if (command.replSetGetStatus) {
      if (!ready) throw Object.assign(Error("not initialized"),{code:94});
      return {ok:1};
    }
    if (command.serverStatus) return {pid:57525};
    if (command.getCmdLineOpts) return {parsed:opts};
    if (command.replSetInitiate) { ready=true; return {ok:1}; }
    if (command.hello) return {setName:fixture,me:"127.0.0.1:27127",isWritablePrimary:true,
      logicalSessionTimeoutMinutes:30,hosts:["127.0.0.1:27127"]};
    assert.fail("unexpected MongoDB command");
  }};
  class Client {
    constructor(uri, options) {
      assert.equal(uri,"mongodb://127.0.0.1:27127");
      assert.equal(options.directConnection,true);
    }
    async connect() {}
    db(name) { return {databaseName:name,admin:()=>admin}; }
    async close() {}
  }
  return {Client,calls};
}

test("MongoDB initialization runs replSetInitiate only for an uninitialized local set", async () => {
  const originalAttest=guard.attest;
  const originalInstall=guard.install;
  guard.attest=()=>57525;
  guard.install=()=>{};
  try {
    const resource={dbName:"salonsathi_test",replicaSet:fixture,seedPort:27127};
    const fresh=mongoFixture(false);
    await helper.mongo(resource,"init",57525,fresh.Client);
    assert.equal(fresh.calls.filter(c=>c==="replSetInitiate").length,1);
    const existing=mongoFixture(true);
    await helper.mongo(resource,"init",57525,existing.Client);
    assert.equal(existing.calls.filter(c=>c==="replSetInitiate").length,0);
    assert.ok(existing.calls.includes("hello"));
  } finally {
    guard.attest=originalAttest;
    guard.install=originalInstall;
  }
});

const tcp = {host:"127.0.0.1",port:27127};
function fakeSocket() {
  return Object.assign(new EventEmitter(), {
    remoteAddress:tcp.host,remotePort:tcp.port,localPort:41000,
    destroy() { this.destroyed = true; }
  });
}
test("unverified paths never reach the underlying connector", () => {
  const connect = guard.guardedConnect(()=>assert.fail("connector reached"),()=>assert.fail("unexpected proof"));
  for (const options of [null, 27127, "socket", {...tcp,path:"other"}, {...tcp,fd:10},
    {...tcp,lookup:()=>{}}, {...tcp,tls:true}, {...tcp,host:"localhost"}, {...tcp,port:31234}])
    assert.throws(()=>connect.call(fakeSocket(),options), /ownership/);
});

test("rejected and destroyed sockets dispatch no success events, including prepended listeners", () => {
  for (const reason of ["replacement","destroyed","wrong port","wrong address","premature ready"]) {
    const socket = fakeSocket(), events = [];
    const connect = guard.guardedConnect(function () {
      this.once("connect",()=>events.push("callback"));
      return this;
    }, (_,port)=>{ if (port && reason==="replacement") throw Error(); });
    connect.call(socket,[tcp,null]);
    socket.prependOnceListener("connect",()=>events.push("driver"));
    socket.on("ready",()=>events.push("ready"));
    socket.once("close",()=>events.push("closed"));
    if (reason==="destroyed") socket.destroy();
    if (reason==="wrong port") socket.remotePort++;
    if (reason==="wrong address") socket.remoteAddress="127.0.0.2";
    if (reason==="premature ready") socket.emit("ready");
    socket.emit("connect");
    socket.emit("ready");
    socket.emit("close");
    assert.equal(socket.destroyed,true);
    assert.deepEqual(events,["closed"]);
  }
});

test("a verified direct socket checks both endpoints before the first callback", () => {
  const socket = fakeSocket(), events = [];
  const connect = guard.guardedConnect(function(){return this;},(name,port)=>events.push(port||name));
  socket.on("connect",()=>events.push("callback"));
  connect.call(socket,tcp);
  socket.emit("connect");
  assert.deepEqual(events,["mongo",41000,"callback"]);
  assert.throws(()=>connect.call(socket,tcp));
});

test("a handler destroying an accepted socket stops subsequent success callbacks", () => {
  const socket = fakeSocket();
  guard.guardedConnect(function(){return this;},()=>{}).call(socket,tcp);
  socket.once("connect",()=>socket.destroy());
  socket.once("connect",()=>assert.fail("callback after destroy"));
  socket.once("ready",()=>assert.fail("ready after destroy"));
  socket.emit("connect");
  socket.emit("ready");
});

const jsx = 'import { jsxDEV } from "/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1";';
const imports = jsx + 'import {createRoot} from "react-dom/client"; import App from "/src/App.jsx?t=1";';
const render = 'createRoot(document.getElementById("root")).render(jsxDEV(StrictMode, {children:jsxDEV(App,{})}));';
test("Vite transformed React entry, named imports and CommonJS alias", () => {
  assert.ok(rendersApp(imports+render));
  assert.ok(rendersApp(jsx+'import lib from "/node_modules/.vite/deps/react-dom_client.js?v=1";'+
    'const createRoot=lib["createRoot"];import App from "/src/App.jsx";'+render));
});

test("synthetic and incomplete JavaScript is rejected", () => {
  for (const entry of ["", "/* createRoot */", imports+"// "+render, imports+JSON.stringify(render),
    imports+render.replaceAll('jsxDEV','fake'), imports+render.slice(0,-3), render, imports+render.replace('"root"','"other"'),
    imports+'createRoot(document.getElementById("root")).render(null);',
    imports+"if(false){"+render+"}", imports+render.replace("jsxDEV(App", "jsxDEV(Other")])
    assert.equal(rendersApp(entry),false);
});
