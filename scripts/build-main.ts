// Electron 메인을 한 파일로 번들한다(tsc 출력은 확장자 없는 import라 Node ESM에서 못 읽는다).
// preload는 sandbox 창에서 ESM을 못 읽으므로 CommonJS(.cjs)로 따로 번들한다.
const builds = [
  { entrypoints: ["desktop/main.ts"], format: "esm" as const, naming: "[name].js" },
  { entrypoints: ["desktop/preload.ts"], format: "cjs" as const, naming: "[name].cjs" },
];
for (const b of builds) {
  const r = await Bun.build({ ...b, outdir: "dist/main", target: "node", external: ["electron", "node-pty"] });
  if (!r.success) {
    for (const l of r.logs) console.error(l);
    process.exit(1);
  }
}

export {};
