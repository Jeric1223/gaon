// Electron 메인을 한 파일로 번들한다(tsc 출력은 확장자 없는 import라 Node ESM에서 못 읽는다).
const r = await Bun.build({
  entrypoints: ["desktop/main.ts"],
  outdir: "dist/main",
  target: "node",
  format: "esm",
  external: ["electron"],
});
if (!r.success) {
  for (const l of r.logs) console.error(l);
  process.exit(1);
}

export {};
