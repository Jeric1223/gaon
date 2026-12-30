// Electron 메인을 한 파일로 번들한다(tsc 출력은 확장자 없는 import라 Node ESM에서 못 읽는다).
// preload는 sandbox 창에서 ESM을 못 읽으므로 CommonJS(.cjs)로 따로 번들한다.
const builds = [
  { entrypoints: ["desktop/main.ts"], format: "esm" as const, naming: "[name].js" },
  { entrypoints: ["desktop/preload.ts"], format: "cjs" as const, naming: "[name].cjs" },
  { entrypoints: ["desktop/chatPreload.ts"], format: "cjs" as const, naming: "[name].cjs" },
];
for (const b of builds) {
  const r = await Bun.build({ ...b, outdir: "dist/main", target: "node", external: ["electron", "node-pty"] });
  if (!r.success) {
    for (const l of r.logs) console.error(l);
    process.exit(1);
  }
}

// 메뉴 막대 아이콘(@2x는 Electron이 같은 폴더에서 찾는다). dist/main/**이 앱에 들어간다.
for (const f of ["trayTemplate.png", "trayTemplate@2x.png"]) await Bun.write(`dist/main/${f}`, Bun.file(`desktop/assets/${f}`));
// Dock 아이콘을 원래대로 돌릴 때 쓴다.
await Bun.write("dist/main/icon.png", Bun.file("build/icon.png"));

export {};
