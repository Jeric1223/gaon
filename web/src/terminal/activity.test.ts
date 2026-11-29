import { describe, expect, test } from "bun:test";
import { TermActivity } from "./activity";

describe("TermActivity", () => {
  test("출력이 막 들어오면 응답 중이다", () => {
    const a = new TermActivity();
    a.onData("Thinking…", 1000);
    expect(a.status(1500)).toBe("working");
  });

  test("출력이 1.5초 넘게 멈추면 응답 중이 풀린다", () => {
    const a = new TermActivity();
    a.onData("done\r\n$ ", 1000);
    expect(a.status(2600)).toBe("idle");
  });

  test("입력 직후 돌아오는 에코는 응답 중으로 치지 않는다", () => {
    const a = new TermActivity();
    a.onInput(1000);
    a.onData("l", 1050);
    expect(a.status(1100)).toBe("idle");
  });

  test("출력이 멈춘 끝이 질문이면 입력 대기다", () => {
    const a = new TermActivity();
    a.onData("\x1b[1mDo you want to make this edit?\x1b[0m\r\n❯ 1. Yes\r\n  2. No", 1000);
    expect(a.status(1200)).toBe("working");
    expect(a.status(3000)).toBe("waiting");
  });

  test("y/n 프롬프트도 입력 대기다", () => {
    const a = new TermActivity();
    a.onData("Overwrite file? (y/n) ", 1000);
    expect(a.status(3000)).toBe("waiting");
  });

  test("답을 입력하면 입력 대기가 풀린다", () => {
    const a = new TermActivity();
    a.onData("Overwrite file? (y/n) ", 1000);
    a.onInput(3000);
    a.onData("y", 3020);
    expect(a.status(5000)).toBe("idle");
  });

  test("다시 그린 지난 출력(replay)은 상태를 바꾸지 않는다", () => {
    const a = new TermActivity();
    a.onData("Do you want to proceed?", 1000, true);
    expect(a.status(1100)).toBe("idle");
    expect(a.status(3000)).toBe("idle");
  });
});
