// log.test.ts가 node로 띄우는 프로세스. 인자: throw | reject, HOOK=0이면 기록을 달지 않는다.
import path from "node:path";
import { installErrorLog } from "./log";

if (process.env.HOOK !== "0") installErrorLog("server", { roots: [path.resolve(import.meta.dirname, "..")] });

const secret = "sk-ant-api03-FAKEFAKEFAKE";
function boom() {
  return new TypeError(`토큰 ${secret} 거절`, { cause: new Error("내일 삼성전자 100주 사 줘") });
}
setTimeout(() => {
  if (process.argv[2] === "reject") void Promise.reject(boom());
  else throw boom();
}, 10);
setTimeout(() => {
  console.log("살아 있음");
  process.exit(0);
}, 300);
