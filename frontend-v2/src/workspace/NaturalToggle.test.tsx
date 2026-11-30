// Curator test 2026-11-30: the curator marks a structure Natural or Synthetic (a pair of toggle
// buttons); a click on the active one clears the mark. Saved on its own (PUT .../natural).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import NaturalToggle from "./NaturalToggle";

function show(natural: boolean | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NaturalToggle paperId="p1" segmentId="s1" natural={natural} tag="[01]" box={[1, 2, 30, 40]} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe("NaturalToggle", () => {
  it("shows the mark as pressed buttons", () => {
    show(false);
    expect(screen.getByRole("button", { name: "Natural [01]" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Synthetic [01]" })).toHaveAttribute("aria-pressed", "true");
  });

  it("a click sets the mark; a click on the active one clears it", async () => {
    const put = vi.spyOn(api, "putNatural").mockImplementation((_s, natural) => Promise.resolve({ natural }));
    show(null);
    fireEvent.click(screen.getByRole("button", { name: "Synthetic [01]" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("s1", false, [1, 2, 30, 40])); // the box shown
    expect(screen.getByRole("button", { name: "Synthetic [01]" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Synthetic [01]" }));
    await waitFor(() => expect(put).toHaveBeenLastCalledWith("s1", null, [1, 2, 30, 40]));
    expect(screen.getByRole("button", { name: "Synthetic [01]" })).toHaveAttribute("aria-pressed", "false");
  });

  it("a failed save takes the mark back", async () => {
    vi.spyOn(api, "putNatural").mockRejectedValue(new Error("down"));
    show(true);
    fireEvent.click(screen.getByRole("button", { name: "Synthetic [01]" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Natural [01]" })).toHaveAttribute("aria-pressed", "true"),
    );
  });
});
