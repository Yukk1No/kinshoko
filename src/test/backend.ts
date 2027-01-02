// 测试用的假后端（#520）：前端到后端只有 src/ipc/invoke.ts 一处接缝，这里是它在测试里的另一个适配器。
// 测试仍然经过真实的 src/ipc 包装与错误转换，只是 Tauri 的 invoke 换成按命令名查表回答。
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { CommandMap } from "../bindings/commands";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";

export type Args = Record<string, unknown>;
export type Reply<T> = T | ((args: Args) => T | Promise<T>);

export type Known = { [K in keyof CommandMap]: CommandMap[K]["reply"] };
type CommandReply<K extends keyof Known> = Known[K] | ((args: CommandMap[K]["args"]) => Known[K] | Promise<Known[K]>);
export type TypedReplies = { [K in keyof Known]?: CommandReply<K> };
// Existing fixtures can supply partial DTOs and synthetic routes. New fixtures
// use fakeBackend.typed() to check every command name, argument and reply.
type LegacyChecked = Pick<Known, "shell_settings" | "safe_mode" | "workspace_status">;
export type AnyReply = string | number | boolean | null | object | ((args: Args) => unknown);
export type Replies = { [K in keyof LegacyChecked]?: Reply<Known[K]> } & Record<string, AnyReply>;

export type Call = { command: string; args: Args };
export type FakeBackend = {
  /** 登记或替换一条回答；测试中途可以再调用。 */
  on<K extends keyof LegacyChecked>(command: K, reply: Reply<Known[K]>): void;
  on(command: string, reply: AnyReply): void;
  /** 收到过的调用，按先后；给了命令名就只看那一条命令的。 */
  calls(command?: string): Call[];
};
type TypedBackend = {
  on<K extends keyof Known>(command: K, reply: CommandReply<NoInfer<K>>): void;
  calls(command?: keyof Known): Call[];
};

/** 命令名去掉插件前缀：`plugin:library|browse` 与 `browse` 是同一条。 */
const bare = (command: string) => command.replace(/^plugin:[^|]+\|/, "");

/**
 * 程序设置的统一改动命令（#527）按改的是哪一项分开：`change_setting` 带 `{ change: { kind: "forceSrgb", on } }`
 * 时，回答与记录都用 `change_setting:forceSrgb`，参数是这项改动除 `kind` 以外的字段（`{ on }`）。
 */
function route(name: string, args: Args): { name: string; args: Args } {
  if (name !== "change_setting") return { name, args };
  const { kind, ...fields } = args.change as { kind: string } & Args;
  return { name: `change_setting:${kind}`, args: fields };
}

/** 一份完整的默认设置；测试只改自己关心的字段。 */
export function shellSettings(overrides: Partial<ShellSettingsView> = {}): ShellSettingsView {
  return {
    autostart: false,
    closeToTray: true,
    shortcuts: [],
    showApproxSource: false,
    forceSrgb: false,
    forceSrgbInEffect: false,
    runLog: false,
    keepSelectionOnSafeMode: false,
    pinEdgeContrast: false,
    safeModeScope: "questionable",
    tagDisplay: { style: "bands", high: 0.8, low: 0.4 },
    inspectorOpen: false,
    wallDensity: 240,
    updateChannel: "stable",
    ...overrides,
  } satisfies ShellSettingsView;
}

function isSettingsView(value: unknown): value is ShellSettingsView {
  return typeof value === "object" && value !== null && Array.isArray((value as ShellSettingsView).shortcuts);
}

/** 测试用的假后端：按命令名登记回答。命令名带不带 `plugin:…|` 前缀都认；改设置的命令见 `route`。 */
export function fakeBackend(replies: Replies = {}): FakeBackend {
  return installBackend(replies);
}

fakeBackend.typed = (replies: TypedReplies = {}): TypedBackend => installBackend(replies);

