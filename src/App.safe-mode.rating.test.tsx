import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ContentRating } from "./bindings/ContentRating";
import type { SafeModeScope } from "./bindings/SafeModeScope";
import { App } from "./App";
import { library, clean, detail, backend, sent, selectionPanel } from "./App.fixtures";
import { cardOf } from "./App.safe-mode.fixtures";
import type { Args } from "./test/backend";
import { frozenFixture } from "./workspace/frozenSelection.fixtures";
import { workspaceCard } from "./test/workspacePage";

describe("安全模式", () => {
  describe("详情面板修改分级按安全模式范围取消选择（#711）", () => {
    const setupWithScope = (safeModeScope: SafeModeScope) => {
      let currentRating: ContentRating = "general";
      return backend(library, clean, {
        shell_settings: () => ({
          autostart: true,
          shortcuts: [],
          showApproxSource: false,
          keepSelectionOnSafeMode: false,
          inspectorOpen: true,
          safeModeScope,
        }),
        image: (args: Args) => {
          const base = detail(args.imageId as string, null);
          return {
            ...base,
            rating: { imageId: base.id, suggested: "general", manual: currentRating, effective: currentRating },
          };
        },
        edit: (args: Args) => {
          const edits = args.edits as { kind: string; rating?: ContentRating }[];
          const next = edits.find((e) => e.kind === "setRating")?.rating;
          if (next) currentRating = next;
          return (args.ids as string[]).map((id) => ({
            ...detail(id, null),
            rating: { imageId: id, suggested: "general", manual: currentRating, effective: currentRating },
          }));
        },
      });
    };

    it.each([false, true])(
      "a delayed inspector edit preserves a newer paged selection (multiple sources=%s)",
      async (multiple) => {
        const fake = setupWithScope("sensitive");
        const cards = Array.from({ length: 501 }, (_, i) => workspaceCard({ id: `p${i}`, width: 100, height: 100 }));
        if (multiple) cards[0].sources.push({ ...cards[0].sources[0], libraryId: "L2", libraryName: "L2" });
        const selection = Promise.withResolvers<typeof cards>();
        const edit = Promise.withResolvers<void>();
        fake.on("workspace_browse", () => ({
          cards: cards.slice(0, 500),
          total: cards.length,
          nextCursor: "next",
          status: { revision: "fixture-0", libraries: [] },
        }));
        for (const [command, reply] of Object.entries(frozenFixture(() => selection.promise))) fake.on(command, reply);
        fake.on("edit", async () => {
          await edit.promise;
          return [
            {
              ...detail("p0", null),
              rating: { imageId: "p0", suggested: "general", manual: "sensitive", effective: "sensitive" },
            },
          ];
        });
        render(<App />);
        await waitFor(() => expect(cardOf("p0")).toBeTruthy());
        fireEvent.click(cardOf("p0")!);
        const rating = await screen.findByRole("group", { name: "内容分级" });
        fireEvent.click(within(rating).getByRole("button", { name: "轻度" }));
        await waitFor(() => expect(sent("edit")).toHaveLength(1));
        fireEvent.keyDown(cardOf("p0")!, { key: "a", ctrlKey: true });
        await waitFor(() => expect(sent("workspace_selection_freeze")).toHaveLength(1));
        await act(async () => edit.resolve());
        await act(async () => selection.resolve(cards.slice(1)));
        expect(await screen.findByText("已选 500 张")).toBeTruthy();
        expect(cardOf("p0")!.getAttribute("aria-selected")).toBe("false");
      },
    );

    it("范围设为轻度及以上时，详情面板把选中图改为轻度即取消选择", async () => {
      setupWithScope("sensitive");
      render(<App />);
      await waitFor(() => expect(cardOf("a")).toBeTruthy());
      await waitFor(() => expect(sent("shell_settings").length).toBeGreaterThan(0));
      fireEvent.keyDown(cardOf("a")!, { key: " " });

      const rating = await screen.findByRole("group", { name: "内容分级" });
      fireEvent.click(within(rating).getByRole("button", { name: "轻度" }));

      await waitFor(() => expect(selectionPanel()).toBeNull());
    });

    it("范围设为仅成人时，详情面板把选中图改为敏感仍保持选中", async () => {
      setupWithScope("explicit");
      render(<App />);
      await waitFor(() => expect(cardOf("a")).toBeTruthy());
      await waitFor(() => expect(sent("shell_settings").length).toBeGreaterThan(0));
      fireEvent.keyDown(cardOf("a")!, { key: " " });

      const rating = await screen.findByRole("group", { name: "内容分级" });
      fireEvent.click(within(rating).getByRole("button", { name: "敏感" }));

      await waitFor(() =>
        expect(within(rating).getByRole("button", { name: "敏感" }).getAttribute("aria-pressed")).toBe("true"),
      );
      expect(selectionPanel()).toBeTruthy();
    });
  });
});
