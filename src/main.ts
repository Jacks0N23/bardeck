/**
 * Bar Deck: a Stream Deck on the BUSY Bar.
 *
 * The wheel goes through the actions the companion on your computer offers, OK runs the one on screen, Start reads
 * the list again, Back quits. The bar only names an action by its id; what it does is set on the computer.
 */
import { textWidth } from "@busy-app/busy-lib";
import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import manifest from "./appmeta/manifest.json";

const APP = manifest.id;

/** The bar ends a request after 5 s without data; the companion answers at once, so this is only the first HTTP hop. */
const RESULT_MS = 1500;
/** A label longer than the screen scrolls; this keeps a label from taking much of the heap. */
const MAX_LABEL = 40;
/** Scrolling of a label that does not fit: pixels per minute, pause before the first pass and between passes. */
const SCROLL = { scroll_rate: 1800, scroll_start_delay: 1000, scroll_repeat_delay: 2000 };

/**
 * A text that fits stays centered; one that does not gets a box of `width` and scrolls inside it.
 * (A text with a box is drawn from the box's left edge, so a short one would no longer be centered.)
 */
function fitOrScroll(text: string, font: "bold" | "large", width: number): Record<string, unknown> {
  let wide = text.length * 7 > width;
  try {
    wide = textWidth(text, font) > width;
  } catch (err) {
    report(err);
  }
  return wide ? { width, ...SCROLL } : {};
}
/** The list is read again this often while the app is open, so an edit of actions.json shows up by itself. */
const REFRESH_MS = 5 * 60_000;
/** Where the last list is kept, so the menu is there at once on the next launch. */
const CACHE_KEY = "actions";

const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF66";
const GREEN = "#3DDC84FF";
const RED = "#FF4D4DFF";
const YELLOW = "#FFD24AFF";
const CLEAR = "#00000000";

interface Action {
  readonly id: string;
  readonly label: string;
  /** #RRGGBB. */
  readonly color: string;
}

type Flash = { text: string; color: string };

type Element = { id: string; type: string } & Record<string, unknown>;

function report(err: unknown): void {
  console.error(`${APP}: ${String((err as Error)?.message ?? err)}`);
}

function readCache(): Action[] {
  try {
    const text = localStorage.getItem(CACHE_KEY);
    return text ? parseActions(JSON.parse(text)) : [];
  } catch {
    return [];
  }
}

function writeCache(actions: Action[]): void {
  const text = JSON.stringify({ actions });
  try {
    if (localStorage.getItem(CACHE_KEY) !== text) localStorage.setItem(CACHE_KEY, text);
  } catch (err) {
    report(err);
  }
}

/** Keeps only well-formed entries: the list comes from the network. */
function parseActions(doc: unknown): Action[] {
  const list = (doc as { actions?: unknown } | null)?.actions;
  if (!Array.isArray(list)) return [];
  const out: Action[] = [];
  for (const item of list.slice(0, 24)) {
    const a = item as Partial<Action>;
    if (typeof a?.id !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(a.id)) continue;
    const label = typeof a.label === "string" && a.label ? a.label.replace(/[^\x20-\x7E]/g, "?").slice(0, MAX_LABEL) : a.id;
    const color = typeof a.color === "string" && /^#[0-9A-Fa-f]{6}$/.test(a.color) ? a.color : "#FFFFFF";
    out.push({ id: a.id, label, color });
  }
  return out;
}

class App {
  private host = "";
  private token = "";
  private actions: Action[] = readCache();
  private index = 0;
  /** null: the computer answered last time; otherwise what went wrong. */
  private problem: string | null = null;
  private loading = true;
  private flash: Flash | undefined;
  private running = false;
  private stopped = false;

  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly refresher = setInterval(() => void this.refresh().catch(report), REFRESH_MS);
  private readonly unbind = listen("input", (event) => this.onInput(event));

  private drawing = false;
  private redraw = false;

  start(): void {
    this.draw();
    void this.begin().catch(report);
  }

