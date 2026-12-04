import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, focused, terminals, home, settings, theme, run, window, keys, exec, hc, props, openOverlay, closeOverlay, notify, shared, setShared, layout } from "herdr";

// Like iTerm2's working directory component: ~ for home, then shorten leading
// folders to their first letter until the path fits.
export function shortPath(path, max, h = home()) {
  let p = path === h || path.startsWith(h + "/") ? "~" + path.slice(h.length) : path;
  const parts = p.split("/");
  for (let i = 0; i < parts.length - 1 && p.length > max; i++) {
    parts[i] = parts[i].slice(0, parts[i].startsWith(".") ? 2 : 1);
    p = parts.join("/");
  }
  return p;
}

export function parseStatus(out) {
  const g = { branch: "", ahead: 0, behind: 0, upstream: false, changed: 0 };
  for (const line of out.split("\n")) {
    if (line.startsWith("# branch.head ")) g.branch = line.slice(14);
    else if (line.startsWith("# branch.upstream ")) g.upstream = true;
    else if (line.startsWith("# branch.ab ")) {
      const [a = "0", b = "0"] = line.slice(12).split(" ");
      g.ahead = Number(a);
      g.behind = -Number(b);
    } else if (line && !line.startsWith("#")) g.changed++;
  }
  return g;
}

// The first entry is the main checkout; a bare repo's own entry isn't a checkout.
export function parseWorktrees(out) {
  return out.split("\n\n").map((block, i) => {
    const w = { main: i === 0 };
    for (const l of block.split("\n")) {
      if (l.startsWith("worktree ")) w.path = l.slice(9);
      else if (l.startsWith("branch ")) w.branch = l.slice(7).replace("refs/heads/", "");
      else if (l === "detached") w.branch = "(detached)";
      else if (l === "bare") w.bare = true;
    }
    return w;
  }).filter((w) => w.path && !w.bare);
}

// [text, theme colour or null, key, tooltip], so each part can be coloured and clicked on its own.
export function gitExtras(g) {
  const s = (n) => (n === 1 ? "" : "s");
  return [
    [g.ahead ? `↑${g.ahead}` : "", "ansi2", null, `${g.ahead} commit${s(g.ahead)} not pushed yet`],
    [g.behind ? `↓${g.behind}` : "", "ansi1", null, `${g.behind} commit${s(g.behind)} on the remote not pulled yet`],
    [!g.upstream && g.branch !== "(detached)" ? "not pushed" : "", "ansi1", "push"],
    [g.changed ? `${g.changed} file${s(g.changed)} changed` : "", null, "changed"],
    [g.pr, "ansi6", "pr", g.prTitle],
    [g.worktrees > 0 ? `${g.worktrees} worktree${s(g.worktrees)}` : "", "ansi5", "worktrees"],
  ].filter(([text]) => text);
}

// hc names: 1-32 of a-z 0-9 - _. The hash keeps same-named folders apart.
export function shellName(path) {
  let h = 0;
  for (const c of path) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const base = path.split("/").pop().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 20);
  return `wt-${base}-${h.toString(36).slice(0, 6)}`;
}

function prInfo(view) {
  if (view?.code !== 0) return { text: "", url: "", title: "" };
  const { number, state, url, title } = JSON.parse(view.stdout);
  return { text: `PR #${number}${state === "OPEN" ? "" : ` ${state.toLowerCase()}`}`, url, title };
}

const ghPr = (cwd, on) =>
  exec("gh", ["pr", "view", "--json", "number,state,url,title"], { cwd, on, timeout: 10_000 }).then(prInfo).catch(() => ({ text: "", url: "", title: "" }));

// Opens on this computer, even for a remote space: the browser is here.
const openUrl = (url) => url && exec("open", [url]).catch(() => {});

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same commands as the tab bar's Changes button, so it remembers the panel per space too.
function toggleChanges() {
  const root = layout(), panel = find(root, "panel");
  if (panel && !panel.hidden && find(root, "panel-body")?.active === "changes") return run("layout.hide", { id: "panel" });
  run("layout.select", { stack: "panel-body", child: "changes" });
  run("layout.show", { id: "panel" });
}

const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);

// Where the pressed footer item is, so a pop-up can open against it rather than at the pointer.
let pressedBox = null;

