import { expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { SharedFacts } from "./SharedDetails";

it("选中几张：读不到文件夹时报告一次，不当成没有放进文件夹", async () => {
  const failure = { code: "system", detail: "磁盘读不了" };
  fakeBackend.typed({ workspace_sidebar: () => Promise.reject(failure) });
  const onError = vi.fn();
  render(
    <SharedFacts
      libraryId="L1"
      overview={{ tags: [], folders: [{ folderId: "F1", count: 2 }], ratings: [] }}
      total={2}
      safeMode={false}
      edit={() => {}}
      onError={onError}
    />,
  );
  await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  expect(onError.mock.calls[0][0]).toMatchObject({
    code: "system",
    error: failure,
    message: "出了点问题，详情在运行日志里",
  });
});
