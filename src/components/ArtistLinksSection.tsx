import { ExternalLink, Globe } from "lucide-react";
import RemoteImage from "@/components/RemoteImage";
import { isSafeUrl } from "@/lib/urlSafety";
import type { ArtistLink, ArtistLinkSections } from "@/lib/artistLinks/artistLinkSections";

const heading = { fontFamily: "'Nunito Sans', sans-serif" };

function LinkList({ label, links }: { label: string; links: ArtistLink[] }) {
  if (links.length === 0) return null;
  return (
    <ul aria-label={label} className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {links.map(link => (
        <li key={link.href}>
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-12 items-center gap-3 rounded-xl bg-foreground/5 px-3 py-2 text-sm font-bold text-foreground transition-colors hover:bg-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-foreground/10 text-foreground/70">
              <RemoteImage src={link.iconUrl} alt="" className="h-full w-full object-cover" fallback={<Globe size={16} />} />
            </span>
            <span className="min-w-0 flex-1 truncate">{link.label}</span>
            <ExternalLink size={14} className="shrink-0 text-muted-foreground" aria-hidden />
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * The artist's links from Music Nerd: ways to support them first, then
 * everywhere else they are. Renders nothing when there are no links.
 */
export default function ArtistLinksSection({ sections }: { sections: ArtistLinkSections }) {
  // Last guard before an href, whatever built the list.
  const support = sections.support.filter(link => isSafeUrl(link.href));
  const links = sections.links.filter(link => isSafeUrl(link.href));
  if (support.length === 0 && links.length === 0) return null;
  return (
    <section aria-labelledby="artist-links-heading" className="px-4 md:px-10 mb-6 md:mb-10">
      <h2 id="artist-links-heading" className="mb-3 text-lg md:text-xl font-bold text-foreground/90 tracking-tight" style={heading}>
        Links
      </h2>
      {support.length > 0 && (
        <div className="mb-5">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-primary" style={heading}>Support</h3>
          <LinkList label="Support" links={support} />
        </div>
      )}
      {links.length > 0 && (
        <div>
          {support.length > 0 && (
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground" style={heading}>More links</h3>
          )}
          <LinkList label={support.length > 0 ? "More links" : "Links"} links={links} />
        </div>
      )}
    </section>
  );
}
