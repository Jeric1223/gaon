// 점검용 빌드 설정: 정해 둔 화면에 "예외 내기" 한 줄을 끼워 넣는다. 제품 빌드(vite.config.ts)에는 없다.
import { defineConfig, mergeConfig, type Plugin } from "vite";
import base from "../../vite.config";

const TARGETS = [
  // count: 다시 그린 횟수를 센다(입력이 지난 메시지를 다시 그리지 않는지 확인).
  { file: "components/ChatMarkdown.tsx", fn: "ChatMarkdown", count: "__gaonRenders", when: `g.__gaonCrash === "chat" && text.includes("[[crash]]")` },
  { file: "components/WorkspaceList.tsx", fn: "WorkspaceList", when: `g.__gaonCrash === "sidebar"` },
  { file: "components/StatusBar.tsx", fn: "StatusBar", when: `g.__gaonCrash === "statusbar"` },
  { file: "components/GitPanel.tsx", fn: "GitPanel", when: `g.__gaonCrash === "git"` },
  { file: "components/FilePanel.tsx", fn: "FilePanel", when: `g.__gaonCrash === "files"` },
  { file: "components/ShortcutsDialog.tsx", fn: "ShortcutsDialog", when: `g.__gaonCrash === "dialog"` },
  { file: "Layout.tsx", fn: "Layout", when: `g.__gaonCrash === "layout"` },
  { file: "screens/Settings.tsx", fn: "Settings", when: `g.__gaonCrash === "settings"` },
];

const inject: Plugin = {
  name: "gaon-crash-inject",
  enforce: "pre",
  transform(code, id) {
    const t = TARGETS.find((x) => id.endsWith(`/web/src/${x.file}`));
    if (!t) return;
    const head = new RegExp(`export function ${t.fn}\\(.*\\{\\n`);
    // 함수 모양이 바뀌면 점검이 헛돌지 않게 빌드를 실패시킨다.
    if (!head.test(code)) this.error(`${t.file}에서 ${t.fn} 함수를 찾지 못했습니다`);
    const count = t.count ? `g.${t.count} = (g.${t.count} ?? 0) + 1; ` : "";
    return code.replace(head, (m) => `${m}  { const g = globalThis as any; ${count}if (${t.when}) { g.__gaonThrows = (g.__gaonThrows ?? 0) + 1; throw new Error("점검용 예외"); } }\n`);
  },
};

export default mergeConfig(base, defineConfig({ plugins: [inject] }));
