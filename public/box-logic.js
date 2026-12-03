// "The box": a pretend compromised machine. Pure ES module (no DOM, no Worker APIs), shared by the page, the Worker and the tests.
// Nothing here runs anything real: every command reads or edits a plain object built from data/trials/<n>.json.

// ---------- machine state ----------
/** A fresh, editable copy of a trial's machine: {files: {"/path": entry}, procs, conns, users, sessions, logins}. */
export function boot(machine) {
  const m = structuredClone(machine);
  return { host: m.host, files: m.files, procs: m.procs ?? [], conns: m.conns ?? [], users: m.users ?? [], sessions: m.sessions ?? [], logins: m.logins ?? [] };
}

export const parentOf = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
const baseOf = (p) => p.slice(p.lastIndexOf("/") + 1);

/** `path` as an absolute, normalised path seen from `cwd`. */
export function resolve(cwd, path) {
  const out = [];
  const full = path === "~" || path.startsWith("~/") ? "/root" + path.slice(1) : path.startsWith("/") ? path : `${cwd}/${path}`;
  for (const part of full.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return "/" + out.join("/");
}

/** Stored files plus the virtual /proc/<pid>/{cmdline,exe} entries of the running processes. */
function view(s) {
  const all = { ...s.files };
  for (const p of s.procs) {
    all[`/proc/${p.pid}/cmdline`] = { content: p.cmd + "\n", mode: "0444", owner: p.user };
    if (p.exe) all[`/proc/${p.pid}/exe`] = { link: p.exe, mode: "0777", owner: p.user, content: "" };
  }
  return all;
}

/** "file", "dir" or null. A directory exists when it has an entry of its own or anything below it. */
function kindOf(all, p) {
  if (Object.hasOwn(all, p)) return all[p].dir ? "dir" : "file";
  const pre = p === "/" ? "/" : p + "/";
  return Object.keys(all).some((k) => k.startsWith(pre)) ? "dir" : null;
}
function childrenOf(all, dir) {
  const pre = dir === "/" ? "/" : dir + "/", names = new Set();
  for (const k of Object.keys(all)) if (k.startsWith(pre) && k !== dir) names.add(k.slice(pre.length).split("/")[0]);
  return [...names].sort();
}
/** The entry a read sees: symlinks (only /proc/<pid>/exe) are followed. */
const follow = (all, p) => (Object.hasOwn(all, p) && all[p].link ? all[all[p].link] && { ...all[all[p].link] } : Object.hasOwn(all, p) ? all[p] : undefined);

const entryOf = (all, p) => (Object.hasOwn(all, p) ? all[p] : { dir: true });
const modeOf = (e) => parseInt(e.mode ?? (e.dir ? "0755" : "0644"), 8);
export const fileMode = modeOf;

// ---------- actions: the only way the machine changes. The Worker replays these to check a fix. ----------
const MODE_STR = /^[0-7]{4}$/;
/** Apply one change to the state. Returns "" on success, else the error text. Input is untrusted (it arrives in a POST). */
export function apply(s, a) {
  if (!a || typeof a !== "object") return "bad action";
  if (a.op === "kill") {
    if (a.pid === 1) return "kill: (1) - Operation not permitted";
    if (!s.procs.some((p) => p.pid === a.pid)) return `kill: (${a.pid}) - No such process`;
    s.procs = s.procs.filter((p) => p.pid !== a.pid);
    s.conns = s.conns.filter((c) => c.pid !== a.pid);
    return "";
  }
  const path = a.op === "mv" ? a.from : a.path;
  if (typeof path !== "string" || path.length > 300 || !path.startsWith("/") || resolve("/", path) !== path) return "bad action";
  if (path === "/" || path === "/proc" || path.startsWith("/proc/")) return `${a.op}: ${path}: Operation not permitted`;
  const kind = kindOf(s.files, path);
  if (!kind) return `${a.op}: ${path}: No such file or directory`;
  const under = () => Object.keys(s.files).filter((k) => k === path || k.startsWith(path + "/"));
  const keepParent = () => { const d = parentOf(path); if (d !== "/" && !kindOf(s.files, d)) s.files[d] = { dir: true }; };
  if (a.op === "rm") {
    if (kind === "dir" && !a.recursive) return `rm: cannot remove '${path}': Is a directory`;
    for (const k of under()) delete s.files[k];
    keepParent();
    return "";
  }
  if (a.op === "mv") {
    let to = a.to;
    if (typeof to !== "string" || to.length > 300 || !to.startsWith("/") || resolve("/", to) !== to || to === "/proc" || to.startsWith("/proc/")) return "bad action";
    if (kindOf(s.files, to) === "dir") to = resolve(to, baseOf(path));
    if (to === path) return "";
    if (to.startsWith(path + "/")) return `mv: cannot move '${path}' into itself`;
    if (kindOf(s.files, parentOf(to)) !== "dir") return `mv: cannot move to '${to}': No such file or directory`;
    if (kindOf(s.files, to) === "dir" || (kind === "dir" && kindOf(s.files, to))) return `mv: cannot overwrite '${to}'`;
    for (const k of under()) { s.files[to + k.slice(path.length)] = s.files[k]; delete s.files[k]; }
    keepParent();
    return "";
  }
  const e = entryOf(s.files, path);
  if (a.op === "chmod") {
    if (typeof a.mode !== "string" || !MODE_STR.test(a.mode)) return "bad action";
    s.files[path] = { ...e, mode: a.mode };
    return "";
  }
  if (a.op === "chown") {
    const known = (n) => typeof n === "string" && s.users.some((u) => u.name === n);
    if (!known(a.owner) || (a.group !== undefined && !known(a.group))) return "chown: invalid user";
    s.files[path] = { ...e, owner: a.owner, ...(a.group && { group: a.group }) };
    return "";
  }
  return "bad action";
}

/** A new mode from "755" or "o-w", "go-rwx,u+x". Null when it does not parse. */
export function newMode(mode, spec) {
  if (/^[0-7]{3,4}$/.test(spec)) return spec.padStart(4, "0");
  let m = parseInt(mode, 8);
  for (const clause of spec.split(",")) {
    const r = /^([ugoa]*)([+\-=])([rwx]*)$/.exec(clause);
    if (!r) return null;
    const who = !r[1] || r[1].includes("a") ? "ugo" : r[1];
    const bits = [..."rwx"].reduce((n, c, i) => n | (r[3].includes(c) ? 4 >> i : 0), 0);
    for (const w of new Set(who)) {
      const shift = { u: 6, g: 3, o: 0 }[w];
      if (r[2] === "+") m |= bits << shift;
      else if (r[2] === "-") m &= ~(bits << shift);
      else m = (m & ~(7 << shift)) | (bits << shift);
    }
  }
  return m.toString(8).padStart(4, "0");
}

// ---------- hashing and decoding ----------
const K = [], H0 = [];
for (let n = 2; K.length < 64; n++) {
  let prime = true;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
  if (!prime) continue;
  const frac = (x) => Math.floor((x - Math.floor(x)) * 2 ** 32) | 0;
  if (H0.length < 8) H0.push(frac(Math.sqrt(n)));
  K.push(frac(Math.cbrt(n)));
}
/** SHA-256 of a string's UTF-8 bytes, hex. Synchronous (crypto.subtle is not), tested against node:crypto. */
export function sha256(text) {
  const data = new TextEncoder().encode(text), len = ((data.length + 72) >> 6) << 6, buf = new Uint8Array(len), dv = new DataView(buf.buffer);
  buf.set(data); buf[data.length] = 0x80;
  dv.setUint32(len - 4, (data.length * 8) >>> 0); dv.setUint32(len - 8, Math.floor(data.length / 2 ** 29));
  const h = H0.slice(), w = new Int32Array(64), rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < len; off += 64) {
    for (let i = 0; i < 64; i++) {
      w[i] = i < 16 ? dv.getInt32(off + i * 4)
        : (w[i - 16] + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, j] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (j + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      j = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, j].forEach((v, i) => (h[i] = (h[i] + v) | 0));
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

/** base64 text to a string, or null when it is not base64. */
export function unbase64(text) {
  const t = text.replace(/\s+/g, "");
  if (!t || !/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return null;
  try { return new TextDecoder().decode(Uint8Array.from(atob(t), (c) => c.charCodeAt(0))); } catch { return null; }
}

// ---------- the shell ----------
/** [name, one-line help, the man page: a short lesson]. */
export const COMMANDS = [
  ["help", "list the commands", "help prints every command. man <command> explains one of them."],
  ["ls", "list files (-l details, -a hidden)", "ls shows what is in a folder. Names starting with a dot are hidden: use ls -a. ls -l adds permissions, owner and date. Intruders like hidden folders in /tmp and /var/tmp."],
  ["cd", "change folder", "cd /var/log moves there. cd .. goes up one folder. cd alone goes home (/root). pwd prints where you are."],
  ["pwd", "print the current folder", "pwd prints the folder you are in."],
  ["cat", "show a file", "cat prints a whole file. Reading a file is safe. Running an unknown file is not."],
  ["head", "first lines of a file", "head -n 20 file prints the first 20 lines."],
  ["tail", "last lines of a file", "tail -n 20 file prints the last 20 lines. The newest log entries are at the end."],
  ["grep", "search inside files (-i -r -n -v)", "grep word file prints the lines that contain word. -i ignores case, -r searches a folder, -v prints the lines that do not match. You can pipe into it: ps | grep ssh."],
  ["find", "search for files by name, owner, mode", "find /var -name '*.sh' finds by name. find / -type f -perm -o+w finds files that anyone can write to. find / -user bob finds what bob owns."],
  ["ps", "list running processes", "ps aux lists processes with their user and PID. Look for odd users, odd paths, and names that imitate system processes. Real kernel threads (names in [brackets]) belong to root and have no program file."],
  ["netstat", "network connections and open ports", "netstat -tunap (or ss -tunap) shows what is listening and what is connected, with the owning PID. Ask of each line: should this program talk to the network?"],
  ["ss", "same as netstat", "ss -tunap is the modern netstat."],
  ["who", "who is logged in now", "who lists current sessions and where they come from."],
  ["last", "login history", "last lists past logins: account, address, time. last <user> filters. A service account that logs in interactively is a warning."],
  ["id", "an account's user and groups", "id <user> shows the groups of an account. Membership in sudo or wheel means it can become root."],
  ["whoami", "your account name", "whoami prints the account you are using."],
  ["crontab", "scheduled tasks (crontab -l [-u user])", "crontab -l lists your scheduled tasks, crontab -l -u bob lists bob's. System schedules also live in /etc/crontab and /etc/cron.d/. Check all of them: schedules are a favourite way to come back."],
  ["stat", "file details", "stat shows size, owner, mode and last change of a file. The change time helps build a timeline."],
  ["file", "what kind of file is it", "file guesses the type from the content, not the name. A 'font' that is a program is a lie."],
  ["strings", "readable text inside a program", "strings pulls readable text out of a binary: addresses, paths, messages. It does not run the program."],
  ["sha256sum", "fingerprint of a file", "sha256sum prints a file's fingerprint. Compare it with a list of known-bad fingerprints. One changed byte gives a different one."],
  ["base64", "decode base64 (-d)", "base64 -d file decodes a file; echo TEXT | base64 -d decodes a piece of text. Base64 is not encryption: it only hides text from a quick glance. Decode, read, never run."],
  ["echo", "print text", "echo prints its words. Useful to pipe text into another command."],
  ["chmod", "change file permissions", "chmod 750 file or chmod o-w file changes who may read, write and run a file. A script that root runs must never be writable by everyone."],
  ["chown", "change file owner", "chown root:root file changes the owner and group."],
  ["kill", "stop a process (kill PID)", "kill 1234 stops process 1234. Write down what you saw first: a stopped process takes its network connections with it."],
  ["mv", "move or rename (use it to quarantine)", "mv file /var/quarantine/ moves a suspicious file out of the way and keeps it as evidence."],
  ["rm", "delete a file", "rm deletes for good. For malware, prefer mv into quarantine: you may need the file later. rm is right for a planted schedule or key once you have recorded it."],
  ["history", "commands you typed", "history lists your commands. On a real server, shell history is evidence too."],
  ["man", "explain a command", "man <command> prints a short lesson about it."],
  ["reset", "restore the machine", "reset puts the machine back as you found it. Your solved objectives stay solved."],
  ["clear", "clear the screen", "clear empties the terminal."],
];
const MAN = new Map(COMMANDS.map((c) => [c[0], c]));

/** A command line as pipeline stages of words {t, quoted}; a string is an error message. */
export function tokenize(line) {
  const stages = [[]];
  let word = null;
  const end = () => { if (word) stages.at(-1).push(word); word = null; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || c === '"') {
      const j = line.indexOf(c, i + 1);
      if (j < 0) return "unclosed quote";
      word ??= { t: "", quoted: false };
      word.t += line.slice(i + 1, j); word.quoted = true; i = j;
    } else if (/\s/.test(c)) end();
    else if (c === "|") { end(); stages.push([]); }
    else if (c === ">" || c === "<" || c === ";" || c === "&") return "this practice shell runs one command at a time (pipes work). No > < ; or &.";
    else { word ??= { t: "", quoted: false }; word.t += c; }
  }
  end();
  return stages.length > 1 && stages.some((x) => !x.length) ? "missing a command next to |" : stages;
}

const globRe = (g, flags = "") => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", flags);
const lines = (text) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));
const permString = (e) => (e.dir ? "d" : e.link ? "l" : "-") + [6, 3, 0].map((s) => [..."rwx"].map((c, i) => (modeOf(e) & ((4 >> i) << s) ? c : "-")).join("")).join("");
const sizeOf = (e) => (e.dir ? 4096 : e.size ?? new TextEncoder().encode(e.content ?? "").length);
const table = (rows) => {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? String(c) : String(c).padEnd(w[i]))).join("  ")).join("\n");
};