function installBackend(replies: Record<string, AnyReply>): FakeBackend {
  const table = new Map<string, AnyReply>();
  const log: Call[] = [];
  const on = (command: string, reply: AnyReply) => {
    table.set(bare(command), reply);
  };
  on("shell_settings", () => shellSettings());
  on("report_guide_workspace", null);
  on("safe_mode", true);
  on("interface_language_choice", "system");
  on("workspace_status", { revision: "r1", libraries: [] } satisfies WorkspaceStatus);
  // 拖入或手选的文件默认都不是 Kinshoko 文件；要测备份恢复或分享导入的用例用 `on` 覆盖。
  on("open_package", () => Promise.reject({ code: "notAKinshokoFile", detail: null }));
  on("take_opened_files", () => []);
  // 颜色默认都算完了：图片页一打开就会问一次，有没算完的才开始补。测颜色的用例用 `on` 覆盖。
  on("palette_fill_status", { state: "idle", filled: 0, failed: 0, remaining: 0, version: 1 });
  on("palette_fill_start", { state: "completed", filled: 0, failed: 0, remaining: 0, version: 1 });
  on("color_counts", ({ filters }) => ({
    counts: (filters as unknown[]).map(() => 0),
    palettes: { ready: 0, pending: 0, version: 1 },
  }));
  // 智能文件夹默认一个都没有，Eagle 也没有要转换的；测智能文件夹的用例用 `on` 覆盖。
  on("smart_folders", () => []);
  on("smart_folder_counts", () => []);
  on("smart_folder_common_tags", () => []);
  on("convert_eagle_smart_folders", () => []);
  // 统一画师目录（M3）默认由本机订阅名单推导；测试要核对后端细节时仍可用 `on` 覆盖这三条。
  type ArtistWrite = { userId: string; subscription: Record<string, unknown> | null };
  const normalizedArtist = (userId: string) => userId.replace(/^0+/, "") || "0";
  const artistWrites: ArtistWrite[] = [];
  let directoryRevision = 1;
  const resolveReply = async (command: string, args: Args = {}) => {
    const reply = table.get(command);
    return typeof reply === "function" ? reply(args) : reply;
  };
  const applyArtistWrites = (subscriptions: Record<string, unknown>[]) => {
    let next = [...subscriptions];
    for (const write of artistWrites) {
      const isArtist = (sub: Record<string, unknown>) => {
        const target = sub.target as { kind?: string; userId?: string } | undefined;
        return target?.kind === "pixivArtist" && target.userId === write.userId;
      };
      const existing = next.find(isArtist);
      next = next.filter((sub) => !isArtist(sub));
      if (!write.subscription) continue;
      next.push({
        id: existing?.id ?? `directory-${write.userId}`,
        since: null,
        skipped: 0,
        createdAt: 0,
        lastCheckedAt: null,
        lastError: null,
        lastFailedAt: null,
        ...existing,
        ...write.subscription,
        target: { kind: "pixivArtist", userId: write.userId },
      });
    }
    return next;
  };
  // 目录与订阅名单常常同时读同一份名单：并发时共享那一次回答，读完后的下一次失效仍是新读取。
  let subscriptionsFlight: Promise<unknown> | null = null;
  const readSubscriptions = () => {
    if (!subscriptionsFlight) {
      subscriptionsFlight = Promise.resolve()
        .then(() => resolveReply("subscriptions"))
        .finally(() => {
          subscriptionsFlight = null;
        });
    }
    return subscriptionsFlight;
  };
  const subscriptionsNow = async () => {
    const reply = await readSubscriptions();
    return applyArtistWrites(Array.isArray(reply) ? (reply as Record<string, unknown>[]) : []);
  };
  const directoryOwner = async () => {
    const status = (await resolveReply("subscription_status")) as
      | { login?: { account?: { userId?: unknown } } }
      | undefined;
    return typeof status?.login?.account?.userId === "string" ? status.login.account.userId : "1";
  };
  const directorySnapshot = async (args: Args) => {
    const safeMode = !!args.safeMode;
    const subscriptions = await subscriptionsNow();
    const rows = subscriptions.flatMap((subscription) => {
      const target = subscription.target as { kind?: string; userId?: string } | undefined;
      if (target?.kind !== "pixivArtist" || typeof target.userId !== "string") return [];
      return [
        {
          userId: target.userId,
          name: typeof subscription.name === "string" ? subscription.name : target.userId,
          avatar: null,
          follow: "none",
          followSeenAt: null,
          subscription,
          received: 0,
          lastReceivedAt: subscription.lastCheckedAt ?? null,
          previewWorks: [],
        },
      ];
    });
    return {
      context: { ownerUserId: await directoryOwner(), safeMode },
      revision: directoryRevision,
      rows,
      sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
    };
  };
  on("artist_directory_read", (args) => directorySnapshot(args));
  on("artist_directory_sync", () => ({
    complete: true,
    lastFullSyncAt: Date.now(),
    lastHeadCheckAt: null,
    running: null,
    error: null,
  }));
  on("artist_subscriptions_set", async (args) => {
    const desired = (args.desired ?? []) as ArtistWrite[];
    const before = await subscriptionsNow();
    const writes = desired.map((write) => {
      const existing = before.find((subscription) => {
        const target = subscription.target as { kind?: string; userId?: string } | undefined;
        return (
          target?.kind === "pixivArtist" && normalizedArtist(target.userId ?? "") === normalizedArtist(write.userId)
        );
      });
      const same =
        existing &&
        write.subscription &&
        existing.libraryId === write.subscription.libraryId &&
        existing.includeExplicit === write.subscription.includeExplicit &&
        existing.includeManga === write.subscription.includeManga;
      return {
        userId: normalizedArtist(write.userId),
        outcome: existing
          ? write.subscription
            ? same
              ? "unchanged"
              : "changed"
            : "removed"
          : write.subscription
            ? "inserted"
            : "unchanged",
      };
    });
    artistWrites.push(...desired);
    directoryRevision += desired.length > 0 ? 1 : 0;
    const snapshot = await directorySnapshot(args);
    return { snapshot, subscriptions: await subscriptionsNow(), writes };
  });
  // 暂停、恢复快捷键回的是当前设置：取最近一次回给前端的那份。
  let settings: unknown;
  on("set_shortcuts_paused", () => settings);
  for (const [command, reply] of Object.entries(replies)) on(command, reply);
  mockWindows("main");
  // 详情面板一显示就要拼缩略图地址。
  mockConvertFileSrc("windows");
  mockIPC(
    async (command, args) => {
      const commandName = bare(command);
      const input = (args ?? {}) as Args;
      const routed = route(commandName, input);
      const { name, args: given } =
        routed.name !== commandName && !table.has(routed.name) && table.has(commandName)
          ? { name: commandName, args: input }
          : routed;
      log.push({ command: name, args: given });
      if (!table.has(name)) throw new Error(`fake backend: no reply for ${name}`);
      const reply = table.get(name);
      const result =
        name === "subscriptions"
          ? await subscriptionsNow()
          : await (typeof reply === "function" ? reply(given) : reply);
      if (isSettingsView(result)) settings = result;
      // 浏览与目录的回应嵌着完整工作区状态快照（useBrowseResults 会把它接受进状态镜像）。用例写页时
      // 往往只关心修订号、把登记列表留空；后端不会在有登记时回报空列表，这里按当下的登记回答补齐（#780）。
      if (result && typeof result === "object" && !Array.isArray(result)) {
        const status = (result as Record<string, unknown>).status;
        if (status && typeof status === "object" && !Array.isArray(status)) {
          const shape = status as { libraries?: unknown };
          if (Array.isArray(shape.libraries) && shape.libraries.length === 0 && table.has("registered_libraries")) {
            const registrationReply = table.get("registered_libraries");
            const registrations = await (typeof registrationReply === "function"
              ? registrationReply({})
              : registrationReply);
            if (Array.isArray(registrations))
              return { ...(result as Record<string, unknown>), status: { ...shape, libraries: registrations } };
          }
        }
      }
      return result;
    },
    { shouldMockEvents: true },
  );
  return {
    on,
    calls: (command) => (command === undefined ? [...log] : log.filter((call) => call.command === bare(command))),
  };
}
