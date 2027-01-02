// Local launcher for the existing production server. LAN mode is explicit and
// binds to one private IPv4 interface. The admin port stays on loopback.
import { networkInterfaces } from "node:os";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const lan = process.argv.includes("--lan");
const test = process.argv.includes("--check");
const port = lan ? 4396 : 4386;
function localNetwork() {
  const adapters = Object.entries(networkInterfaces()).flatMap(([name,addresses]) =>
    (addresses || []).filter(a => !a.internal && a.family === "IPv4" &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)).map(a => ({name,host:a.address})));
  return adapters.find(a => /Wi-?Fi|WLAN|无线/i.test(a.name)) ??
    adapters.find(a => !/VMware|Hyper-V|vEthernet|VirtualBox|VPN|TAP|WSL/i.test(a.name));
}
const host = lan ? localNetwork()?.host : "127.0.0.1";
if (!host) throw Error("未找到局域网地址。请先连接 Wi-Fi 或使用单机启动入口。");
const address = "http://" + host + ":" + port;
async function ready() {
  try {
    const response = await fetch(address + "/healthz",{signal:AbortSignal.timeout(1000)});
    return response.ok && (await response.json()).ok;
  } catch { return false; }
}
if (!existsSync("dist/index.html") || !existsSync("dist-server/server/index.js")) {
  throw Error("请在项目目录执行 npm run build。");
}
if (!await ready()) {
  Object.assign(process.env, {
    HOST:host, PORT:String(port), PRIVATE_TABLE:"1", TAVERN_ROOMS:"1", APP_MODE:"lan",
    ADMIN_PORT:String(port+1), ADMIN_ORIGIN:"http://127.0.0.1:"+(port+1),
    ADMIN_PEERS:"127.0.0.1", ROOM_STORE_PATH:lan?"data/lan/rooms.sqlite":"data/local/rooms.sqlite",
  });
  await import("../dist-server/server/index.js");
  for(let i=0; i<30 && !await ready(); i++) await sleep(150);
  if (!await ready()) throw Error("启动超时，请检查端口和配置。");
}
console.log("\n阿瓦隆酒馆 · 动物圆桌\n" + address);
console.log(lan ? "同一局域网的朋友打开上面的网址，用 8 位房间码加入。只在可信网络中开桌。" : "当前只允许这台电脑访问。");
if (!test && process.platform === "win32") {
  spawn("explorer.exe", [address], { detached:true, stdio:"ignore", windowsHide:true }).unref();
}
