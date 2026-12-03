import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { COMMANDS, apply, boot, complete, namesIn, newMode, resolve, run, scoreOf, sha256, tokenize, trialFor, trialShare, trialWeek, unbase64, worth } from "../public/box-logic.js";

const MACHINE = {
  host: "t1",
  files: {
    "/root/note.txt": { content: "alpha\nBeta\ngamma\n", mtime: "2026-11-30 10:00" },
    "/root/.hide": { content: "secret\n" },
    "/var/log/a.log": { content: "ok one\nfail two\n" },
    "/var/spool/cron/crontabs/root": { content: "0 1 * * * /bin/true\n" },
    "/opt/run.sh": { content: "#!/bin/sh\necho hi\n", mode: "0777" },
    "/opt/blob": { content: "xx\nconnect here\n", bin: true, type: "ELF 64-bit LSB executable", mode: "0755", owner: "bob" },
    "/etc/b64": { content: "aGVsbG8gYm94\n" },
    "/var/quarantine": { dir: true, mode: "0700" },
  },
  procs: [{ pid: 1, user: "root", cmd: "/sbin/init" }, { pid: 42, user: "bob", cmd: "blob -q", exe: "/opt/blob" }],
  conns: [{ proto: "tcp", local: "10.0.0.2:5000", peer: "203.0.113.9:443", state: "ESTABLISHED", pid: 42, prog: "blob" }],
  users: [{ name: "root", uid: 0 }, { name: "bob", uid: 1001, groups: ["staff"] }],
  sessions: [{ user: "bob", tty: "pts/0", from: "203.0.113.9", since: "2026-11-30 09:00" }],
  logins: [{ user: "bob", tty: "pts/0", from: "203.0.113.9", at: "Nov 30 09:00" }, { user: "root", tty: "tty1", from: "console", at: "Nov 29 08:00" }],
};
const sh = (line, cwd = "/root", s = boot(MACHINE)) => run(s, line, { cwd, history: ["ls", line] });
const out = (line, cwd) => sh(line, cwd).out;

test("resolve and tokenize", () => {
  assert.equal(resolve("/var/log", "../x/./y"), "/var/x/y");
  assert.equal(resolve("/var", "~/a"), "/root/a");
  assert.equal(resolve("/", "../../.."), "/");
  assert.deepEqual(tokenize("grep 'a b' f | head").map((s) => s.map((w) => w.t)), [["grep", "a b", "f"], ["head"]]);
  assert.match(tokenize("cat 'x"), /unclosed/);
  assert.match(tokenize("cat x > y"), /one command/);
  assert.match(tokenize("cat x |"), /missing a command/);
});

test("help and man cover every command; unknown commands say so", () => {
  for (const [name] of COMMANDS) {
    assert.match(out("help"), new RegExp(`^${name}\\b`, "m"));
    assert.ok(out(`man ${name}`).startsWith(`${name}: `));
  }
  assert.equal(sh("man nope").err, true);
  assert.equal(sh("man").err, true);
  assert.match(out("sudo rm-all"), /command not found/);
  assert.equal(sh("constructor").err, true);
  assert.equal(sh("toString").err, true);
  assert.equal(out(""), "");
});

test("every command in the list runs", () => {
  for (const [name] of COMMANDS) assert.doesNotMatch(out(name), /command not found/, name);
});

test("ls, cd, pwd", () => {
  assert.equal(out("ls"), "note.txt");
  assert.equal(out("ls -a"), ".hide\nnote.txt");
  assert.match(out("ls -la /opt"), /-rwxrwxrwx\s+root\s+root.*run\.sh/);
  assert.match(out("ls -l /proc/42/exe"), /-> \/opt\/blob/);
  assert.match(out("ls /var"), /quarantine\/$/m);
  assert.equal(sh("ls /nope").err, true);
  assert.equal(sh("ls -z").err, true);
  assert.equal(sh("cd /var/log").cwd, "/var/log");
  assert.equal(sh("cd", "/var").cwd, "/root");
  assert.match(out("cd note.txt"), /Not a directory/);
  assert.equal(out("pwd", "/var"), "/var");
});