  private async begin(): Promise<void> {
    const values = (await loadValues()) ?? {};
    this.host = String(values.host ?? "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
    this.token = String(values.token ?? "").trim();
    await this.refresh();
  }

  private base(): string {
    // A bare IP gets the companion's default port.
    return `http://${/:\d+$/.test(this.host) ? this.host : `${this.host}:8765`}`;
  }

  /** Reads the list of actions from the companion. */
  private async refresh(): Promise<void> {
    if (this.stopped) return;
    if (!this.host || !this.token) {
      this.loading = false;
      this.problem = "setup";
      this.draw();
      return;
    }
    this.loading = true;
    this.draw();
    try {
      const res = await fetch(`${this.base()}/actions`, { headers: { "X-Token": this.token } });
      if (res.status === 401) throw new Error("token");
      if (!res.ok) throw new Error(`status ${res.status}`);
      const actions = parseActions(await res.json());
      const current = this.actions[this.index]?.id;
      this.actions = actions;
      const at = actions.findIndex((a) => a.id === current);
      this.index = at >= 0 ? at : Math.min(this.index, Math.max(0, actions.length - 1));
      this.problem = actions.length ? null : "empty";
      writeCache(actions);
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      console.log(`${APP}: list: ${message}`);
      this.problem = message === "token" ? "token" : "offline";
    } finally {
      this.loading = false;
      this.draw();
    }
  }

  /** Asks the companion to run the action on screen. */
  private async run(): Promise<void> {
    const action = this.actions[this.index];
    if (!action || this.running) return;
    if (!this.host || !this.token) return this.show({ text: "SETUP", color: YELLOW });
    this.running = true;
    this.show({ text: "RUN...", color: YELLOW }, 0);
    try {
      const res = await fetch(`${this.base()}/run/${action.id}`, {
        method: "POST",
        headers: { "X-Token": this.token },
      });
      if (res.status === 401) {
        this.problem = "token";
        this.show({ text: "TOKEN?", color: RED });
      } else if (res.status === 404) {
        this.show({ text: "GONE", color: RED });
        void this.refresh().catch(report);
      } else if (!res.ok) {
        this.show({ text: "FAILED", color: RED });
      } else {
        this.problem = null;
        this.show({ text: "DONE", color: GREEN });
      }
    } catch (err) {
      console.log(`${APP}: run ${action.id}: ${String((err as Error)?.message ?? err)}`);
      this.problem = "offline";
      this.show({ text: "NO PC", color: RED });
    } finally {
      this.running = false;
    }
  }

  /** Puts a word over the label for a moment; 0 keeps it until the next one. */
  private show(flash: Flash, ms = RESULT_MS): void {
    if (this.flashTimer !== undefined) clearTimeout(this.flashTimer);
    this.flashTimer = undefined;
    this.flash = flash;
    this.draw();
    if (ms > 0) {
      this.flashTimer = setTimeout(() => {
        this.flashTimer = undefined;
        this.flash = undefined;
        this.draw();
      }, ms);
    }
  }

  private onInput(event: { key: string; action: string; delta?: number }): void {
    if (this.stopped) return;
    if (event.key === "back" && event.action === "short") return this.stop();
    if (event.key === "encoder") {
      const n = this.actions.length;
      if (n === 0) return;
      this.index = (this.index + (event.delta ?? (event.action === "clockwise" ? 1 : -1)) + n) % n;
      if (!this.running) {
        if (this.flashTimer !== undefined) clearTimeout(this.flashTimer);
        this.flashTimer = undefined;
        this.flash = undefined;
      }
      this.draw();
      return;
    }
    if (event.action !== "short") return;
    if (event.key === "ok") void this.run().catch(report);
    if (event.key === "start") void this.refresh().catch(report);
  }

  private stop(): void {
    this.stopped = true;
    clearInterval(this.refresher);
    if (this.flashTimer !== undefined) clearTimeout(this.flashTimer);
    // The unbind is the last handle: schedule it so the input callback returns first.
    setTimeout(this.unbind, 0);
  }

  /** The whole frame for both displays. */
  private frame(): Element[] {
    const action = this.actions[this.index];

    // Nothing to show yet: say why, and what to do.
    if (!action) {
      const [title, hint, color] =
        this.loading ? ["LOADING", "", WHITE]
        : this.problem === "setup" ? ["SETUP", "address + token", YELLOW]
        : this.problem === "token" ? ["TOKEN?", "check in Setup", RED]
        : this.problem === "empty" ? ["NO ACTIONS", "edit actions.json", YELLOW]
        : ["NO PC", "start companion", RED];
      return [
        { id: "strip", type: "rectangle", x: 0, y: 0, width: 2, height: 16, fill: "solid", fill_colors: [color], border_width: 0 },
        { id: "label", type: "text", text: title, font: "bold", color, x: 37, y: hint ? 5 : 8, align: "center" },
        { id: "hint", type: "text", text: hint || " ", font: "tiny", color: DIM, x: 37, y: 13, align: "center" },
        { id: "pos", type: "rectangle", x: 0, y: 15, width: 1, height: 1, fill: "solid", fill_colors: [CLEAR], border_width: 0 },
        ...this.back(title, hint || "Bar Deck"),
      ];
    }

    const color = `${action.color}FF`;
    const text = this.flash?.text ?? action.label;
    const textColor = this.flash?.color ?? WHITE;
    const n = this.actions.length;
    // A segment along the bottom edge says where in the list we are.
    const seg = Math.max(2, Math.floor(70 / n));
    const offline = this.problem === "offline" || this.problem === "token";
    return [
      { id: "strip", type: "rectangle", x: 0, y: 0, width: 2, height: 16, fill: "solid", fill_colors: [color], border_width: 0 },
      {
        id: "label",
        type: "text",
        text,
        font: "bold",
        color: textColor,
        // The box between the stripe and the corner dot; a text wider than it scrolls.
        ...fitOrScroll(text, "bold", 64),
        x: 37,
        y: 7,
        align: "center",
      },
      // A dim dot in the corner while the computer does not answer; the cached menu stays usable.
      { id: "hint", type: "text", text: offline ? "." : " ", font: "tiny", color: RED, x: 71, y: 0, align: "top_right" },
      {
        id: "pos",
        type: "rectangle",
        x: 2 + Math.floor((this.index * (70 - seg)) / Math.max(1, n - 1)),
        y: 15,
        width: seg,
        height: 1,
        fill: "solid",
        fill_colors: [n > 1 ? DIM : CLEAR],
        border_width: 0,
      },
      ...this.back(text, `${this.index + 1}/${n}  OK to run`),
    ];
  }

  /** The back display faces the room: the action in large letters. Its right 12 px are the status bar. */
  private back(title: string, sub: string): Element[] {
    return [
      { id: "b_name", type: "text", display: "back", text: "BAR DECK", font: "tiny", color: DIM, x: 74, y: 6, align: "center" },
      { id: "b_title", type: "text", display: "back", text: title, font: "large", color: WHITE, ...fitOrScroll(title, "large", 140), x: 74, y: 40, align: "center" },
      { id: "b_sub", type: "text", display: "back", text: sub, font: "small", color: DIM, x: 74, y: 70, align: "center" },
    ];
  }

  /** One draw request at a time; changes that come in meanwhile go out in the next one. */
  private draw(): void {
    if (this.stopped) return;
    if (this.drawing) {
      this.redraw = true;
      return;
    }
    this.drawing = true;
    const elements = this.frame();
    void device
      .DisplayDraw({ application_name: APP, priority: 50, elements: elements as never })
      .catch(report)
      .finally(() => {
        this.drawing = false;
        if (this.redraw) {
          this.redraw = false;
          this.draw();
        }
      });
  }
}

function main(): void {
  new App().start();
}

main();
