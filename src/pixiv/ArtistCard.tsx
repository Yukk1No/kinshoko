import { Image as ImageIcon } from "kubai-icons-react/line";
import { type HTMLAttributes, type MouseEventHandler, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryPreview } from "../bindings/DirectoryPreview";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { ArtistIdentity, type Activity } from "./ArtistIdentity";
import type { ArtistHead } from "./ArtistsView";

type Preview = Pick<DirectoryPreview, "workId" | "page" | "url">;

function Thumbs({ previews }: { previews: Preview[] }) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const slots: ReactNode[] = [];
  for (const work of previews) {
    if (broken.has(work.url)) continue;
    const src = pixivImageSrc(work.url);
    if (!src) continue;
    slots.push(
      <img
        key={`${work.workId}:${work.page}:${work.url}`}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setBroken((urls) => new Set(urls).add(work.url))}
      />,
    );
    if (slots.length === 3) break;
  }
  const empty = slots.length === 0;
  return (
    <span className={empty ? "pw-dir-thumbs is-empty" : "pw-dir-thumbs"} aria-hidden="true">
      {empty ? (
        <span className="pw-dir-thumb-empty">
          <ImageIcon size={16} strokeWidth={1.75} trigger="none" />
        </span>
      ) : (
        Array.from(
          { length: 3 },
          (_, index) => slots[index] ?? <span key={`empty-${index}`} className="pw-dir-thumb-empty" />,
        )
      )}
    </span>
  );
}

export function ArtistCard({
  artist,
  activity,
  previews,
  mode,
  compact = false,
  foot = "beside",
  muted,
  now,
  onOpen,
  option,
  children,
}: {
  artist: ArtistHead;
  activity: Activity;
  previews: Preview[];
  mode: "grid" | "list";
  /** 窄的网格卡：操作另起一行，见 ArtistIndex.tsx 的 `COMPACT_BELOW`。 */
  compact?: boolean;
  /** 宽的网格卡里操作放哪：和近况同一行的右端，或近况下面一行（内容长，如“收进”）。 */
  foot?: "beside" | "below";
  muted?: boolean;
  now: number;
  onOpen: MouseEventHandler<HTMLButtonElement>;
  option?: HTMLAttributes<HTMLElement> & {
    "data-user-id": string;
    "data-selected"?: boolean;
    "data-selecting"?: boolean;
  };
  children: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  return (
    <article
      {...option}
      className={`pw-dir-card ${activity.subscription ? "is-subscribed" : "is-quiet"}`}
      data-mode={mode}
      data-compact={(mode === "grid" && compact) || undefined}
      data-foot={mode === "grid" ? foot : undefined}
      data-muted={muted || undefined}
    >
      <button
        type="button"
        className="pw-dir-open"
        aria-label={t("browse.viewWorksOf", { name: artist.name })}
        onClick={onOpen}
      >
        <Thumbs previews={previews} />
      </button>
      <ArtistIdentity
        artist={artist}
        activity={activity}
        now={now}
        size={mode === "list" ? "list" : "card"}
        unfollowedBesideName={mode === "grid" && !compact}
        title={
          <button type="button" className="pw-dir-name k-name" title={artist.name} onClick={onOpen}>
            {artist.name}
          </button>
        }
      />
      <div className="pw-dir-foot">{children}</div>
    </article>
  );
}
