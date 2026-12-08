import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ArtistMentionText from "@/components/immersive/ArtistMentionText";

describe("ArtistMentionText", () => {
  it("links each mentioned artist to their MNTV artist page", () => {
    render(<MemoryRouter><p><ArtistMentionText text="Frank Ocean's Blonde shaped DERBY." artists={["Frank Ocean"]} /></p></MemoryRouter>);
    const link = screen.getByRole("link", { name: "Frank Ocean" });
    expect(link.getAttribute("href")).toBe("/artist/real::Frank%20Ocean");
    expect(screen.queryByRole("link", { name: "DERBY" })).toBeNull();
  });
  it("renders plain text when nothing is linked", () => {
    render(<MemoryRouter><p><ArtistMentionText text="Plain copy" /></p></MemoryRouter>);
    expect(screen.getByText("Plain copy")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