class Fail extends Error {}
const fail = (m) => { throw new Fail(m); };
/** Split words into single-letter flags and the rest. */
function opts(args, allowed = "") {
  const flags = new Set(), rest = [];
  for (const a of args) {
    if (a.length > 1 && a[0] === "-") for (const c of a.slice(1)) allowed.includes(c) ? flags.add(c) : fail(`unknown option -${c}`);
    else rest.push(a);
  }
  return { flags, rest };
}

/** Text of one input: the named files, else what was piped in. */
function inputs(c, names) {
  if (!names.length) return c.stdin === null ? fail("missing file name") : [{ name: "", text: c.stdin }];
  return names.map((n) => {
    const p = resolve(c.cwd, n), k = kindOf(c.all, p);
    if (k === "dir") fail(`${n}: Is a directory`);
    const e = k && follow(c.all, p);
    return e ? { name: n, text: e.content ?? "", e } : fail(`${n}: No such file or directory`);
  });
}

function cut(c, args, fromEnd) {
  let n = 10;
  const names = [];
  for (let i = 0; i < args.length; i++) {
    const m = /^-n?(\d+)$/.exec(args[i]);
    if (m) n = Number(m[1]);
    else if (args[i] === "-n" && /^\d+$/.test(args[i + 1] ?? "")) n = Number(args[++i]);
    else names.push(args[i]);
  }
  return inputs(c, names).map((f) => (fromEnd ? lines(f.text).slice(Math.max(0, lines(f.text).length - n)) : lines(f.text).slice(0, n)).join("\n")).join("\n");
}

