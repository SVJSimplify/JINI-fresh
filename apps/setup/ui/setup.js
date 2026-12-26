// The window of Jini's setup. It only shows: installing is done by the plain setup inside, and what is said here about
// how far it is comes from what is really on the disk.
const $ = (id) => document.getElementById(id);
const tauri = window.__TAURI__;
const ask = (cmd, args) => tauri.core.invoke(cmd, args);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
let info = { version: "", folder: "", megabytes: 0, had: null, running: false };
let at = "ready";
/** How far it really is, and how far it is shown: the genie glides, it does not jump. */
let real = 0;
let seen = 0;

const PAGES = {
  ready: () => ({
    title: info.had ? "A newer Jini is here" : "There is a genie in this lamp",
    says: info.had ? `You have ${info.had}, this is ${info.version}. Your chats and settings stay.${info.running ? " Jini closes for a moment." : ""}` : `Talk to Jini, and it gets things done on this PC. Takes ${info.megabytes} MB.`,
    go: info.had ? "Update Jini" : "Install Jini"
  }),
  busy: () => ({ title: info.had ? "Trading up" : "Coming out of the lamp", says: "Getting ready" }),
  done: () => ({ title: "Here I am", says: "Opening Jini" }),
  failed: (why) => ({ title: "Stuck in the lamp", says: why, go: "Try again" })
};

async function turn(to, why) {
  const main = document.querySelector("main");
  if (at !== to && !still) {
    main.classList.add("turn");
    await new Promise((r) => setTimeout(r, 240));
  }
  at = to;
  document.body.dataset.at = to;
  const p = PAGES[to](why);
  $("title").textContent = p.title;
  $("says").textContent = p.says;
  $("go").hidden = !p.go;
  $("go").textContent = p.go ?? "";
  $("where").hidden = to !== "ready" || !!info.had;
  $("plain").hidden = to !== "failed";
  $("rub").tabIndex = to === "ready" ? 0 : -1;
  $("shut").hidden = to === "busy";
  $("folder").textContent = info.folder;
  main.classList.remove("turn");
}

async function begin() {
  if (at !== "ready" && at !== "failed") return;
  real = 0;
  await turn("busy");
  try {
    await ask("install", { folder: info.folder });
    real = 1;
    // It is out completely before it says so.
    while (seen < 0.995 && !still) await new Promise((r) => setTimeout(r, 60));
    await turn("done");
    await new Promise((r) => setTimeout(r, 1500));
    await ask("open_jini", { folder: info.folder });
  } catch (e) {
    await turn("failed", String(e?.message ?? e));
  }
}

$("go").onclick = begin;
$("rub").onclick = () => at === "ready" && begin();
$("shut").onclick = () => ask("leave");
$("plain").onclick = () => ask("plain_setup");
$("other").onclick = async () => {
  const to = await ask("choose_folder", { now: info.folder });
  if (to) $("folder").textContent = info.folder = to;
};
addEventListener("keydown", (e) => e.key === "Escape" && at !== "busy" && ask("leave"));
addEventListener("contextmenu", (e) => e.preventDefault());

// ---------------------------------------------------------------- the genie and the smoke

const SPOUT = [135, 191];
const TOP = 14;
function out(p) {
  // The mask opens from the spout upwards.
  const y = SPOUT[1] + 4 - p * (SPOUT[1] - TOP + 40);
  $("veil").setAttribute("transform", `translate(0 ${y.toFixed(2)})`);
}
const cv = $("smoke");
const g = cv.getContext("2d");
let t = 20;
function smoke() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const [w, h] = [innerWidth, innerHeight];
  if (cv.width !== Math.round(w * dpr)) [cv.width, cv.height] = [Math.round(w * dpr), Math.round(h * dpr)];
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const box = $("echo").getBoundingClientRect();
  const k = box.width / 200;
  const [ox, oy] = [box.left + SPOUT[0] * k, box.top + (SPOUT[1] - 2) * k];
  const busy = at === "busy";
  // While it comes out, the smoke is thickest where the genie is just forming.
  const front = oy - seen * (SPOUT[1] - TOP) * k;
  const strength = at === "failed" ? 0.1 : at === "done" ? 0.32 : busy ? 0.95 : 0.55;
  const rise = busy ? Math.max(150, oy - front + 120) : at === "done" ? oy : 230;
  const N = 34;
  for (let i = 0; i < N; i++) {
    const own = i * 2.399;
    const a = (i % 6 ? 0.2 : 0.42) * strength;
    const ink = g.createLinearGradient(0, oy, 0, oy - rise);
    ink.addColorStop(0, "rgba(255,176,96,0)");
    ink.addColorStop(0.07, `rgba(255,176,96,${a})`);
    ink.addColorStop(0.55, `rgba(255,176,96,${a * 0.5})`);
    ink.addColorStop(1, "rgba(255,176,96,0)");
    g.strokeStyle = ink;
    g.lineWidth = i % 6 ? 0.8 : 1.2;
    g.beginPath();
    for (let j = 0; j <= 40; j++) {
      const v = j / 40;
      const wide = Math.pow(v, 0.8) * (busy ? 58 : 44) * (1 - 0.25 * v);
      // It bends over towards the middle of where the genie will be.
      const lean = -Math.sin(Math.min(1, v * 1.5) * Math.PI * 0.5) * 34 * k * Math.min(1, rise / 260);
      const x = ox + lean + Math.sin(own + v * 4.2 - t * 1.1 + Math.sin(own * 3) * 1.2) * wide + Math.sin(own * 1.7 + v * 9 - t * 1.9) * wide * 0.22;
      const y = oy - v * rise;
      j ? g.lineTo(x, y) : g.moveTo(ox, oy);
    }
    g.stroke();
  }
}
let was = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - was) / 1000);
  was = now;
  t += dt * (at === "busy" ? 1.5 : 0.7);
  const want = at === "ready" ? 0 : at === "failed" ? Math.min(real, seen) : real;
  seen += (want - seen) * (1 - Math.exp(-dt * 2.6));
  if (Math.abs(want - seen) < 0.002) seen = want;
  out(seen);
  smoke();
  if (!still) requestAnimationFrame(frame);
}

async function start() {
  await tauri.event.listen("progress", ({ payload }) => {
    real = Math.max(real, Math.min(0.99, payload.part));
    if (at === "busy") $("says").textContent = payload.says;
    if (still) (seen = real), out(seen);
  });
  info = await ask("about");
  await turn(info.broken ? "failed" : "ready", "This download is not complete. Download Jini again.");
  if (info.broken) $("go").hidden = $("plain").hidden = true;
  frame(performance.now());
  // The lettering is there before the window is.
  await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
  await ask("ready");
  if (info.auto) setTimeout(begin, 1500);
}
void start();
