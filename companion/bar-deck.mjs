#!/usr/bin/env node
// Bar Deck companion: runs on your Mac and does what the BUSY Bar asks for.
//
// The bar only ever names an action by its id. What each id does lives here, in actions.json, so nobody on the
// network can make this computer run anything that is not in that file.
//
//   node bar-deck.mjs            start the companion (prints the address and token to enter on the bar)
//   node bar-deck.mjs --test id  run one action right here, without the bar
//
// No dependencies: Node 18 or newer.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOME_DIR = process.env.BAR_DECK_HOME ?? join(homedir(), ".bar-deck");
const ACTIONS_FILE = process.env.BAR_DECK_ACTIONS ?? join(HOME_DIR, "actions.json");
const TOKEN_FILE = join(HOME_DIR, "token");
const PORT = Number(process.env.BAR_DECK_PORT ?? 8765);
/** The bar reads the list into a 128 KiB heap and draws on a 72 px screen: keep both small. */
const MAX_ACTIONS = 24;
const MAX_LABEL = 14;

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

function ensureFiles() {
  mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  if (!existsSync(ACTIONS_FILE)) {
    copyFileSync(join(HERE, "actions.example.json"), ACTIONS_FILE);
    log(`Created ${ACTIONS_FILE} from the example. Edit it to make your own buttons.`);
  }
  if (!existsSync(TOKEN_FILE)) {
    // Letters and digits only, short enough to type in the bar's web page.
    const token = randomBytes(9).toString("base64url").replace(/[-_]/g, "x");
    writeFileSync(TOKEN_FILE, token + "\n", { mode: 0o600 });
  }
  return readFileSync(TOKEN_FILE, "utf8").trim();
}

/** Reads actions.json again on every request, so an edit shows up on the bar after Start, with no restart. */
function loadActions() {
  const doc = JSON.parse(readFileSync(ACTIONS_FILE, "utf8"));
  const list = Array.isArray(doc) ? doc : doc.actions;
  if (!Array.isArray(list)) throw new Error(`${ACTIONS_FILE}: expected {"actions": [...]}`);
  const seen = new Set();
  return list.slice(0, MAX_ACTIONS).map((a, i) => {
    const id = String(a.id ?? "");
    if (!/^[a-z0-9_-]{1,32}$/i.test(id)) throw new Error(`action ${i + 1}: id must be 1-32 letters, digits, - or _`);
    if (seen.has(id)) throw new Error(`action ${id}: id used twice`);
    seen.add(id);
    if (!["open", "terminal", "shell"].includes(a.type)) throw new Error(`action ${id}: type must be open, terminal or shell`);
    if (typeof a.target !== "string" || !a.target) throw new Error(`action ${id}: target is missing`);
    return a;
  });
}

/** What the bar gets: only what it draws, ASCII, short. */
function publicList(actions) {
  return actions.map((a) => ({
    id: a.id,
    label: String(a.label ?? a.id).replace(/[^\x20-\x7E]/g, "?").slice(0, MAX_LABEL),
    color: /^#[0-9A-Fa-f]{6}$/.test(a.color ?? "") ? a.color.toUpperCase() : "#FFFFFF",
  }));
}

