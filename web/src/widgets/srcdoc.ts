// custom 위젯 iframe에 넣을 문서. 위젯 HTML보다 앞에 CSP·클라이언트 스크립트를 둔다.

/** 외부 네트워크(fetch·img·script src·form 전송)를 막는다. 위젯은 브리지로만 데이터를 받는다.
 *  프레임 자신의 이동은 CSP로 못 막아 Electron 쉘(desktop/navigation.ts)이 막는다. */
export const WIDGET_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";

/** 팩이 승인받은 network에 맞춘 CSP. 없으면 WIDGET_CSP 그대로다.
 *  "any"는 https 전체, 배열은 그 출처만 script·style·img·media·font·frame·connect에 연다. form-action·base-uri는 늘 막는다. */
export function widgetCsp(network: "any" | string[] | undefined): string {
  if (!network || (Array.isArray(network) && network.length === 0)) return WIDGET_CSP;
  const src = network === "any" ? "https:" : network.join(" ");
  return `default-src 'none'; script-src 'unsafe-inline' ${src}; style-src 'unsafe-inline' ${src}; img-src data: blob: ${src}; media-src blob: ${src}; font-src data: ${src}; frame-src ${src}; connect-src ${src}; form-action 'none'; base-uri 'none'`;
}

// 위젯 코드가 쓰는 API: gaon.read(경로), gaon.tool(이름, 인자), gaon.csv(경로) → 행 배열, gaon.openChat().
// 잡히지 않은 오류는 쉘에 알려 "에이전트에게 고쳐 달라고 하기"를 띄운다.
const CLIENT = `<script>(()=>{let n=0;const wait=new Map();
addEventListener("message",e=>{if(e.source!==parent)return;const r=e.data,p=r&&wait.get(r.id);if(!p)return;wait.delete(r.id);r.ok?p.res(r.result):p.rej(new Error(r.error))});
const call=(method,x)=>new Promise((res,rej)=>{const id="g"+ ++n;wait.set(id,{res,rej});parent.postMessage({id,method,...x},"*")});
const report=m=>parent.postMessage({type:"gaon.error",message:String(m)},"*");
addEventListener("error",e=>report(e.message));
addEventListener("unhandledrejection",e=>report(e.reason&&e.reason.message||e.reason));
window.gaon={read:path=>call("workspace.read",{path}),tool:(name,args)=>call("tool.read",{name,args}),
csv:path=>call("workspace.read",{path}).then(d=>d&&d.rows||[]),openChat:()=>call("chat.open",{})};})()</script>`;

/** head: 테마·차트 라이브러리처럼 쉘이 넣는 것. 위젯 HTML은 맨 뒤에 붙인다. */
export function buildSrcDoc(html: string, head: string, network?: "any" | string[]): string {
  return `<meta http-equiv="Content-Security-Policy" content="${widgetCsp(network)}">${CLIENT}${head}${html}`;
}
