// Curator test 2026-11-30: "In COCONUT?" on a structure: a link to the COCONUT compound when it
// is there, "Same skeleton" for another stereo, "Not in COCONUT", or a failed check to try again.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coconutByInchikey, resetCoconutChecks } from "../lookup/coconutInchikey";
import CoconutCheck from "./CoconutCheck";

const KEY = "RYYVLZVUVIJVGH-UHFFFAOYSA-N";
const hits = (...ids: string[]) =>
  new Response(JSON.stringify({ data: { data: ids.map((identifier) => ({ identifier })) } }));

beforeEach(() => resetCoconutChecks());
afterEach(() => vi.unstubAllGlobals());

describe("CoconutCheck", () => {
  it("nothing without an InChIKey", () => {
    const { container } = render(<CoconutCheck inchikey={null} tag="[01]" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks on click and links the compound COCONUT holds", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(hits("CNP0228556.0"))));
    render(<CoconutCheck inchikey={KEY} tag="[01]" />);
    fireEvent.click(screen.getByRole("button", { name: "In COCONUT? [01]" }));
    const link = await screen.findByRole("link", { name: "In COCONUT: CNP0228556.0" });
    expect(link).toHaveAttribute("href", "https://coconut.naturalproducts.net/compounds/CNP0228556.0");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("same skeleton, other stereo", async () => {
    const f = vi.fn().mockResolvedValueOnce(hits()).mockResolvedValueOnce(hits("CNP7"));
    vi.stubGlobal("fetch", f);
    render(<CoconutCheck inchikey={KEY} tag="[01]" />);
    fireEvent.click(screen.getByRole("button", { name: "In COCONUT? [01]" }));
    expect(await screen.findByRole("link", { name: "Same skeleton: CNP7" })).toBeInTheDocument();
  });

  it("not in COCONUT", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(hits())));
    render(<CoconutCheck inchikey={KEY} tag="[01]" />);
    fireEvent.click(screen.getByRole("button", { name: "In COCONUT? [01]" }));
    expect(await screen.findByText("Not in COCONUT")).toBeInTheDocument();
  });

  it("a failed check says so and can be tried again", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 429 })));
    render(<CoconutCheck inchikey={KEY} tag="[01]" />);
    fireEvent.click(screen.getByRole("button", { name: "In COCONUT? [01]" }));
    expect(await screen.findByRole("button", { name: "Check failed, try again [01]" })).toBeInTheDocument();
    expect(screen.queryByText("Not in COCONUT")).toBeNull();
  });

  it("shows an answer found elsewhere (another card or Check all) without a click", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(hits("CNP1"))));
    render(<CoconutCheck inchikey={KEY} tag="[01]" />);
    await act(async () => {
      await coconutByInchikey(KEY);
    });
    expect(screen.getByRole("link", { name: "In COCONUT: CNP1" })).toBeInTheDocument();
  });
});
