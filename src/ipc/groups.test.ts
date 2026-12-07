import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...actual,
    convertFileSrc: (path: string, protocol: string) => `http://${protocol}.localhost/${path}`,
  };
});

it("captureThumbUrl 把截图 id 放在路径里，并同时带档位、管线与精确设备像素宽", async () => {
  const { captureThumbUrl } = await import("./groups");
  const url = captureThumbUrl("shot-1", 216.2);
  expect(url).toBe("http://capture.localhost/shot-1/thumb/256?v=v2&w=217");
  expect(new URL(url).hostname).toBe("capture.localhost");
  expect(captureThumbUrl("shot-1", 5000)).toBe("http://capture.localhost/shot-1/thumb/2048?v=v2&w=2048");
});
