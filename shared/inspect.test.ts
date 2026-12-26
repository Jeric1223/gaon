import { expect, test } from "bun:test";
import { buildElement, HTML_MAX, maskText, maskUrl, type RawPick } from "./inspect";

test("주소의 쿼리 값·해시 값·계정 부분을 가리고 data:·javascript:는 내용을 넣지 않는다", () => {
  expect(maskUrl("http://user:CANARY@localhost:3000/a/b?token=CANARY&x=CANARY&CANARY#access=CANARY&t=CANARY")).toBe("http://…@localhost:3000/a/b?token=…&x=…&…#access=…&t=…");
  expect(maskUrl("http://localhost/#CANARY")).toBe("http://localhost/#…");
  expect(maskUrl("http://localhost/#/users/list?key=CANARY")).toBe("http://localhost/#/users/list?key=…");
  expect(maskUrl("http://localhost/#/cb&access_token=CANARY")).not.toContain("CANARY");
  expect(maskUrl("//CANARY@host/x")).toBe("//…@host/x");
  expect(maskUrl("/reset?code=CANARY")).toBe("/reset?code=…");
  expect(maskUrl("?CANARY=1")).toBe("?CANARY=…");
  expect(maskUrl("data:text/plain,CANARY")).toBe("data:(생략)");
  expect(maskUrl("  JavaScript:alert('CANARY')")).toBe("javascript:(생략)");
  expect(maskUrl("http://localhost:3000/plain/path")).toBe("http://localhost:3000/plain/path");
});

test("글에 섞인 주소도 같은 규칙으로 가리고 다른 글은 그대로 둔다", () => {
  const got = maskText('GET http://localhost/api?key=CANARY failed (see "/x?sig=CANARY") at ws://a:CANARY@h/s?q=(CANARY)\n<img src=data:text/html,<b> CANARY</b>>');
  expect(got).not.toContain("CANARY");
  expect(got).toContain("GET http://localhost/api?key=… failed");
  expect(maskText("무엇인가요? a = b # 주석")).toBe("무엇인가요? a = b # 주석");
});

const raw = (children: RawPick["tree"]["children"], attrs: [string, string][] = []): RawPick => ({ selector: "#a", tree: { tag: "div", attrs, children }, styles: [["color", "rgb(0, 0, 0)"]], cut: false });

test("HTML은 이스케이프하고 href·src·글의 주소를 가린다", () => {
  const got = buildElement(
    "http://localhost:1/?t=CANARY#CANARY",
    raw(["<b>&", { tag: "a", attrs: [["href", "p?t=CANARY"], ["title", "http://h/?k=CANARY"]], children: ["http://h/?k=CANARY"] }, { tag: "input", attrs: [["type", "password"]], children: [] }], [["class", 'x"y']]),
  );
  expect(got.url).toBe("http://localhost:1/?t=…#…");
  expect(got.html).toBe('<div class="x&quot;y">&lt;b&gt;&amp;<a href="p?t=…" title="http://h/?k=…">http://h/?k=…</a><input type="password"></div>');
});

test("자르기 전에 가려서, 잘린 자리에 값의 일부가 남지 않는다", () => {
  const url = "http://user:CANARYCANARY@h/";
  for (let pad = HTML_MAX - 40; pad < HTML_MAX; pad++) {
    const { html } = buildElement("http://localhost/", raw([`${"a".repeat(pad)} ${url}`]));
    expect(html).not.toContain("CANARY");
    expect(html.length).toBeLessThanOrEqual(HTML_MAX + "…(잘림)".length);
  }
});
