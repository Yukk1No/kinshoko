import { Image as ImageIcon } from "kubai-icons-react/line";
import type { HTMLAttributes, MouseEventHandler, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryPreview } from "../bindings/DirectoryPreview";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { ArtistIdentity, type Activity } from "./ArtistIdentity";
import type { ArtistHead } from "./ArtistsView";

type Preview = Pick<DirectoryPreview, "workId" | "page" | "url">;

function Thumbs({ previews }: { previews: Preview[] }) {
  const slots = Array.from({ length: 3 }, (_, index) => previews[index] ?? null);
  const empty = previews.length === 0;
  return (
    <span className={empty ? "pw-dir-thumbs is-empty" : "pw-dir-thumbs"} aria-hidden="true">
      {empty ? (
        <span className="pw-dir-thumb-empty">
          <ImageIcon size={16} strokeWidth={1.75} trigger="none" />
        </span>
      ) : (
        slots.map((work, index) =>
          work ? (
            <img
              key={`${work.workId}:${work.page}`}
              src={pixivImageSrc(work.url) ?? undefined}
              alt=""
              loading="lazy"
              decoding="async"
            />
          ) : (
            <span key={`empty-${index}`} className="pw-dir-thumb-empty" />
          ),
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