function extrasView(t, extras, onClick) {
  return h_flex().gap(5).items_center().children(extras.flatMap(([text, color, key, tip], i) => {
    let el = div().id(key ?? `extra-${i}`).when(Boolean(color), (el) => el.text_color(t[color])).child(text);
    if (key && onClick?.[key]) el = el.cursor_pointer().hover((s) => s.underline())
      .on_mouse_down("left", (e) => { pressedBox = e.bounds ?? null; })
      .on_click((_e, cx) => { cx.stop_propagation(); onClick[key](pressedBox); });
    if (tip) el = el.tooltip(tip);
    return [...(i ? [div().child("·")] : []), el];
  }));
}

export default class WorkspaceStatus extends View {
  init(_props, cx) {
    if (props()?.menu) return this.initMenu(cx);
    if (props()?.push) return void (this.push = props().push);
    if (props()?.branches) return void (this.branches = props().branches);
    this.git = null;
    this.pr = { key: "", text: "", url: "", title: "" };
    // ponytail: polls every 10 s to catch commits and edits; a watchFolder on .git if that lags
    cx.timer.every(10_000, (cx) => { if (window()?.visible !== false) this.refresh(cx); });
  }

  refresh(cx) {
    const { dir, on } = this;
    if (!dir) return;
    if (this.busy) return void (this.again = true);
    this.busy = true;
    cx.spawn(async (cx) => {
      let git = null;
      try {
        const [st, wt] = await Promise.all([
          exec("git", ["status", "--porcelain=v2", "--branch"], { cwd: dir, on }),
          exec("git", ["worktree", "list", "--porcelain"], { cwd: dir, on }),
        ]);
        if (st.code === 0) {
          git = parseStatus(st.stdout);
          git.worktrees = wt.stdout.split("\n").filter(l => l.startsWith("worktree ")).length - 1;
        }
      } catch {
        git = null;
      }
      this.busy = false;
      const current = dir === this.dir && on === this.on;
      if (current) {
        // Ask GitHub only when the branch changes or after a push (ahead drops), and
        // show everything else meanwhile: gh is the slow part.
        const key = `${on}:${dir}:${git?.branch}`;
        const stale = git && (this.pr.key !== key || git.ahead < this.pr.ahead);
        if (stale) this.pr = this.pr.key === key ? this.pr : { key, text: "", url: "", title: "" };
        if (git) {
          this.pr.ahead = git.ahead;
          git.pr = this.pr.text;
          git.prUrl = this.pr.url;
          git.prTitle = this.pr.title;
        }
        this.git = git;
        if (stale) cx.spawn(async (cx) => {
          const pr = await ghPr(dir, on);
          if (this.pr.key !== key) return;
          Object.assign(this.pr, pr);
          if (this.git && this.dir === dir && this.on === on && this.git.branch === git.branch) this.git = { ...this.git, pr: pr.text, prUrl: pr.url, prTitle: pr.title };
          cx.notify();
        });
      }
      // A switch or push during this run may have made it stale: go again.
      if (this.again || !current) {
        this.again = false;
        this.refresh(cx);
      }
      cx.notify();
    });
  }

  // Just above the pressed footer item, left edges aligned, kept inside the footer's right edge.
  above(box, width, height) {
    if (!box) return "pointer";
    const z = settings().zoom || 1;
    const right = this.rootBox ? this.rootBox.x + this.rootBox.width : Infinity;
    return { x: Math.min(box.x, right - width * z - 8), y: box.y - height * z - 8 };
  }

