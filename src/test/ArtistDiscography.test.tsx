import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import ArtistDiscography from "@/components/ArtistDiscography";
import type { Release } from "@/lib/discography";

function release(title: string, releaseDate: string, albumType = "album", totalTracks = 10): Release {
  return { id: title, title, imageUrl: "", releaseDate, albumType, totalTracks, href: "/album/" + encodeURIComponent(title) };
}
const releases = [
  release("Old Album", "2001-05-01"),
  release("Café Nights", "2023-03-03"),
  release("New Single", "2024-02-02", "single", 1),
  release("Night Drive - EP", "2022-01-01", "album", 5),
  release("Best Of", "2010", "compilation"),
];

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
function show(list: Release[] = releases) {
  return render(
    <MemoryRouter initialEntries={["/artist/x"]}>
      <Routes>
        <Route path="/artist/x" element={<ArtistDiscography releases={list} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}
const titles = (name: string) =>
  within(screen.getByRole("list", { name })).getAllByRole("listitem").map(li => li.querySelector("p")?.textContent);
const search = () => screen.getByRole("searchbox", { name: "Search releases" });

describe("ArtistDiscography", () => {
  it("groups releases by type with a count each, newest first", () => {
    show();
    expect(screen.getByRole("heading", { name: "Albums 2" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Singles & EPs 2" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Compilations 1" })).toBeInTheDocument();
    expect(titles("Albums")).toEqual(["Café Nights", "Old Album"]);
    expect(titles("Singles & EPs")).toEqual(["New Single", "Night Drive"]);
    expect(titles("Compilations")).toEqual(["Best Of"]);
  });

  it("shows each release's year and type", () => {
    show();
    const list = screen.getByRole("list", { name: "Singles & EPs" });
    expect(within(list).getByText("2024 · Single")).toBeInTheDocument();
    expect(within(list).getByText("2022 · EP")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Albums" })).getByText("2001 · Album")).toBeInTheDocument();
  });

  it("highlights the latest release and opens it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Latest release: New Single" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/album/New%20Single");
  });

  it("opens a release's album page when tapped", () => {
    show();
    fireEvent.click(within(screen.getByRole("list", { name: "Albums" })).getByText("Old Album"));
    expect(screen.getByTestId("where")).toHaveTextContent("/album/Old%20Album");
  });

  it("offers the type filter only for groups the artist has", () => {
    show();
    const filter = screen.getByRole("group", { name: "Filter releases" });
    expect(within(filter).getAllByRole("button").map(b => b.textContent)).toEqual(
      ["All 5", "Albums 2", "Singles & EPs 2", "Compilations 1"]);
    fireEvent.click(within(filter).getByRole("button", { name: "Singles & EPs 2" }));
    expect(screen.queryByRole("list", { name: "Albums" })).not.toBeInTheDocument();
    expect(titles("Singles & EPs")).toEqual(["New Single", "Night Drive"]);
    expect(screen.queryByRole("button", { name: /Latest release/ })).not.toBeInTheDocument();
  });

  it("has no filter or Compilations when the artist only has albums", () => {
    show([releases[0], releases[1]]);
    expect(screen.queryByRole("group", { name: "Filter releases" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Compilations/)).not.toBeInTheDocument();
  });

  it("filters by title as you type, across groups, ignoring case and accents", () => {
    show();
    fireEvent.change(search(), { target: { value: "NIGHT" } });
    expect(titles("Albums")).toEqual(["Café Nights"]);
    expect(titles("Singles & EPs")).toEqual(["Night Drive"]);
    expect(screen.queryByRole("list", { name: "Compilations" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All 2" })).toBeInTheDocument();

    fireEvent.change(search(), { target: { value: "cafe" } });
    expect(titles("Albums")).toEqual(["Café Nights"]);
    expect(screen.queryByRole("list", { name: "Singles & EPs" })).not.toBeInTheDocument();
  });

  it("says so when nothing matches, and recovers when the search is cleared", () => {
    show();
    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(screen.getByRole("status")).toHaveTextContent("No releases match “zzz”.");
    expect(screen.queryAllByRole("listitem")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("keeps a long group behind Show all instead of dropping releases", () => {
    const many = Array.from({ length: 9 }, (_, i) => release("Album " + i, String(2010 + i)));
    show([...many, release("One Single", "2000", "single", 1)]);
    expect(titles("Albums")).toHaveLength(6);
    const toggle = screen.getByRole("button", { name: "Show all 9" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(titles("Albums")).toHaveLength(9);
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(titles("Albums")).toHaveLength(6);
    // A search or a single-type view is never truncated.
    fireEvent.change(search(), { target: { value: "album" } });
    expect(titles("Albums")).toHaveLength(9);
  });

  it("renders nothing for an artist with no releases", () => {
    const { container } = show([]);
    expect(container).toBeEmptyDOMElement();
  });
});
