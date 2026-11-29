import type { FC } from "react";
import type { Widget } from "../../../shared/pack";
import { Chart } from "./Chart";
import { Files } from "./Files";
import { Markdown } from "./Markdown";
import { Metric } from "./Metric";
import { Table } from "./Table";

type Declarative = Exclude<Widget["type"], "approvals" | "chat" | "custom" | "browser" | "terminal">;

/** 선언형 위젯. approvals(Task 14)·chat(Chat 화면)·custom(Task 13)·browser(Electron 전용)·terminal은 각자 등록한다. */
export const registry = {
  markdown: Markdown,
  table: Table,
  metric: Metric,
  chart: Chart,
  files: Files,
} satisfies Record<Declarative, FC<{ widget: never }>>;
