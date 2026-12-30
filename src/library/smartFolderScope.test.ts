import { expect, it } from "vitest";
import { scopeTargets } from "./smartFolderScope";

it("builds targets once per immutable forest and refreshes paths on replacement", () => {
  let visits = 0;
  const forest = Array.from({ length: 1000 }, (_, i) => ({
    id: String(i),
    name: String(i),
    count: 0,
    smart: true,
    get children() {
      visits++;
      return [];
    },
  }));
  for (let i = 0; i < 200; i++) {
    expect(scopeTargets(forest).get("smartFolder:" + i)?.path).toBe(String(i));
  }
  expect(visits).toBe(1000);
  const next = [{ ...forest[0], smart: false, name: "new", children: forest }];
  expect(scopeTargets(next).get("smartFolder:0")?.path).toBe("new / 0");
  expect(scopeTargets(forest).get("smartFolder:0")?.path).toBe("0");
});
