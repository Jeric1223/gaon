import type { MenuItemConstructorOptions } from "electron";

/**
 * Electron 기본 메뉴에는 ⌘W(창 닫기 → 앱 종료)와 ⌘R(새로고침 → 서버가 셸·세션을 모두 종료)이 있어 직접 정한다.
 * ⌘W는 웹이 탭 닫기로 쓰고, 새로고침은 화면이 깨졌을 때를 위해 단축키 없이 남긴다.
 */
export function menuTemplate(onReload: () => void): MenuItemConstructorOptions[] {
  return [
    { role: "appMenu" },
    { label: "File", submenu: [{ role: "close", accelerator: "Shift+Command+W" }] },
    // 입력칸의 복사·붙여넣기 단축키는 이 메뉴가 있어야 동작한다.
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "새로고침…", click: () => onReload() },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
}
