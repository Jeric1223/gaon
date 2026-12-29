// `bun run check:ui [pane outside scroll waiting modes relay rules logs render rewind ship setup squad inspect split guard webpane chief notice phone termcopy chatcopy wtmenu addmenu panezoom groupdrag permdefault goaldismiss goal wsorder theme dock webapps]`: 화면 동작을 실제 Chrome에서 확인한다(Chrome 필요, inspect·guard·dock·webapps는 숨긴 Electron 창. 모델은 부르지 않는다).
import { withRun } from "./smoke/run";
import { outsideCheck, paneCheck } from "./ui/boundary";
import { chatcopyCheck } from "./ui/chatcopy";
import { chiefCheck } from "./ui/chief";
import { dockCheck } from "./ui/dock";
import { findCheck, reopenCheck } from "./ui/find";
import { goalCheck } from "./ui/goal";
import { guardCheck } from "./ui/guard";
import { inspectCheck } from "./ui/inspect";
import { logsCheck } from "./ui/logs";
import { noticeCheck } from "./ui/notice";
import { phoneCheck } from "./ui/phone";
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
import { goaldismissCheck } from "./ui/goaldismiss";
import { shipCheck } from "./ui/ship";
import { splitCheck } from "./ui/split";
import { termcopyCheck } from "./ui/termcopy";
import { themeCheck } from "./ui/theme";
import { waitingCheck } from "./ui/waiting";
import { modesCheck } from "./ui/modes";
import { webappsCheck } from "./ui/webapps";
import { webpaneCheck } from "./ui/webpane";

const CHECKS = { pane: paneCheck, outside: outsideCheck, scroll: scrollCheck, waiting: waitingCheck, modes: modesCheck, relay: relayCheck, rules: rulesCheck, logs: logsCheck, render: renderCheck, rewind: rewindCheck, ship: shipCheck, setup: setupCheck, squad: squadCheck, inspect: inspectCheck, split: splitCheck, guard: guardCheck, webpane: webpaneCheck, webapps: webappsCheck, chief: chiefCheck, notice: noticeCheck, phone: phoneCheck, termcopy: termcopyCheck, chatcopy: chatcopyCheck, find: findCheck, reopen: reopenCheck, wtmenu: wtmenuCheck, addmenu: addmenuCheck, panezoom: panezoomCheck, groupdrag: groupdragCheck, wsorder: wsorderCheck, permdefault: permdefaultCheck, goaldismiss: goaldismissCheck, goal: goalCheck, theme: themeCheck, dock: dockCheck };
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(CHECKS);
let failed = 0;
for (const name of names) {
  const check = CHECKS[name as keyof typeof CHECKS];
  console.log(`== ${name}`);
  try {
    if (!check) throw new Error(`없는 점검: ${name}`);
    await withRun({ timeoutMs: 55_000 }, check);
    console.log(`통과: ${name}`);
  } catch (e) {
    console.error(`실패: ${name} — ${e instanceof Error ? e.message.split("\n--- 화면 글")[0] : e}`);
    failed++;
  }
}
process.exit(failed ? 1 : 0);
