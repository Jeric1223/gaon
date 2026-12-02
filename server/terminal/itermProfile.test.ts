import { expect, test } from "bun:test";
import { parseBookmark } from "./itermProfile";

const color = (r: number, g: number, b: number) => ({ "Red Component": r, "Green Component": g, "Blue Component": b, "Alpha Component": 1, "Color Space": "sRGB" });

test("iTerm 프로필의 글꼴 이름·크기와 색(ANSI 16색 포함)을 xterm 이름으로 바꾼다", () => {
  const p = parseBookmark({
    "Normal Font": "D2Coding 14",
    "Background Color": color(0, 0, 0),
    "Foreground Color": color(1, 1, 1),
    "Ansi 1 Color": color(1, 0, 0),
    "Ansi 12 Color": color(0, 0.5, 1),
    "Cursor Color": { "Red Component": 0.5 },
  });
  expect(p).toEqual({ fontFamily: "D2Coding", fontSize: 14, theme: { background: "#000000", foreground: "#ffffff", red: "#ff0000", brightBlue: "#0080ff" } });
});

test("글꼴 이름에 공백이 있어도 마지막 숫자만 크기로 본다", () => {
  expect(parseBookmark({ "Normal Font": "MesloLGS NF 13.5" })).toEqual({ fontFamily: "MesloLGS NF", fontSize: 13.5, theme: {} });
});