function appleScriptString(s) {
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

/** Starts the action and returns at once: the bar gives up on a request after 5 s without an answer. */
function runAction(action) {
  let cmd;
  let args;
  switch (action.type) {
    case "open":
      // An app name ("Slack"), a URL or a path: whatever macOS `open` takes.
      cmd = "open";
      args = /^[A-Za-z][\w .-]*$/.test(action.target) && !action.target.includes("/") && !action.target.includes(".")
        ? ["-a", action.target]
        : [expandHome(action.target)];
      break;
    case "terminal": {
      // A new Terminal window that runs the command, e.g. a fresh Claude Code session in a project.
      const app = action.app === "iTerm" ? "iTerm" : "Terminal";
      const command = action.cwd ? `cd ${shellQuote(expandHome(action.cwd))} && ${action.target}` : action.target;
      const script = app === "iTerm"
        ? `tell application "iTerm" to create window with default profile command ${appleScriptString(`/bin/zsh -lic ${shellQuote(command + "; exec zsh -l")}`)}`
        : `tell application "Terminal"\nactivate\ndo script ${appleScriptString(command)}\nend tell`;
      cmd = "osascript";
      args = ["-e", script];
      break;
    }
    case "shell":
      // Runs in the background, in your login shell, without a window.
      cmd = "/bin/zsh";
      args = ["-lc", action.target];
      break;
  }
  const child = spawn(cmd, args, {
    cwd: action.cwd ? expandHome(action.cwd) : homedir(),
    detached: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d).length > 2000 && (err = err.slice(-2000)));
  child.on("error", (e) => log(`! ${action.id}: ${e.message}`));
  child.on("exit", (code) => {
    if (code) log(`! ${action.id} ended with code ${code}${err ? `: ${err.trim()}` : ""}`);
  });
  child.unref();
}

function expandHome(p) {
  if (p === "~") return homedir();
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
}

function shellQuote(s) {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/** Loopback, private ranges (home Wi-Fi), link-local, and the BUSY Bar's USB link. Nothing from the internet. */
function isLocal(address) {
  const a = (address ?? "").replace(/^::ffff:/, "");
  return (
    a === "::1" ||
    /^127\./.test(a) ||
    /^10\./.test(a) ||
    /^192\.168\./.test(a) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(a) ||
    /^169\.254\./.test(a) ||
    /^f[cd]/i.test(a) ||
    /^fe80:/i.test(a)
  );
}

function sameToken(given, token) {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  // No empty header values: on old firmware they restart the bar.
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), Connection: "close" });
  res.end(text);
}

function serve(token) {
  const server = createServer((req, res) => {
    const from = req.socket.remoteAddress;
    if (!isLocal(from)) return send(res, 403, { error: "local network only" });

    const url = new URL(req.url ?? "/", "http://bar-deck");
    if (url.pathname === "/ping") return send(res, 200, { ok: true });
    if (!sameToken(req.headers["x-token"] ?? url.searchParams.get("token"), token)) {
      log(`! wrong token from ${from}`);
      return send(res, 401, { error: "wrong token" });
    }

    let actions;
    try {
      actions = loadActions();
    } catch (e) {
      log(`! ${e.message}`);
      return send(res, 500, { error: "bad actions.json" });
    }

    if (req.method === "GET" && url.pathname === "/actions") {
      return send(res, 200, { actions: publicList(actions) });
    }

    const run = url.pathname.match(/^\/run\/([A-Za-z0-9_-]{1,32})$/);
    if (req.method === "POST" && run) {
      const action = actions.find((a) => a.id === run[1]);
      if (!action) return send(res, 404, { error: "no such action" });
      try {
        runAction(action);
        log(`> ${action.id} (${action.type}) from ${from}`);
        return send(res, 200, { ok: true });
      } catch (e) {
        log(`! ${action.id}: ${e.message}`);
        return send(res, 500, { error: "could not start" });
      }
    }

    send(res, 404, { error: "not found" });
  });

  server.listen(PORT, "0.0.0.0", () => {
    const addrs = Object.entries(networkInterfaces())
      .flatMap(([name, list]) => (list ?? []).map((i) => ({ name, ...i })))
      .filter((i) => i.family === "IPv4" && !i.internal);
    log(`Bar Deck companion is listening on port ${PORT}.`);
    log(`Actions: ${ACTIONS_FILE}`);
    console.log("\nIn the BUSY Bar's web page (Apps > Bar Deck > Setup), enter:");
    console.log(`  Computer address: ${addrs.length ? addrs.map((i) => `${i.address}:${PORT}  (${i.name})`).join("\n                    ") : `<this Mac's IP>:${PORT}`}`);
    console.log(`  Token:            ${token}\n`);
  });
}

const token = ensureFiles();
const testAt = process.argv.indexOf("--test");
if (testAt > 0) {
  const id = process.argv[testAt + 1];
  const action = loadActions().find((a) => a.id === id);
  if (!action) {
    console.error(`No action "${id}" in ${ACTIONS_FILE}`);
    process.exit(1);
  }
  runAction(action);
  log(`> ${id} started`);
} else {
  serve(token);
}