const RUN = {
  help: () => table(COMMANDS.map(([n, d]) => [n, d])) + "\n\nTab completes names. Up and down arrows repeat commands. man <command> explains one.",
  man: (c, [n]) => (MAN.has(n) ? `${n}: ${MAN.get(n)[1]}\n\n${MAN.get(n)[2]}` : fail(n ? `no manual entry for ${n}` : "what manual page do you want? try: man ls")),
  pwd: (c) => c.cwd,
  whoami: () => "root",
  echo: (c, args) => args.join(" "),
  clear: (c) => { c.res.clear = true; return ""; },
  reset: (c) => { c.res.reset = true; return "machine restored to the state you found it in."; },
  history: (c) => c.history.map((h, i) => `${String(i + 1).padStart(4)}  ${h}`).join("\n"),
  cd(c, [to = "/root"]) {
    const p = resolve(c.cwd, to), k = kindOf(c.all, p);
    if (k !== "dir") fail(`${to}: ${k ? "Not a directory" : "No such file or directory"}`);
    c.res.cwd = p;
    return "";
  },
  ls(c, args) {
    const { flags, rest } = opts(args, "la1h");
    const row = (name, e) => [permString(e), e.owner ?? "root", e.group ?? e.owner ?? "root", sizeOf(e), e.mtime ?? "", e.link ? `${name} -> ${e.link}` : name];
    const show = (list) => (flags.has("l") ? (list.length ? table(list.map(([n, e]) => row(n, e))) : "") : list.map(([n, e]) => (e.dir ? n + "/" : n)).join("\n"));
    const blocks = (rest.length ? rest : ["."]).map((n) => {
      const p = resolve(c.cwd, n), k = kindOf(c.all, p);
      if (!k) fail(`cannot access '${n}': No such file or directory`);
      if (k === "file") return show([[n, c.all[p]]]);
      const list = childrenOf(c.all, p).filter((x) => flags.has("a") || !x.startsWith(".")).map((x) => [x, entryOf(c.all, resolve(p, x))]);
      return (rest.length > 1 ? `${n}:\n` : "") + show(list);
    });
    return blocks.join("\n\n");
  },
  cat: (c, args) => inputs(c, opts(args, "n").rest).map((f) => (f.e?.bin ? `cat: ${f.name}: binary file, the screen would fill with noise. Try: strings ${f.name}` : f.text.replace(/\n$/, ""))).join("\n"),
  head: (c, args) => cut(c, args, false),
  tail: (c, args) => cut(c, args, true),
  grep(c, args) {
    const { flags, rest } = opts(args, "irRnvclE");
    const [pat, ...names] = rest;
    if (pat === undefined) fail("usage: grep [-i -r -n -v] word [file]");
    let re;
    try { re = new RegExp(pat, flags.has("i") ? "i" : ""); } catch { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags.has("i") ? "i" : ""); }
    const deep = flags.has("r") || flags.has("R");
    const files = deep
      ? (names.length ? names : ["."]).flatMap((n) => {
        const p = resolve(c.cwd, n), k = kindOf(c.all, p);
        if (!k) fail(`${n}: No such file or directory`);
        if (k === "file") return [{ name: n, text: follow(c.all, p)?.content ?? "" }];
        return Object.keys(c.all).sort().filter((x) => x.startsWith(p === "/" ? "/" : p + "/") && !c.all[x].dir && !x.startsWith("/proc/")).map((x) => ({ name: x, text: c.all[x].content ?? "", e: c.all[x] }));
      })
      : inputs(c, names);
    const many = deep || files.length > 1, out = [];
    for (const f of files) {
      const hits = lines(f.text).map((l, i) => [l, i + 1]).filter(([l]) => re.test(l) !== flags.has("v"));
      if (flags.has("l")) { if (hits.length) out.push(f.name); }
      else if (flags.has("c")) out.push((many ? f.name + ":" : "") + hits.length);
      else if (f.e?.bin) { if (hits.length) out.push(`Binary file ${f.name} matches`); }
      else out.push(...hits.map(([l, n]) => (many ? f.name + ":" : "") + (flags.has("n") ? n + ":" : "") + l));
    }
    return out.join("\n");
  },
  find(c, args) {
    const roots = [], tests = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i], v = () => args[++i] ?? fail(`missing value for ${a}`);
      if (a === "-name" || a === "-iname") { const re = globRe(v(), a === "-iname" ? "i" : ""); tests.push((p) => re.test(baseOf(p))); }
      else if (a === "-type") { const t = v(); if (t !== "f" && t !== "d") fail("-type takes f or d"); tests.push((p, e) => (t === "d") === !!e.dir); }
      else if (a === "-user") { const u = v(); tests.push((p, e) => (e.owner ?? "root") === u); }
      else if (a === "-perm") {
        const s = v().replace(/^[-/]/, "");
        const bits = /^[0-7]{1,4}$/.test(s) ? parseInt(s, 8) : parseInt(newMode("0000", s) ?? fail(`invalid mode ${s}`), 8);
        tests.push((p, e) => !e.link && (modeOf(e) & bits) === bits);
      } else if (a.startsWith("-")) fail(`unknown test ${a} (try -name, -type, -user, -perm)`);
      else roots.push(a);
    }
    const out = [];
    for (const r of roots.length ? roots : ["."]) {
      const root = resolve(c.cwd, r);
      if (!kindOf(c.all, root)) fail(`'${r}': No such file or directory`);
      const seen = new Set([root]);
      for (const k of Object.keys(c.all)) {
        if (root !== "/" && !k.startsWith(root + "/")) continue;
        if (k.startsWith("/proc/") && !root.startsWith("/proc")) continue;
        for (let p = k; p !== root && p !== "/"; p = parentOf(p)) seen.add(p);
      }
      out.push(...[...seen].sort().filter((p) => tests.every((t) => t(p, entryOf(c.all, p)))));
    }
    return out.join("\n");
  },
  ps: (c) => table([["USER", "PID", "PPID", "%CPU", "%MEM", "START", "COMMAND"], ...c.s.procs.map((p) => [p.user, p.pid, p.ppid ?? 1, p.cpu ?? "0.0", p.mem ?? "0.1", p.start ?? "", p.cmd])]),
  netstat: (c) => table([["Proto", "Local Address", "Foreign Address", "State", "PID/Program"], ...c.s.conns.map((n) => [n.proto, n.local, n.peer, n.state, `${n.pid}/${n.prog}`])]),
  ss: (c) => RUN.netstat(c),
  who: (c) => (c.s.sessions.length ? table(c.s.sessions.map((x) => [x.user, x.tty, x.since, `(${x.from})`])) : ""),
  last(c, args) {
    const user = args.find((a) => !a.startsWith("-"));
    const rows = c.s.logins.filter((l) => !user || l.user === user).map((l) => [l.user, l.tty, l.from, l.at, l.note ?? ""]);
    return rows.length ? table(rows) : "no logins recorded";
  },
  id(c, [name = "root"]) {
    const u = c.s.users.find((x) => x.name === name) ?? fail(`'${name}': no such user`);
    return `uid=${u.uid}(${u.name}) gid=${u.uid}(${u.name}) groups=${[u.name, ...(u.groups ?? [])].join(",")}`;
  },
  crontab(c, args) {
    const i = args.indexOf("-u"), user = i < 0 ? "root" : args[i + 1];
    if (!args.includes("-l") || !user) fail("usage: crontab -l [-u user]   (this shell only lists schedules)");
    if (!c.s.users.some((u) => u.name === user)) fail(`user '${user}' unknown`);
    return c.all[`/var/spool/cron/crontabs/${user}`]?.content?.replace(/\n$/, "") ?? `no crontab for ${user}`; // a folder moved there has no content
  },
  stat: (c, args) => (args.length ? args : fail("missing file name")).map((n) => {
    const p = resolve(c.cwd, n), k = kindOf(c.all, p);
    if (!k) fail(`cannot stat '${n}': No such file or directory`);
    const e = entryOf(c.all, p);
    return `  File: ${e.link ? `${p} -> ${e.link}` : p}\n  Size: ${sizeOf(e)}  ${e.link ? "symbolic link" : k === "dir" ? "directory" : "regular file"}\nAccess: (${modeOf(e).toString(8).padStart(4, "0")}/${permString(e)})  Uid: ${e.owner ?? "root"}  Gid: ${e.group ?? e.owner ?? "root"}\nModify: ${e.mtime ?? "unknown"}`;
  }).join("\n"),
  file: (c, args) => (args.length ? args : fail("missing file name")).map((n) => {
    const p = resolve(c.cwd, n), k = kindOf(c.all, p);
    if (!k) return `${n}: cannot open (No such file or directory)`;
    const e = entryOf(c.all, p);
    const what = k === "dir" ? "directory" : e.link ? `symbolic link to ${e.link}` : e.type ?? (e.content?.startsWith("#!") ? "POSIX shell script, ASCII text executable" : e.content ? "ASCII text" : "empty");
    return `${n}: ${what}`;
  }).join("\n"),
  strings: (c, args) => inputs(c, opts(args, "a").rest).map((f) => lines(f.text).filter((l) => l.length >= 4).join("\n")).join("\n"),
  sha256sum: (c, args) => inputs(c, args).map((f) => `${sha256(f.text)}  ${f.name || "-"}`).join("\n"),
  base64(c, args) {
    const { flags, rest } = opts(args, "di");
    if (!flags.has("d")) fail("this shell only decodes: base64 -d file, or echo TEXT | base64 -d");
    return unbase64(inputs(c, rest).map((f) => f.text).join("")) ?? fail("invalid input");
  },
  chmod(c, args) {
    const [spec, ...names] = args;
    if (!spec || !names.length) fail("usage: chmod 750 file   or   chmod o-w file");
    for (const n of names) {
      const path = resolve(c.cwd, n);
      if (!kindOf(c.all, path)) fail(`cannot access '${n}': No such file or directory`);
      const mode = newMode(modeOf(entryOf(c.all, path)).toString(8).padStart(4, "0"), spec) ?? fail(`invalid mode: '${spec}'`);
      c.act({ op: "chmod", path, mode });
    }
    return "";
  },
  chown(c, args) {
    const [who, ...names] = args;
    if (!who || !names.length) fail("usage: chown user[:group] file");
    const [owner, group] = who.split(":");
    for (const n of names) c.act({ op: "chown", path: resolve(c.cwd, n), owner, ...(group && { group }) });
    return "";
  },
  kill(c, args) {
    const pids = args.filter((a) => !/^-/.test(a));
    if (!pids.length) fail("usage: kill PID   (find the PID with ps)");
    for (const p of pids) /^\d+$/.test(p) ? c.act({ op: "kill", pid: Number(p) }) : fail(`${p}: arguments must be process IDs`);
    return "";
  },
  rm(c, args) {
    const { flags, rest } = opts(args, "rRfv");
    if (!rest.length) fail("missing file name");
    for (const n of rest) {
      const path = resolve(c.cwd, n);
      if (flags.has("f") && !kindOf(c.all, path)) continue;
      c.act({ op: "rm", path, ...((flags.has("r") || flags.has("R")) && { recursive: true }) });
    }
    return "";
  },
  mv(c, args) {
    const { rest } = opts(args, "fnv");
    if (rest.length < 2) fail("usage: mv file destination");
    const to = resolve(c.cwd, rest.at(-1));
    if (rest.length > 2 && kindOf(c.all, to) !== "dir") fail(`target '${rest.at(-1)}' is not a directory`);
    for (const n of rest.slice(0, -1)) c.act({ op: "mv", from: resolve(c.cwd, n), to });
    return "";
  },
};

