import http from "node:http";
import os from "node:os";
import {isIP} from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {privateOps} from "./privateOps";
import { existsSync,readFileSync,lstatSync,unlinkSync,chmodSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import express from "express";
import helmet from "helmet";
import { Server } from "socket.io";
import { attachSocketHandlers } from "./adapters/socketHandlers";
import { createAccessGate } from "./accessGate";
import { readConfig } from "./config";
import { ConnectionQuota, requestPolicy } from "./security";
import { staticAssets } from "./staticAssets";
import { hasAnimalPack } from "./animalPack";
import { VoiceService, checkOptionalVoice } from "./voice";
import { RoomStore } from "./infrastructure/roomStore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../..");
if (existsSync(path.join(root, ".env"))) loadEnvFile(path.join(root, ".env"));
if (process.env.APP_MODE !== "public" && existsSync(path.join(root, ".media/voice.env"))) loadEnvFile(path.join(root, ".media/voice.env"));
const isDev = process.argv.includes("--dev");
const privateMode=process.env.PRIVATE_TABLE==="1";
const tavernRooms = process.env.TAVERN_ROOMS === "1";
if (tavernRooms && !privateMode) throw Error("TAVERN_ROOMS requires PRIVATE_TABLE=1");
const readSecret=(file:string|undefined)=>file?readFileSync(file,"utf8").trim():"";
const config = readConfig({...process.env,...(process.env.PASSWORD_FILE?{GAME_ACCESS_CODE:readSecret(process.env.PASSWORD_FILE)}:{})}, isDev);
const store = new RoomStore(config.roomStorePath);
const adminPassword=readSecret(process.env.ADMIN_FILE);
if(privateMode && adminPassword===config.passcode)throw Error("需要独立的管理员口令");
const adminUrl=process.env.ADMIN_ORIGIN?new URL(process.env.ADMIN_ORIGIN):undefined;
const adminPort=Number(process.env.ADMIN_PORT||"3001");
const adminSocket=process.env.ADMIN_SOCKET;
const adminPeers=(process.env.ADMIN_PEERS||"").split(",").map(v=>v.trim()).filter(Boolean);
const tailscaleIP=(p:string)=>{const a=p.split(".").map(Number);return isIP(p)===4&&a[0]===100&&a[1]>=64&&a[1]<=127};
if(privateMode&&(!adminUrl||adminUrl.protocol!=="http:"||(!config.publicMode?isIP(adminUrl.hostname)!==4:!tailscaleIP(adminUrl.hostname))||adminUrl.pathname!=="/"||adminUrl.username||adminUrl.password||adminUrl.search||adminUrl.hash||!adminUrl.port||!Number.isInteger(adminPort)||adminPort<1||adminPort>65535||adminPort===config.port||(config.publicMode&&(!adminSocket||!path.isAbsolute(adminSocket)))||!adminPeers.length||adminPeers.some(p=>isIP(p)!==4||(config.publicMode&&!tailscaleIP(p)))))throw Error("必须配置独立内网管理监听与明确设备白名单");
const ops=privateMode?privateOps(config.roomStorePath,adminPassword,readSecret(process.env.EDGE_FILE),config.publicMode?config.origin:undefined,adminUrl!.origin,adminPeers,adminSocket,process.env.ALLOW_SHORT_INTRANET_ADMIN==="1"):null;
const { port, host } = config;
const localUrls = config.origin ? [config.origin]
  : host === "127.0.0.1" || host === "localhost" ? [`http://localhost:${port}`]
  : isIP(host) === 4 && host !== "0.0.0.0" ? [`http://${host}:${port}`]
  : getLocalUrls(port);
const app = express();
const server = http.createServer(app);
server.headersTimeout = 10_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5000;
server.maxRequestsPerSocket = 1000;
const network = requestPolicy(config);
const access = createAccessGate(config.passcode, Date.now, network, store.accessKey(tavernRooms ? "foyer:" + config.passcode : config.passcode));
const quota = new ConnectionQuota();
const reservations = new WeakMap<http.IncomingMessage, { release: () => void; timeout: NodeJS.Timeout }>();
const io = new Server(server, {
  cors: { origin: config.origin ?? false, credentials: true },
  maxHttpBufferSize: 16 * 1024,
  // Compress large snapshots, never carry compression state across messages.
  perMessageDeflate: { threshold: 512, serverNoContextTakeover: true, clientNoContextTakeover: true },
  connectTimeout: 10_000,
  allowRequest: (req, done) => {
    if (!network.originAllowed(req) || !access.hasAccess(req)) { done("Unauthorized", false); return; }
    const release = quota.acquire(network.address(req));
    if (!release) { done("Connection limit", false); return; }
    const timeout = setTimeout(release, 15_000);
    timeout.unref();
    reservations.set(req, { release, timeout });
    done(null, true);
  },
});
if(ops)io.engine.use(ops.guard);
io.engine.use(network.guard);
io.engine.on("connection", socket => {
  const reservation = reservations.get(socket.request);
  if (reservation) { clearTimeout(reservation.timeout); reservations.delete(socket.request); socket.once("close", reservation.release); }
});
if(ops)app.use(ops.guard);
app.disable("x-powered-by");
app.set("trust proxy", config.publicMode ? config.trustProxy : false);
app.set("query parser", "simple");
app.use(helmet({
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: isDev ? ["'self'", "'unsafe-eval'"] : ["'self'"],
    // Vite's dev client pings for server restarts from a blob SharedWorker.
    ...(isDev ? { workerSrc: ["'self'", "blob:"] } : {}),
    styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], mediaSrc: ["'self'", "blob:"],
    connectSrc: ["'self'", ...(config.publicMode ? [config.origin!.replace(/^https/, "wss")] : ["ws:", "wss:"]), ...(config.voice ? [config.voice.url, config.voice.url.replace(/^ws/, "http")] : [])],
    objectSrc: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"],
    upgradeInsecureRequests: config.publicMode ? [] : null,
  } },
  strictTransportSecurity: config.publicMode ? { maxAge: 31_536_000 } : false,
}));
app.use((_req, res, next) => { res.set("Permissions-Policy", "microphone=(), camera=(), geolocation=()"); next(); });
app.get("/healthz", (_req, res) => res.set("Cache-Control", "no-store").status(runtime.isHealthy() ? 200 : 503).json({ ok: runtime.isHealthy() }));