test("cat, head, tail, echo, globs, pipes", () => {
  assert.equal(out("cat note.txt"), "alpha\nBeta\ngamma");
  assert.equal(out("head -n 1 note.txt"), "alpha");
  assert.equal(out("head -2 note.txt"), "alpha\nBeta");
  assert.equal(out("tail -n1 note.txt"), "gamma");
  assert.equal(out("tail -n 0 note.txt"), "");
  assert.equal(out("cat note.txt | tail -n 1"), "gamma");
  assert.equal(out("cat /var/log/*.log"), "ok one\nfail two");
  assert.equal(out("echo hi there"), "hi there");
  assert.match(out("cat /opt/blob"), /strings/);
  assert.match(out("cat /var"), /Is a directory/);
  assert.match(out("cat"), /missing file/);
});

test("grep", () => {
  assert.equal(out("grep beta note.txt"), "");
  assert.equal(out("grep -i beta note.txt"), "Beta");
  assert.equal(out("grep -vn a note.txt"), "");
  assert.equal(out("grep -v alpha note.txt"), "Beta\ngamma");
  assert.equal(out("grep -rn fail /var/log"), "/var/log/a.log:2:fail two");
  assert.equal(out("grep -rl secret /root"), "/root/.hide");
  assert.equal(out("grep -c a note.txt"), "3");
  assert.equal(out("ps | grep blob | grep -c bob"), "1");
  assert.match(out("grep -r connect /opt"), /Binary file \/opt\/blob matches/);
  assert.equal(out("grep '(' note.txt"), ""); // not a valid regex: searched as text
  assert.equal(sh("grep").err, true);
});

test("find", () => {
  assert.equal(out("find /opt -name '*.sh'"), "/opt/run.sh");
  assert.equal(out("find /opt -name *.sh", "/opt"), "/opt/run.sh");
  assert.equal(out("find / -type f -perm -o+w"), "/opt/run.sh");
  assert.equal(out("find / -type f -perm -002"), "/opt/run.sh");
  assert.equal(out("find / -user bob"), "/opt/blob");
  assert.equal(out("find /var -type d -name quarantine"), "/var/quarantine");
  assert.doesNotMatch(out("find /"), /^\/proc\//m);
  assert.equal(sh("find /nope").err, true);
  assert.equal(sh("find / -delete").err, true);
  assert.equal(sh("find / -name").err, true);
});

test("process, network and account tables", () => {
  assert.match(out("ps aux"), /bob\s+42\s+1.*blob -q/);
  for (const c of ["netstat -tunap", "ss -tulpn"]) assert.match(out(c), /203\.0\.113\.9:443\s+ESTABLISHED\s+42\/blob/);
  assert.match(out("who"), /bob\s+pts\/0.*\(203\.0\.113\.9\)/);
  assert.match(out("last"), /root/);
  assert.doesNotMatch(out("last bob"), /root/);
  assert.equal(out("last nobody"), "no logins recorded");
  assert.equal(out("id bob"), "uid=1001(bob) gid=1001(bob) groups=bob,staff");
  assert.equal(sh("id zed").err, true);
  assert.equal(out("whoami"), "root");
  assert.equal(out("crontab -l"), "0 1 * * * /bin/true");
  assert.equal(out("crontab -l -u bob"), "no crontab for bob");
  assert.equal(sh("crontab -r").err, true);
  assert.equal(sh("crontab -l -u zed").err, true);
});

test("stat, file, strings, sha256sum, base64", () => {
  assert.match(out("stat /opt/run.sh"), /0777\/-rwxrwxrwx/);
  assert.equal(sh("stat /nope").err, true);
  assert.match(out("file /opt/blob /opt/run.sh note.txt"), /ELF[\s\S]*shell script[\s\S]*ASCII text/);
  assert.equal(out("strings /opt/blob"), "connect here");
  const want = createHash("sha256").update("xx\nconnect here\n").digest("hex");
  assert.equal(out("sha256sum /opt/blob"), `${want}  /opt/blob`);
  assert.ok(out("sha256sum /proc/42/exe").startsWith(want));
  assert.equal(out("base64 -d /etc/b64"), "hello box");
  assert.equal(out("echo aGVsbG8= | base64 -d"), "hello");
  assert.equal(sh("base64 -d /opt/run.sh").err, true);
  assert.equal(sh("base64 note.txt").err, true);
  assert.equal(unbase64("!!"), null);
});

test("sha256 matches node:crypto at every block boundary", () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const t = "aé".repeat(n);
    assert.equal(sha256(t), createHash("sha256").update(t).digest("hex"), String(n));
  }
});