/** Expand an unquoted * or ? in the last part of a path; a pattern that matches nothing stays as typed. */
function expand(all, cwd, w) {
  if (w.quoted || !/[*?]/.test(w.t)) return [w.t];
  const slash = w.t.lastIndexOf("/"), dir = w.t.slice(0, slash + 1), re = globRe(w.t.slice(slash + 1));
  const hits = childrenOf(all, resolve(cwd, dir || ".")).filter((n) => re.test(n) && (w.t[slash + 1] === "." || !n.startsWith(".")));
  return hits.length ? hits.map((n) => dir + n) : [w.t];
}

/**
 * Run one command line against the state (which it may change). `env`: {cwd, history}.
 * Returns {out, err, cwd, actions (the changes made, for the Worker), clear?, reset?}.
 */
export function run(s, line, env = {}) {
  const res = { out: "", err: false, cwd: env.cwd ?? "/root", actions: [] };
  const stages = tokenize(line);
  if (typeof stages === "string") return { ...res, out: stages, err: true };
  let stdin = null, name = "";
  try {
    for (const words of stages) {
      if (words[0]?.t === "sudo") words.shift(); // already root here
      if (!words.length) continue;
      name = words[0].t;
      if (!Object.hasOwn(RUN, name)) return { ...res, out: `${name}: command not found. Type help for the list.`, err: true };
      const c = {
        s, res, stdin, cwd: res.cwd, history: env.history ?? [], all: view(s),
        act(a) { const e = apply(s, a); if (e) fail(e.replace(/^\w+: /, "")); res.actions.push(a); c.all = view(s); },
      };
      // find and grep patterns are not file names, so find never expands them.
      const args = words.slice(1).flatMap((w, i) => (name === "find" && words[i]?.t.startsWith("-") ? [w.t] : expand(c.all, c.cwd, w)));
      stdin = RUN[name](c, args);
    }
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    return { ...res, out: `${name}: ${e.message}`, err: true };
  }
  return { ...res, out: stdin ?? "" };
}

