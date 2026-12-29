import { beforeEach, expect, test } from "bun:test";
import { allApps, openPreloads, useAppList } from "./appList";
import { usePanes } from "./panes/store";
import { useWebApps } from "./webApps";

beforeEach(() => {
  useAppList.setState({ custom: [], names: {}, unpinned: [], hidden: [], icons: {}, preload: [], order: [] });
  useWebApps.setState({ urls: {}, request: null, opened: [], nav: {} });
});
const names = () => allApps(useAppList.getState()).map((a) => a.name);

test("추가한 앱은 고정된 채 목록 끝에 오고, 이름·주소를 고치고 지울 수 있다", () => {
  const { add } = useAppList.getState();
  const id = add("  AWS 동담 ", "https://aws.example/");
  expect(names().at(-1)).toBe("AWS 동담");
  expect(useAppList.getState().unpinned).toEqual([]);
  useWebApps.getState().open(id);
  useAppList.getState().edit(id, "AWS", "https://aws2.example/");
  expect(allApps(useAppList.getState()).at(-1)).toMatchObject({ name: "AWS", home: "https://aws2.example/" });
  expect(useWebApps.getState().nav[id]?.url).toBe("https://aws2.example/");
  useAppList.getState().remove(id);
  expect(names()).not.toContain("AWS");
  expect(useWebApps.getState()).toMatchObject({ request: null, opened: [] });
});

test("정해진 앱은 이름을 바꾸고 숨길 뿐 지우지 않고, 빈 이름은 원래 이름이다", () => {
  const { edit, remove, setHidden } = useAppList.getState();
  edit("jira", "우리 지라");
  expect(names()[0]).toBe("우리 지라");
  edit("jira", "  ");
  expect(names()[0]).toBe("지라");
  useWebApps.getState().open("jira");
  setHidden("jira", true);
  expect(useWebApps.getState()).toMatchObject({ request: null, opened: [] });
  remove("jira");
  expect(names()).toContain("지라");
});

test("아이콘은 https 주소만 기억한다", () => {
  const { setIcon } = useAppList.getState();
  setIcon("jira", ["http://a.example/i.ico", "data:image/png;base64,x"]);
  expect(useAppList.getState().icons.jira).toBeUndefined();
  setIcon("jira", ["data:x", "https://a.example/i.ico"]);
  expect(useAppList.getState().icons.jira).toBe("https://a.example/i.ico");
});

test("미리 열기로 한 앱은 보이지 않게 만들고, 숨긴 앱은 만들지 않는다", () => {
  const { togglePreload, setHidden } = useAppList.getState();
  togglePreload("chat");
  togglePreload("music");
  setHidden("music", true);
  openPreloads();
  expect(useWebApps.getState()).toMatchObject({ request: null, opened: ["chat"] });
});

test("끌어 옮긴 순서를 기억하고, 새 앱은 끝에 온다", () => {
  const { move, add } = useAppList.getState();
  move("music", "jira");
  expect(names()).toEqual(["유튜브 뮤직", "지라", "빗버킷", "컨플루언스", "구글 챗", "웹"]);
  move("music", "confluence");
  expect(names()).toEqual(["지라", "빗버킷", "컨플루언스", "유튜브 뮤직", "구글 챗", "웹"]);
  move("music", "music");
  move("music", "없는 앱");
  add("동담", "https://aws.example/");
  expect(names().slice(3)).toEqual(["유튜브 뮤직", "구글 챗", "웹", "동담"]);
});

test("앱을 숨기면 모든 워크스페이스에서 그 앱의 탭이 빠진다", () => {
  usePanes.setState({ layouts: {} });
  const panes = usePanes.getState();
  for (const w of ["/a", "/b"]) {
    panes.sync(w, ["main"], [], "main");
    panes.reveal(w, "p1", { kind: "app", appId: "jira" });
  }
  useAppList.getState().setHidden("jira", true);
  for (const w of ["/a", "/b"]) expect(usePanes.getState().layouts[w]!.panes.p1!.tabs).toEqual([{ kind: "chat", chatId: "main" }]);
});