test("history, clear, reset", () => {
  assert.match(out("history"), /1 {2}ls\n\s+2 {2}history/);
  assert.equal(sh("clear").clear, true);
  assert.equal(sh("reset").reset, true);
});

test("chmod and chown change the file and report the action", () => {
  assert.equal(newMode("0777", "o-w"), "0775");
  assert.equal(newMode("0777", "go-w,u-x"), "0655");
  assert.equal(newMode("0700", "a+r"), "0744");
  assert.equal(newMode("0777", "o=r"), "0774");
  assert.equal(newMode("0644", "750"), "0750");
  assert.equal(newMode("0644", "q+z"), null);
  const s = boot(MACHINE);
  assert.deepEqual(sh("chmod o-w /opt/run.sh", "/root", s).actions, [{ op: "chmod", path: "/opt/run.sh", mode: "0775" }]);
  assert.equal(s.files["/opt/run.sh"].mode, "0775");
  assert.deepEqual(sh("chown bob:bob /opt/run.sh", "/root", s).actions, [{ op: "chown", path: "/opt/run.sh", owner: "bob", group: "bob" }]);
  assert.equal(sh("chown zed /opt/run.sh", "/root", s).err, true);
  assert.equal(sh("chmod zz /opt/run.sh", "/root", s).err, true);
  assert.equal(sh("chmod 700 /nope", "/root", s).err, true);
  assert.equal(MACHINE.files["/opt/run.sh"].mode, "0777"); // boot() copies
});

test("kill removes the process and its connections", () => {
  const s = boot(MACHINE);
  assert.deepEqual(sh("kill -9 42", "/root", s).actions, [{ op: "kill", pid: 42 }]);
  assert.doesNotMatch(sh("ps", "/root", s).out, /blob/);
  assert.doesNotMatch(sh("netstat", "/root", s).out, /blob/);
  assert.equal(sh("ls /proc/42/exe", "/root", s).err, true);
  assert.equal(sh("kill 42", "/root", s).err, true);
  assert.equal(sh("kill 1", "/root", s).err, true);
  assert.equal(sh("kill blob", "/root", s).err, true);
});

test("mv and rm", () => {
  const s = boot(MACHINE);
  assert.deepEqual(sh("mv /opt/blob /var/quarantine/", "/root", s).actions, [{ op: "mv", from: "/opt/blob", to: "/var/quarantine" }]);
  assert.ok(s.files["/var/quarantine/blob"] && !s.files["/opt/blob"]);
  sh("rm /opt/run.sh", "/root", s);
  assert.equal(sh("ls /opt", "/root", s).out, ""); // an emptied folder stays
  assert.equal(sh("rm /var/log", "/root", s).err, true);
  assert.equal(sh("rm -r /var/log", "/root", s).err, false);
  assert.equal(sh("rm -f /nope", "/root", s).err, false);
  assert.equal(sh("rm /nope", "/root", s).err, true);
  assert.equal(sh("rm -rf /", "/root", s).err, true);
  assert.equal(sh("rm /proc/1/cmdline", "/root", s).err, true);
  assert.equal(sh("mv note.txt /no/such/place", "/root", s).err, true);
  assert.equal(sh("mv /var /var/quarantine", "/root", s).err, true);
});

