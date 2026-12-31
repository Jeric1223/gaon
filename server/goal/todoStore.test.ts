import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TodoStore } from "./store";

test("꺼낸 할 일은 한 번만 나오고, 되돌리면 있던 자리로 간다. 순서는 파일에 남는다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "todo-"));
  const file = path.join(dir, "todos.json");
  const store = new TodoStore(file);
  for (const id of ["a", "b", "c"]) await store.put({ id, workspaceId: "/p", text: id, createdAt: 1 });
  const [first, second] = await Promise.all([store.take("b"), store.take("b")]);
  expect([first?.todo.id, second]).toEqual(["b", undefined]);
  await store.restore(first!);
  await store.move("c", "a");
  expect((await new TodoStore(file).all()).map((t) => t.id)).toEqual(["c", "a", "b"]);
  await store.move("c");
  expect((await store.all()).map((t) => t.id)).toEqual(["a", "b", "c"]);
  await rm(dir, { recursive: true, force: true });
});