access.protectSockets(io);
const voice = new VoiceService(config.voice);
if (config.voice) await checkOptionalVoice(voice, config.voiceRequired);
const runtime = attachSocketHandlers(io, localUrls, {
  address: network.address, voice, store,
  limits: {
    privateTable: privateMode, tavernRooms, codeLength: config.publicMode || tavernRooms ? 8 : 5,
    animalPack: hasAnimalPack(path.join(root, isDev ? "public" : "dist")),
  },
});

let adminServer:http.Server|undefined;
if(ops){
 const adminApp=express();adminApp.disable("x-powered-by");adminApp.set("trust proxy",false);ops.install(adminApp,io,()=>runtime.rooms);
 adminApp.use(((_err,_req,res,_next)=>{if(!res.headersSent)res.status(400).json({error:"管理请求不正确"});}) as express.ErrorRequestHandler);
 adminServer=http.createServer(adminApp);adminServer.headersTimeout=10000;adminServer.requestTimeout=15000;adminServer.maxRequestsPerSocket=100;
 if(adminSocket){
   if(existsSync(adminSocket)){const old=lstatSync(adminSocket);if(!old.isSocket())throw Error("管理 socket 路径不是 socket");unlinkSync(adminSocket);}
   adminServer.listen(adminSocket,()=>{chmodSync(adminSocket,0o600);console.log("Private admin Unix listener ready");});
 }else adminServer.listen(adminPort,"127.0.0.1",()=>console.log("Private admin test listener ready"));
}
app.use(network.middleware);
if (!tavernRooms) app.use("/api/access", access.router);
await configureApp();
const errorHandler: express.ErrorRequestHandler = (_error, _req, res, _next) => {
  if (!res.headersSent) res.status(500).json({ ok: false, error: "服务暂时不可用。" });
};
app.use(errorHandler);

server.listen(port, host, () => {
  console.log(`Avalon server running at http://localhost:${port}`);
  for (const url of localUrls) console.log(`LAN: ${url}`);
});

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  const timeout = setTimeout(() => process.exit(1), 10_000);
  timeout.unref();
  adminServer?.close();
  await runtime.close();
  io.close(() => { clearTimeout(timeout); process.exit(0); });
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());

// Mark only the HTML served by an explicitly open server. Both modes share the same build.
function installFoyer(renderHome: (url: string) => Promise<string>) {
  if (!tavernRooms) return;
  app.get(["/", "/index.html", "/access.html"], access.admitGuest, (req, res, next) => {
    renderHome(req.originalUrl).then(html => {
      res.type("html").send(html.replace("<html ", '<html data-tavern-rooms="1" '));
    }).catch(next);
  });
}

async function configureApp(): Promise<void> {
  if (isDev) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom",
    });
    installFoyer(async url => vite.transformIndexHtml(url, await readFile(path.join(root, "index.html"), "utf8")));
    const renderAccess = async () => vite.transformIndexHtml("/access.html", await readFile(path.join(root, "access.html"), "utf8"));
    app.use(access.protectPages(renderAccess));
    app.use(vite.middlewares);
    app.use("*", access.protectPages(renderAccess, true), async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const html = await vite.transformIndexHtml(url, await readFile(path.join(root, "index.html"), "utf8"));
        res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (error) {
        vite.ssrFixStacktrace(error as Error);
        next(error);
      }
    });
    return;
  }

  const dist = path.join(root, "dist");
  if (tavernRooms) {
    const home = await readFile(path.join(dist, "index.html"), "utf8");
    installFoyer(async () => home);
  }
  const renderAccess = () => readFile(path.join(dist, "access.html"), "utf8");
  app.use(access.protectPages(renderAccess));
  app.use(staticAssets(dist, privateMode));
  app.get("*", access.protectPages(renderAccess, true), (_req, res) => {
    res.sendFile(path.join(dist, "index.html"));
  });
}

function getLocalUrls(serverPort: number): string[] {
  const urls = [`http://localhost:${serverPort}`];
  const interfaces = os.networkInterfaces();
  for (const values of Object.values(interfaces)) {
    for (const item of values ?? []) {
      if (item.family === "IPv4" && !item.internal) {
        urls.push(`http://${item.address}:${serverPort}`);
      }
    }
  }
  return urls;
}