/** Tab completion for the last word: {line (extended as far as it is certain), options}. */
export function complete(s, line, cwd) {
  const word = /[^\s|]*$/.exec(line)[0], head = line.slice(0, line.length - word.length);
  const first = !head.trim() || head.trim().endsWith("|") || head.trim() === "man";
  const slash = word.lastIndexOf("/"), dir = word.slice(0, slash + 1), part = word.slice(slash + 1);
  const all = view(s), at = resolve(cwd, dir || ".");
  const options = first && !dir
    ? COMMANDS.map((c) => c[0]).filter((n) => n.startsWith(part)).sort()
    : childrenOf(all, at).filter((n) => n.startsWith(part) && (part.startsWith(".") || !n.startsWith("."))).map((n) => (kindOf(all, resolve(at, n)) === "dir" ? n + "/" : n));
  if (!options.length) return { line, options };
  let common = options[0];
  for (const o of options) while (!o.startsWith(common)) common = common.slice(0, -1);
  const done = options.length === 1 && !common.endsWith("/") ? " " : "";
  return { line: head + dir + common + done, options };
}

/** The names in a folder, for the tap bar on phones. Hidden ones included: a phone cannot type ls -a easily. */
export const namesIn = (s, cwd) => { const all = view(s); return childrenOf(all, cwd).map((n) => (kindOf(all, resolve(cwd, n)) === "dir" ? n + "/" : n)); };