  openWorktrees(box) {
    const height = Math.min(420, 44 + (this.git?.worktrees ?? 1) * 52);
    openOverlay({ mod: "my-status", kind: "popup", at: this.above(box, 480, height), width: 480, height, props: { menu: { dir: this.dir, on: this.on } } });
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render(cx) {
    if (this.menu) return this.renderMenu();
    if (this.push) return this.renderPush();
    if (this.branches) return this.renderBranches();
    const t = theme();
    const space = spaces().find(s => s.active);
    const f = focused();
    const pane = panes().find(p => p.pane === f?.pane);
    const cwd = pane?.cwd ?? f?.cwd;
    const prog = pane?.terminal ? pane.program?.name : null;
    const on = space?.machine ?? null;
    // The push pop-up bumps this so the footer drops "not pushed" straight away.
    const nudge = shared("my-status.refresh");
    if (nudge !== this.nudge) {
      this.nudge = nudge;
      this.refresh(cx);
    }
    if (cwd !== this.dir || on !== this.on) {
      this.dir = cwd;
      this.on = on;
      this.git = null;
      this.refresh(cx);
    }
    // Our own git status first: Herdr's pane branch lags a switch, and a peek has none.
    const branch = this.git?.branch || pane?.branch || null;
    const extras = branch && this.git ? gitExtras(this.git) : [];
    // ponytail: ~7px per char at 11.8px, and ~300px for the other items; measure text if it misfits.
    const width = (this.width ?? 1200) / (settings().zoom || 1);
    const budget = Math.max(12, Math.floor((width - 300) / 7) - (branch?.length ?? 0) - extras.reduce((n, [text]) => n + text.length + 3, 0) - (prog?.length ?? 0));
    return h_flex().id("root").on_size_change((size, cx) => { this.width = size.width; cx.notify(); }).on_mouse_down("left", (e) => { this.rootBox = e.bounds ?? null; }).size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(cwd), el => el.child(label("folder", shortPath(cwd, budget)).text_color(t.ansi2)))
      .when(Boolean(branch), el => el.child(h_flex().gap(8).items_center()
        .child(label("branch", branch).text_color(t.ansi3).id("branch").cursor_pointer().hover((s) => s.underline())
          .on_mouse_down("left", (e) => { pressedBox = e.bounds ?? null; })
          .on_click((_e, cx) => this.openBranches(pressedBox, cx)))
        .when(extras.length > 0, el => el.child(extrasView(t, extras, {
          worktrees: (box) => this.openWorktrees(box),
          push: (box) => {
            const branch = this.git?.branch ?? "";
            // ponytail: ~7px per char for the branch name; measure the text if it clips.
            const width = Math.min(520, 90 + branch.length * 7);
            openOverlay({ mod: "my-status", kind: "popup", width, height: 40, at: this.above(box, width, 40), props: { push: { dir: this.dir, on: this.on, branch } } });
          },
          changed: toggleChanges,
          pr: () => openUrl(this.git?.prUrl),
        })))))
      .when(Boolean(prog), el => el.child(label("terminal", prog)))
      .child(div().flex_1())
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t)));
  }

  // Lists branches before opening, so the pop-up is sized to fit them.
  openBranches(box, cx) {
    const { dir, on } = this;
    cx.spawn(async () => {
      const r = await exec("git", ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"], { cwd: dir, on }).catch(() => null);
      if (r?.code !== 0) return;
      const list = r.stdout.split("\n").filter(Boolean);
      const height = Math.min(420, 44 + list.length * 28);
      openOverlay({ mod: "my-status", kind: "popup", at: this.above(box, 320, height), width: 320, height, props: { branches: { dir, on, list, current: this.git?.branch } } });
    });
  }

  // The branch pop-up: this same mod, opened with props { branches: { dir, on, list, current } }.
  switchTo(name, cx) {
    cx.spawn(async () => {
      const { dir, on } = this.branches;
      const r = await exec("git", ["switch", name], { cwd: dir, on }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (r.code !== 0) notify({ title: `Couldn't switch to ${name}`, body: r.stderr.trim(), level: "error" });
      setShared("my-status.refresh", Date.now());
      closeOverlay(props().overlay);
    });
  }

  renderBranches() {
    const t = theme();
    const { list, current } = this.branches;
    return v_flex().id("br-menu").size_full().p(6).gap(1).text_size(12).text_color(t.muted).overflow_y_scrollbar()
      .child(div().px(8).py(4).text_size(11).text_color(t.dim).child("Branches"))
      .children(list.map((name, i) =>
        h_flex().id(`br-${i}`).px(8).py(5).gap(8).items_center().rounded(5)
          .when(name !== current, (el) => el.cursor_pointer().hover((s) => s.bg(t.raised)).on_click((_e, cx) => this.switchTo(name, cx)))
          .child(div().flex_1().min_w(0).child(label("branch", name).text_color(t.ansi3)))
          .when(name === current, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13)))));
  }

  // The push pop-up: this same mod, opened with props { push: { dir, on, branch } }.
  pushNow(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const { dir, on, branch } = this.push;
      try {
        // git push pushes whatever is checked out now, which may not be the branch on the button.
        const now = (await exec("git", ["branch", "--show-current"], { cwd: dir, on })).stdout.trim();
        if (now !== branch) throw new Error(`${now || "A detached HEAD"} is checked out now, not ${branch}. Nothing was pushed.`);
        const r = await exec("git", ["push"], { cwd: dir, on, timeout: 120_000 });
        if (r.code !== 0) throw new Error(r.stderr.trim() || "git push failed.");
        setShared("my-status.refresh", Date.now());
        notify({ title: `Pushed ${branch}`, level: "success" });
      } catch (e) {
        notify({ title: `Couldn't push ${branch}`, body: String(e?.message ?? e), level: "error" });
      }
      closeOverlay(props().overlay);
      this.busy = false;
      cx.notify();
    });
  }

  renderPush() {
    const t = theme();
    return h_flex().size_full().p(6)
      .child(div().id("push").size_full().flex().items_center().justify_center().rounded(5).text_size(12)
        .text_color(this.busy ? t.dim : t.muted)
        .when(!this.busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground)))
        .on_click((_e, cx) => this.pushNow(cx))
        .child(h_flex().gap(8).items_center()
          .child(this.busy ? "Pushing…" : "Push")
          .child(label("branch", this.push.branch).text_color(t.ansi3))));
  }

  // The worktree pop-up: this same mod, opened with props { menu: { dir, on } }.
  initMenu(cx) {
    this.menu = props().menu;
    this.rows = null;
    cx.spawn(async (cx) => {
      const { dir, on } = this.menu;
      const wt = await exec("git", ["worktree", "list", "--porcelain"], { cwd: dir, on }).catch(() => null);
      this.rows = wt?.code === 0 ? parseWorktrees(wt.stdout).filter((w) => !w.main) : [];
      cx.notify();
      await Promise.all(this.rows.map(async (r) => {
        const st = await exec("git", ["status", "--porcelain=v2", "--branch"], { cwd: r.path, on }).catch(() => null);
        if (st?.code !== 0) return;
        r.git = parseStatus(st.stdout);
        cx.notify();
        const pr = await ghPr(r.path, on);
        r.git.pr = pr.text;
        r.git.prUrl = pr.url;
        r.git.prTitle = pr.title;
        cx.notify();
      }));
    });
  }

  // One named shell per worktree, so peeking again returns to it instead of starting another.
  async peek(r, cx) {
    const { on } = this.menu;
    const name = shellName(r.path);
    const here = (a) => (on ? a.startsWith(`${on}/`) : !a.includes("/"));
    let address = terminals().find((x) => x.name === name && x.state === "live" && here(x.address))?.address;
    if (!address) {
      const res = await hc(["run", "--bg", "--json", "--no-parent", "--name", name, "--cwd", r.path, ...(on ? ["--on", on] : [])]);
      if (res.code !== 0) return notify({ title: "Couldn't start a shell", body: res.stderr.trim(), level: "error" });
      address = JSON.parse(res.stdout).address;
      // Herdr learns of new core terminals a moment later; terminal.peek fails until then.
      for (let i = 0; i < 25 && !terminals().some((x) => x.address === address); i++) {
        await new Promise((done) => cx.timer.after(200, done));
      }
    }
    run("terminal.peek", { terminal: address });
    closeOverlay(props().overlay);
  }

  remove(r) {
    openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { folder: r.path, machine: this.menu.on, action: "remove" } });
    closeOverlay(props().overlay);
  }

  renderMenu() {
    const t = theme();
    const icon = (id, file, tip, onClick) =>
      div().id(id).p(5).rounded(5).cursor_pointer().text_color(t.muted).tooltip(tip)
        .hover((s) => s.bg(t.raised).text_color(t.foreground)).on_click(onClick)
        .child(svg(`mods/workspace-chrome/${file}.svg`).size(14));
    const row = (r, i) =>
      h_flex().id(`wt-${i}`).pl(2).pr(8).py(2).gap(4).items_center().rounded(6).hover((s) => s.bg(t.hover))
        .child(h_flex().id(`peek-${i}`).flex_1().min_w(0).px(6).py(4).gap(10).items_center().rounded(5).cursor_pointer()
          .tooltip("Peek a shell here").hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click((_e, cx) => cx.spawn(async (cx) => this.peek(r, cx)))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(label("branch", r.branch ?? "").text_color(t.ansi3))
            .child(h_flex().gap(8).items_center().text_size(11.5)
              .child(div().text_color(t.ansi2).child(shortPath(r.path, 40)))
              .when(Boolean(r.git), (el) => el.child(extrasView(t, gitExtras(r.git), { pr: () => openUrl(r.git.prUrl) })))))
          .child(div().p(5).child(svg("mods/workspace-chrome/terminal.svg").size(14))))
        .child(icon(`remove-${i}`, "x", "Delete worktree", () => this.remove(r)));
    return v_flex().id("wt-menu").size_full().p(6).gap(2).text_size(12).text_color(t.muted).overflow_y_scrollbar()
      .child(div().px(8).py(4).text_size(11).text_color(t.dim).child("Worktrees"))
      .children(this.rows === null ? [div().px(8).py(6).child("Loading…")] : this.rows.map(row));
  }
}
