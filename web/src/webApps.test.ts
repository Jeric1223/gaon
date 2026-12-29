import { beforeEach, expect, test } from "bun:test";
import { APPS, appUrl, openInWeb, useWebApps } from "./webApps";

beforeEach(() => useWebApps.setState({ urls: {}, active: null, opened: [], nav: {} }));

test("주소는 https만 받고, 앞이 없으면 붙인다", () => {
  expect(appUrl("jira.example.com")).toBe("https://jira.example.com/");
  expect(appUrl("  https://a.example/wiki?x=1 ")).toBe("https://a.example/wiki?x=1");
  expect(appUrl("localhost:8443/x")).toBe("https://localhost:8443/x");
  for (const bad of ["", "http://a.example", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "https://user:pw@a.example", "mailto:a@b.example", "두 단어"]) expect(appUrl(bad)).toBeNull();
});

test("구글 챗과 유튜브 뮤직만 시작 주소가 있고, 지라·빗버킷·컨플루언스는 주소를 묻는다", () => {
  expect(APPS.map((a) => a.id)).toEqual(["jira", "bitbucket", "confluence", "chat", "music", "web"]);
  expect(APPS.filter((a) => a.ask).map((a) => a.id)).toEqual(["jira", "bitbucket", "confluence"]);
  expect(APPS.filter((a) => a.home).every((a) => a.home!.startsWith("https://"))).toBe(true);
});

test("처음 연 앱만 만들고, 닫아도 만든 것은 남는다", () => {
  const s = useWebApps.getState();
  s.open("chat");
  s.open("music");
  s.open("chat");
  s.close();
  expect(useWebApps.getState()).toMatchObject({ active: null, opened: ["chat", "music"] });
});

test("묻는 앱의 주소만 기억하고, 웹 화면의 주소와 연 화면은 저장하지 않는다", () => {
  useWebApps.getState().go("jira", "https://jira.example/");
  openInWeb("https://docs.example/a");
  openInWeb("https://docs.example/a");
  openInWeb("http://docs.example/b");
  const s = useWebApps.getState();
  expect(s.nav.web).toEqual({ url: "https://docs.example/a", n: 2 });
  expect(s.active).toBe("web");
  expect(useWebApps.persist.getOptions().partialize!(s)).toEqual({ urls: { jira: "https://jira.example/" }, layout: "full", ratio: 0.55 });
});
