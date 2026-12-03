// LAN party room: one Durable Object per 4-letter code, a thin shell around src/room-logic.ts.
// Hibernation WebSocket API, per the Cloudflare docs: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
// (ctx.acceptWebSocket, webSocketMessage / webSocketClose, serializeAttachment, getWebSockets) and alarms: https://developers.cloudflare.com/durable-objects/api/alarms/
import { DurableObject } from "cloudflare:workers";
import { DAYS } from "./days.gen";
import { DEVICE_RE } from "./logic";
import { handle, IDLE_MS, join, leave, newRoom, tick, viewFor, wakeAt } from "./room-logic";
import type { From, RoomState } from "./room-logic";

type Att = ({ host: true } | { host: false; id: string }) & { w?: number; n?: number };

export class Room extends DurableObject {
  private load = () => this.ctx.storage.get<RoomState>("s");
  private env_ = () => ({ now: Date.now(), days: DAYS, today: new Date().toISOString().slice(0, 10) });

  /** Claims this code for a host device. False when the code is in use (the Worker then picks another). */
  async create(host: string): Promise<boolean> {
    if (await this.load()) return false;
    const s = newRoom(host, Date.now());
    await this.save(s);
    return true;
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("expected websocket", { status: 426 });
    if (!(await this.load())) return new Response("no such room", { status: 404 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); // unlike ws.accept(), this lets the object hibernate between messages
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: ArrayBuffer | string): Promise<void> {
    if (typeof raw !== "string" || raw.length > 600) return;
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== "object") return;
    const s = await this.load();
    if (!s) return void ws.close(1011, "room closed");
    const env = this.env_();
    const err = (e: string) => ws.send(JSON.stringify({ t: "error", error: e }));
    let att = ws.deserializeAttachment() as Att | null;
    if (att) { // ponytail: at most 5 messages per second per socket, the rest dropped
      const t = env.now, fresh = !att.w || t - att.w >= 1000, n = fresh ? 1 : (att.n ?? 0) + 1;
      if (n > 5) return;
      att = { ...att, w: fresh ? t : att.w, n };
      ws.serializeAttachment(att);
    }
    if (msg.t === "hello") {
      if (att) return err("already joined");
      if (typeof msg.device !== "string" || !DEVICE_RE.test(msg.device)) return err("bad device");
      if (msg.device === s.host) att = { host: true };
      else {
        const p = join(s, msg.device, msg.nick);
        if (typeof p === "string") return err(p);
        p.connected = true;
        att = { host: false, id: p.id };
      }
      ws.serializeAttachment(att); // survives hibernation (max 16 KiB)
    } else if (!att) return err("say hello first");
    else {
      const before = JSON.stringify(s.guesses);
      const e = handle(s, att as From, msg, env);
      if (e) return err(e);
      if (msg.t === "answer" && s.mode !== "panic" && before === JSON.stringify(s.guesses)) return; // unchanged guess: no save, no broadcast
    }
    s.last = env.now;
    await this.save(s);
    this.broadcast(s);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try { if (code >= 1000 && code <= 4999 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason); else ws.close(); } catch {}
    const att = ws.deserializeAttachment() as Att | null;
    if (!att || att.host) return;
    const s = await this.load();
    const p = s?.players.find((x) => x.id === att.id);
    // a player with another open socket (a quick reconnect) stays connected
    if (!s || !p || this.ctx.getWebSockets().some((o) => o !== ws && (o.deserializeAttachment() as Att | null)?.host === false && (o.deserializeAttachment() as { id: string }).id === p.id)) return;
    leave(s, p, Date.now());
    await this.save(s);
    this.broadcast(s);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011, "error");
  }

  /** Ends a prompt on time (panic mode: fires the watchdog and leaves the reveal) even when everyone is idle, and deletes the room 2 h after the last activity. */
  async alarm(): Promise<void> {
    const s = await this.load();
    if (!s) return;
    const env = this.env_();
    if (env.now >= s.last + IDLE_MS) {
      for (const ws of this.ctx.getWebSockets()) ws.close(1000, "room closed");
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll(); // the code is free again
      return;
    }
    if (tick(s, DAYS[s.day], env.now)) {
      await this.save(s);
      this.broadcast(s);
    } else await this.arm(s);
  }

  private async arm(s: RoomState): Promise<void> {
    await this.ctx.storage.setAlarm(Math.min(wakeAt(s), s.last + IDLE_MS));
  }

  private async save(s: RoomState): Promise<void> {
    await this.ctx.storage.put("s", s);
    await this.arm(s);
  }

  /** Sends each socket its own view; sockets of kicked players are told and closed. */
  private broadcast(s: RoomState): void {
    const env = this.env_();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Att | null;
      if (!att) continue;
      if (!att.host && !s.players.some((p) => p.id === att.id)) {
        ws.send(JSON.stringify({ t: "kicked" }));
        ws.close(4000, "removed");
        continue;
      }
      try { ws.send(JSON.stringify(viewFor(s, att, env))); } catch { /* socket already gone */ }
    }
  }
}