// ---------- weeks, score, share ----------
export const TRIAL_START = "2026-11-30"; // the Monday of trial week 1
const DAY = 864e5;
const monday = (ms) => { const d = Math.floor(ms / DAY); return d - ((d + 3) % 7); }; // day 0 (1970-01-01) was a Thursday
/** ISO week number of the run: 1 in the week of TRIAL_START (and before it), then +1 every Monday 00:00 UTC. */
export const trialWeek = (nowMs, start = TRIAL_START) => Math.max(1, Math.floor((monday(nowMs) - monday(Date.parse(start))) / 7) + 1);

/** Which written trial plays in `week`: that number if it exists, else trial 1 again. `past`: earlier ones, behind the unlock. */
export function trialFor(week, written) {
  const current = written.includes(week) ? week : 1;
  return { week, current, replay: current !== week, past: written.filter((n) => n < week && n !== current).sort((a, b) => a - b) };
}

export const HINT_COST = 0.25; // of the objective's points, per hint
export const TIME_BONUS = 200; // for a finished case, minus 4 a minute
/** Points an objective is worth after `hints` hints. */
export const worth = (points, hints) => Math.round(points * (1 - HINT_COST * Math.min(3, hints)));
/** {total, solved, minutes, bonus} from the objectives [{id, points}], progress {solved: {id: hintsUsed}} and the elapsed ms. */
export function scoreOf(objectives, solved, ms) {
  const done = objectives.filter((o) => Object.hasOwn(solved, o.id));
  const minutes = Math.max(0, Math.floor(ms / 60000));
  const bonus = done.length === objectives.length ? Math.max(0, TIME_BONUS - 4 * minutes) : 0;
  return { total: done.reduce((n, o) => n + worth(o.points, solved[o.id]), 0) + bonus, solved: done.length, minutes, bonus };
}

/** Four short lines: title, score, one mark per objective (full: no hints, half: hints, cross: open), link. No answers. */
export function trialShare(number, objectives, solved, ms, score = null) {
  const r = score ? { ...score, solved: Object.keys(solved).length } : scoreOf(objectives, solved, ms); // `score`: the server's, for a device on the board
  const marks = objectives.map((o) => (!Object.hasOwn(solved, o.id) ? "✕" : solved[o.id] ? "◑" : "●")).join("");
  return [`Exploitle #${number}`, `${r.total} · ${r.solved}/${objectives.length} · ${r.minutes}m`, marks, "https://zero.lookit.space/#exploitle"].join("\n");
}
