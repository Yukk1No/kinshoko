import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { LegacyNameEntry } from "./LegacyNameNotice";

it("设置里的“旧名称”用替换图标，不用留给智能功能的星形", async () => {
  fakeBackend.typed({
    plan_legacy_names: () => ({
      libraries: [],
      plan: {
        revision: 1,
        groups: [
          {
            catalogId: "shared",
            namespace: "general",
            lang: "zh-CN",
            defaultName: "分缝发型",
            existingPreference: null,
            affectedLibraries: ["a"],
            sources: [{ libraryId: "a", localTagId: "local-a", legacyName: "分发", currentName: "分发" }],
          },
        ],
      },
    }),
  });
  const { container } = render(<LegacyNameEntry onOpen={() => {}} />);
  await screen.findByText("1 个旧名称待确认");
  const icons = [...container.querySelectorAll(".k-list-icon svg")].map((svg) => svg.getAttribute("class"));
  expect(icons).toHaveLength(1);
  expect(icons[0]).toContain("kubai-icon-replace");
});
