import { beforeEach, expect, test } from "bun:test";
import { APPS, appUrl, openInWeb, PROJECTS_MAX, useWebApps } from "./webApps";

beforeEach(() => useWebApps.setState({ urls: {}, projects: {}, request: null, opened: [], nav: {}, slots: {} }));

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

test("처음 연 앱만 만들고, 자리가 없어져도 만든 것은 남는다", () => {
  const s = useWebApps.getState();
  s.open("chat");
  s.open("music");
  s.open("chat");
  s.served();
  s.setSlot("jira", {} as HTMLElement);
  s.setSlot("jira", null);
  expect(useWebApps.getState()).toMatchObject({ request: null, opened: ["chat", "music", "jira"], slots: {} });
});

test("묻는 앱의 주소만 기억하고, 웹 화면의 주소와 연 화면은 저장하지 않는다", () => {
  useWebApps.getState().go("jira", "https://jira.example/");
  openInWeb("https://docs.example/a");
  openInWeb("https://docs.example/a");
  openInWeb("http://docs.example/b");
  const s = useWebApps.getState();
  expect(s.nav.web).toEqual({ url: "https://docs.example/a", n: 2 });
  expect(s.request).toBe("web");
  expect(useWebApps.persist.getOptions().partialize!(s)).toEqual({ urls: { jira: "https://jira.example/" }, projects: {} });
});

test("페이지와 프로젝트의 짝만 저장하고, 많으면 오래된 것부터 버린다", () => {
  const { rememberProject } = useWebApps.getState();
  for (let i = 0; i < PROJECTS_MAX; i++) rememberProject(`chat:${i}`, "/p/a");
  rememberProject("chat:0", "/p/b");
  rememberProject("chat:new", "/p/c");
  const { projects } = useWebApps.getState();
  expect(Object.keys(projects)).toHaveLength(PROJECTS_MAX);
  expect<(string | undefined)[]>([projects["chat:0"], projects["chat:1"], projects["chat:new"]]).toEqual(["/p/b", undefined, "/p/c"]);
  expect(useWebApps.persist.getOptions().partialize!(useWebApps.getState())).toMatchObject({ projects });
});
