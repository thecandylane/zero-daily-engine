// The owner's inbox, a thin shell around src/inbox-logic.ts: one instance per day for misses and claims (idFromName("inbox:<day>")),
// one for prompt ideas (idFromName("inbox")). Its own class (migration v4), so player-typed text never queues behind a day's counter
// or a paid unlock. A method awaits only to set the alarm and hash the address; the writes after that run as one atomic step.
// The alarm at the next 00:00 UTC deletes finished days' salts and address rows.
import { DurableObject } from "cloudflare:workers";
import { addClaim, addIdea, ipKey, listIdeas, promptReport, purge, recordMiss, SCHEMA } from "./inbox-logic";
import type { Claim, Exec, Idea } from "./inbox-logic";

export class Inbox extends DurableObject {
  private exec: Exec;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.exec = (query, ...args) => ctx.storage.sql.exec(query, ...args).toArray();
    ctx.storage.sql.exec(SCHEMA);
  }

  private async key(day: string, ip: string): Promise<string> {
    await this.arm();
    return ipKey(this.exec, day, ip);
  }

  private async arm(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm((Math.floor(Date.now() / 864e5) + 1) * 864e5);
  }

  async alarm(): Promise<void> {
    if (purge(this.exec, new Date().toISOString().slice(0, 10))) await this.arm();
  }

  async miss(m: { day: string; prompt: string; device: string; guess: string; ip: string }): Promise<void> {
    const ip = await this.key(m.day, m.ip);
    recordMiss(this.exec, { ...m, ip }, Date.now());
  }

  async claim(c: Claim): Promise<"ok" | "dup" | "ipcap" | "cap"> {
    const ip = await this.key(c.day, c.ip);
    return addClaim(this.exec, { ...c, ip }, Date.now());
  }

  async idea(i: Idea & { day: string; device: string; ip: string }): Promise<"ok" | "limit" | "cap"> {
    const ip = await this.key(i.day, i.ip);
    return addIdea(this.exec, { ...i, ip }, Date.now());
  }

  ideas(before: number) {
    return listIdeas(this.exec, before);
  }

  /** Misses and claims for each of a day's prompt ids. */
  report(day: string, prompts: string[]) {
    return prompts.map((id) => ({ id, ...promptReport(this.exec, day, id) }));
  }
}
