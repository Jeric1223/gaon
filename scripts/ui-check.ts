// `bun run check:ui [pane outside scroll waiting modes relay rules logs render rewind ship setup squad inspect split guard webpane chief notice phone termcopy chatcopy wtmenu addmenu panezoom groupdrag permdefault goaldismiss goal wsorder theme dock webapps tools db usermcp skillscope inbox queue toolout runlog board kanban usage]`: 화면 동작을 실제 Chrome에서 확인한다. 여러 개면 3개씩 동시에 돌리고 실패한 것만 혼자 다시 돌린다(Chrome 필요, inspect·guard·dock·webapps는 숨긴 Electron 창. 모델은 부르지 않는다).
import { type ChildProcess, spawn } from "node:child_process";
import { withRun } from "./smoke/run";
import { outsideCheck, paneCheck } from "./ui/boundary";
import { chatcopyCheck } from "./ui/chatcopy";
import { boardCheck } from "./ui/board";
import { kanbanCheck } from "./ui/kanban";
import { chiefCheck } from "./ui/chief";
import { usageCheck } from "./ui/usage";
import { usermcpCheck } from "./ui/usermcp";
import { skillscopeCheck } from "./ui/skillscope";
import { dbCheck } from "./ui/db";
import { dockCheck } from "./ui/dock";
import { findCheck, reopenCheck } from "./ui/find";
import { goalCheck } from "./ui/goal";
import { guardCheck } from "./ui/guard";
import { inboxCheck } from "./ui/inbox";
import { inspectCheck } from "./ui/inspect";
import { logsCheck } from "./ui/logs";
import { noticeCheck } from "./ui/notice";
import { phoneCheck } from "./ui/phone";
import { queueCheck } from "./ui/queue";
import { runWithRetry } from "./ui/pool";
import { renderCheck } from "./ui/render";
import { rewindCheck } from "./ui/rewind";
import { scrollCheck } from "./ui/scroll";
import { setupCheck } from "./ui/setup";
import { squadCheck } from "./ui/squad";
import { wtmenuCheck } from "./ui/wtmenu";
import { addmenuCheck } from "./ui/addmenu";
import { panezoomCheck } from "./ui/panezoom";
import { groupdragCheck, wsorderCheck } from "./ui/groupdrag";
import { permdefaultCheck } from "./ui/permdefault";
import { relayCheck } from "./ui/relay";
import { rulesCheck } from "./ui/rules";
import { runlogCheck } from "./ui/runlog";
import { goaldismissCheck } from "./ui/goaldismiss";
import { shipCheck } from "./ui/ship";
import { splitCheck } from "./ui/split";
import { termcopyCheck } from "./ui/termcopy";
import { themeCheck } from "./ui/theme";
import { tooloutCheck } from "./ui/toolout";
import { toolsCheck } from "./ui/tools";
import { waitingCheck } from "./ui/waiting";
import { modesCheck } from "./ui/modes";
import { webappsCheck } from "./ui/webapps";
import { webpaneCheck } from "./ui/webpane";

const CHECKS = { pane: paneCheck, outside: outsideCheck, scroll: scrollCheck, waiting: waitingCheck, modes: modesCheck, relay: relayCheck, rules: rulesCheck, logs: logsCheck, render: renderCheck, rewind: rewindCheck, ship: shipCheck, setup: setupCheck, squad: squadCheck, inspect: inspectCheck, split: splitCheck, guard: guardCheck, webpane: webpaneCheck, webapps: webappsCheck, chief: chiefCheck, notice: noticeCheck, phone: phoneCheck, termcopy: termcopyCheck, chatcopy: chatcopyCheck, find: findCheck, reopen: reopenCheck, wtmenu: wtmenuCheck, addmenu: addmenuCheck, panezoom: panezoomCheck, groupdrag: groupdragCheck, wsorder: wsorderCheck, permdefault: permdefaultCheck, goaldismiss: goaldismissCheck, goal: goalCheck, theme: themeCheck, dock: dockCheck, tools: toolsCheck, db: dbCheck, usermcp: usermcpCheck, skillscope: skillscopeCheck, inbox: inboxCheck, queue: queueCheck, toolout: tooloutCheck, runlog: runlogCheck, board: boardCheck, kanban: kanbanCheck, usage: usageCheck };
/** 창 초점을 쓰는 점검이 있어 Electron 창은 한 번에 하나만 띄운다. */
const ELECTRON = new Set(["inspect", "guard", "webapps", "panezoom", "dock"]);
const WORKERS = 3;

async function checkOne(name: string): Promise<boolean> {
  const check = CHECKS[name as keyof typeof CHECKS];
  console.log(`== ${name}`);
  try {
    if (!check) throw new Error(`없는 점검: ${name}`);
    await withRun({ timeoutMs: 55_000 }, check);
    console.log(`통과: ${name}`);
    return true;
  } catch (e) {
    console.error(`실패: ${name} — ${e instanceof Error ? e.message.split("\n--- 화면 글")[0] : e}`);
    return false;
  }
}

/** 점검마다 프로세스를 따로 띄우고, 출력이 섞이지 않게 끝난 것부터 모아서 보인다. */
async function checkMany(names: string[]): Promise<boolean> {
  const started = Date.now();
  const running = new Set<ChildProcess>();
  let stopped = false;
  // 자식은 신호를 한 번 받으면 뒷정리하고, 두 번 받으면 그대로 죽는다. 그래서 자기 그룹으로 띄우고 여기서 한 번만 넘긴다.
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const c of running) c.kill("SIGTERM");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const run = async (name: string, retry: boolean) => {
    if (retry) console.log(`\n-- ${name}: 혼자 다시 돌립니다`);
    const child = spawn(process.execPath, [import.meta.path, name], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    const code = await new Promise<number | null>((r) => child.on("close", r));
    running.delete(child);
    console.log(output.trimEnd());
    return code === 0;
  };
  const { failed, flaky } = await runWithRetry(names, WORKERS, ELECTRON, run, () => stopped);
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(stopped ? "\n중단했습니다" : `\n합계: ${names.length}개 중 ${names.length - failed.length}개 통과, ${seconds}초${failed.length ? `. 실패: ${failed.join(" ")}` : ""}${flaky.length ? `. 재시도로 통과: ${flaky.join(" ")}` : ""}`);
  return !stopped && !failed.length;
}

const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(CHECKS);
process.exit((await (names.length === 1 ? checkOne(names[0]!) : checkMany(names))) ? 0 : 1);