test("apply rejects anything that is not a well-formed action", () => {
  const s = boot(MACHINE);
  for (const a of [null, 1, {}, { op: "x", path: "/root/note.txt" }, { op: "rm" }, { op: "rm", path: "note.txt" }, { op: "rm", path: "/root/../root/note.txt" },
    { op: "rm", path: "__proto__" }, { op: "rm", path: "/__proto__" }, { op: "chmod", path: "/root/note.txt", mode: "999" }, { op: "chown", path: "/root/note.txt", owner: "zed" },
    { op: "mv", from: "/root/note.txt", to: 5 }, { op: "kill", pid: "42" }]) assert.notEqual(apply(s, a), "", JSON.stringify(a));
  assert.deepEqual(boot(MACHINE), s);
});

test("completion and the tap names", () => {
  const s = boot(MACHINE);
  assert.equal(complete(s, "gre", "/root").line, "grep ");
  assert.equal(complete(s, "cat no", "/root").line, "cat note.txt ");
  assert.equal(complete(s, "ls /var/lo", "/root").line, "ls /var/log/");
  assert.deepEqual(complete(s, "s", "/root").options, ["sha256sum", "ss", "stat", "strings"]);
  assert.equal(complete(s, "cat zz", "/root").line, "cat zz");
  assert.deepEqual(namesIn(s, "/root"), [".hide", "note.txt"]);
});

test("weeks and which trial plays", () => {
  const at = (d) => trialWeek(Date.parse(d), "2026-11-30");
  assert.equal(at("2026-11-01T00:00:00Z"), 1);
  assert.equal(at("2026-12-06T23:59:59Z"), 1);
  assert.equal(at("2026-12-07T00:00:00Z"), 2);
  assert.equal(at("2027-01-04T00:00:00Z"), 6);
  assert.deepEqual(trialFor(1, [1]), { week: 1, current: 1, replay: false, past: [] });
  assert.deepEqual(trialFor(3, [1]), { week: 3, current: 1, replay: true, past: [] });
  assert.deepEqual(trialFor(2, [1, 2, 3]), { week: 2, current: 2, replay: false, past: [1] });
  assert.deepEqual(trialFor(4, [1, 2]), { week: 4, current: 1, replay: true, past: [2] });
});

test("score and share text", () => {
  const obj = [{ id: "a", points: 100 }, { id: "b", points: 100 }, { id: "c", points: 100 }];
  assert.equal(worth(100, 0), 100);
  assert.equal(worth(100, 3), 25);
  assert.equal(worth(100, 9), 25);
  assert.deepEqual(scoreOf(obj, { a: 0, b: 2 }, 5 * 60000), { total: 150, solved: 2, minutes: 5, bonus: 0 });
  assert.deepEqual(scoreOf(obj, { a: 0, b: 0, c: 0 }, 10 * 60000), { total: 460, solved: 3, minutes: 10, bonus: 160 });
  assert.equal(scoreOf(obj, { a: 0, b: 0, c: 0 }, 999 * 60000).bonus, 0);
  assert.equal(trialShare(1, obj, { a: 0, b: 2 }, 5 * 60000), "Exploitle #1\n150 · 2/3 · 5m\n●◑✕\nhttps://zero.lookit.space/#exploitle");
});

test("crontab: a folder moved into the crontab folder does not crash the shell", () => {
  const s = boot({ host: "h", files: { "/var/spool/cron/crontabs/root": { content: "x\n" }, "/tmp/d": { dir: true } }, users: [{ name: "root", uid: 0 }, { name: "bob", uid: 1 }] });
  assert.equal(run(s, "mv /tmp/d /var/spool/cron/crontabs/bob").err, false);
  assert.equal(run(s, "crontab -l -u bob").out, "no crontab for bob");
});
