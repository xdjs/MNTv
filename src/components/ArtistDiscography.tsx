import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, X } from "lucide-react";
import RemoteImage from "@/components/RemoteImage";
import { cn } from "@/lib/utils";
import {
  filterReleases, groupReleases, latestRelease, releaseKindLabel, releaseTitle, releaseYear,
  type Release, type ReleaseGroupId,
} from "@/lib/discography";

/** Releases shown per group before "Show all", in the combined view. */
const COLLAPSED = 6;
const heading = { fontFamily: "'Nunito Sans', sans-serif" };

function meta(release: Release) {
  return [releaseYear(release.releaseDate), releaseKindLabel(release)].filter(Boolean).join(" · ");
}

function Artwork({ release, className }: { release: Release; className: string }) {
  const title = releaseTitle(release.title);
  return (
    <RemoteImage
      src={release.imageUrl}
      alt=""
      className={cn("object-cover", className)}
      fallback={
        <div className={cn("flex items-center justify-center bg-foreground/10", className)}>
          <span className="text-xl font-bold text-foreground/30">{title[0] || "?"}</span>
        </div>
      }
    />
  );
}

function ReleaseTile({ release }: { release: Release }) {
  const navigate = useNavigate();
  return (
    <li>
      <button
        type="button"
        onClick={() => navigate(release.href)}
        className="group w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <div className="aspect-square w-full overflow-hidden rounded-xl bg-foreground/5">
          <Artwork release={release} className="h-full w-full transition-transform duration-200 group-hover:scale-105" />
        </div>
        <p className="mt-2 text-sm font-bold leading-tight text-foreground line-clamp-2">{releaseTitle(release.title)}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{meta(release)}</p>
      </button>
    </li>
  );
}

/**
 * The artist page's discography: a latest-release highlight, a title search,
 * and releases grouped into Albums / Singles & EPs / Compilations with a
 * count each. Tapping a release opens its album page, as the old row did.
 */
export default function ArtistDiscography({ releases }: { releases: Release[] }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | ReleaseGroupId>("all");
  const [expanded, setExpanded] = useState<ReleaseGroupId[]>([]);

  const allGroups = useMemo(() => groupReleases(releases), [releases]);
  const matches = useMemo(() => filterReleases(releases, query), [releases, query]);
  const matchedGroups = useMemo(() => groupReleases(matches), [matches]);
  const latest = useMemo(() => latestRelease(releases), [releases]);

  if (releases.length === 0) return null;

  const searching = query.trim().length > 0;
  // A filter can outlive its group when the artist changes under the page.
  const active = filter !== "all" && allGroups.some(group => group.id === filter) ? filter : "all";
  const count = (id: ReleaseGroupId) => matchedGroups.find(group => group.id === id)?.releases.length ?? 0;
  const visible = active === "all" ? matchedGroups : matchedGroups.filter(group => group.id === active);
  const chips = [
    { id: "all" as const, label: "All", count: matches.length },
    ...allGroups.map(group => ({ id: group.id, label: group.label, count: count(group.id) })),
  ];

  return (
    <section aria-labelledby="discography-heading" className="px-4 md:px-10 mb-6 md:mb-10">
      <h2 id="discography-heading" className="mb-3 text-lg md:text-xl font-bold text-foreground/90 tracking-tight" style={heading}>
        Discography
      </h2>

      {latest && !searching && active === "all" && (
        <button
          type="button"
          onClick={() => navigate(latest.href)}
          aria-label={`Latest release: ${releaseTitle(latest.title)}`}
          className="mb-4 flex w-full max-w-xl items-center gap-4 rounded-2xl bg-foreground/5 p-3 text-left transition-colors hover:bg-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Artwork release={latest} className="h-20 w-20 shrink-0 rounded-xl" />
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-primary" style={heading}>Latest release</p>
            <p className="mt-1 text-base font-bold leading-tight text-foreground line-clamp-2">{releaseTitle(latest.title)}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{meta(latest)}</p>
          </div>
        </button>
      )}

      <div className="relative mb-3 max-w-xl">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          // Arrow keys and Backspace drive the page's TV-remote navigation.
          onKeyDown={e => e.stopPropagation()}
          placeholder="Search releases"
          aria-label="Search releases"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          // 16px keeps iOS from zooming the page when the field is focused.
          className="h-11 w-full rounded-full border border-foreground/10 bg-foreground/5 pl-9 pr-11 text-base text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/60 [&::-webkit-search-cancel-button]:appearance-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {allGroups.length > 1 && (
        <div role="group" aria-label="Filter releases" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0" style={{ scrollbarWidth: "none" }}>
          {chips.map(chip => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active === chip.id}
              onClick={() => setFilter(chip.id)}
              className={cn(
                "shrink-0 rounded-full px-4 py-2 text-sm font-bold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary",
                active === chip.id ? "bg-foreground text-background" : "bg-foreground/10 text-foreground/80 hover:bg-foreground/20",
              )}
            >
              {chip.label} <span className="font-normal opacity-70">{chip.count}</span>
            </button>
          ))}
        </div>
      )}

      {visible.length === 0 && (
        <p role="status" className="py-6 text-sm text-muted-foreground">
          {searching ? `No releases match “${query.trim()}”.` : "No releases here."}
        </p>
      )}

      {visible.map(group => {
        const collapsible = active === "all" && !searching && group.releases.length > COLLAPSED;
        const open = !collapsible || expanded.includes(group.id);
        const shown = open ? group.releases : group.releases.slice(0, COLLAPSED);
        return (
          <div key={group.id} className="mb-6 last:mb-0">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h3 className="text-base font-bold text-foreground/90" style={heading}>
                {group.label} <span className="text-sm font-normal text-muted-foreground">{group.releases.length}</span>
              </h3>
              {collapsible && (
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setExpanded(ids => open ? ids.filter(id => id !== group.id) : [...ids, group.id])}
                  className="-my-2 py-2 text-sm font-bold text-primary hover:underline"
                >
                  {open ? "Show less" : `Show all ${group.releases.length}`}
                </button>
              )}
            </div>
            <ul aria-label={group.label} className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-4 md:gap-x-5 lg:grid-cols-5 xl:grid-cols-6">
              {shown.map(release => <ReleaseTile key={release.id} release={release} />)}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
