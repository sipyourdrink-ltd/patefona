import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RearPanel } from "../components/RearPanel";

it("skips a transport's unavailable patch jacks on click and arrow navigation", () => {
  const select = vi.fn();
  const { rerender } = render(<RearPanel isFlipped onFlip={() => {}} lang="en" lamp="clean"
    availableLamps={["clean", "am"]} onSelectLamp={select} />);
  const [clean, warm, am] = screen.getAllByRole("radio");
  expect(warm).toHaveAttribute("aria-disabled", "true");
  expect(warm).toHaveAttribute("tabindex", "-1");
  fireEvent.click(warm);
  expect(select).not.toHaveBeenCalled();
  clean.focus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(select).toHaveBeenLastCalledWith("am");
  expect(am).toHaveFocus();

  rerender(<RearPanel isFlipped onFlip={() => {}} lang="en" lamp="am"
    availableLamps={["clean", "am"]} airplayActive amReason="AM requires local audio" onSelectLamp={select} />);
  expect(am).toHaveAttribute("aria-disabled", "true");
  expect(am).toHaveAttribute("title", "AM requires local audio");
  expect(warm).not.toHaveAttribute("title");
  expect(clean).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
  expect(select).toHaveBeenLastCalledWith("clean");
});

it.each([
  { reason: "DSP availability changes", change: { dspDisabled: true } },
  { reason: "the transport removes AM", change: { availableLamps: ["clean"] as const } },
])("recovers focus when $reason even if the tab stop stays the same", ({ change }) => {
  const select = vi.fn();
  const props = { isFlipped: true, onFlip: () => {}, lamp: "clean", availableLamps: ["clean", "am"], onSelectLamp: select } as const;
  const { rerender } = render(<RearPanel {...props} availableLamps={["clean", "warm", "am"]} />);
  const [clean, , am] = screen.getAllByRole("radio");
  fireEvent.click(am);
  expect(document.activeElement).toBe(am);
  select.mockClear();
  rerender(<RearPanel {...props} />);
  expect(document.activeElement).toBe(am);
  rerender(<RearPanel {...props} {...change} />);
  expect(document.activeElement).toBe(clean);
  expect(select).not.toHaveBeenCalled();
});

it("moves focus to service when the last jack disappears and preserves unrelated focus", () => {
  const view = (availableLamps: readonly ("clean" | "am")[]) => <>
    <button>Outside receiver</button>
    <RearPanel isFlipped onFlip={() => {}} lamp="am" availableLamps={availableLamps} />
  </>;
  const { container, rerender } = render(view(["clean", "am"]));
  screen.getAllByRole("radio")[2].focus();
  rerender(view([]));
  expect(document.activeElement).toBe(container.querySelector("#rearCalBtn"));
  rerender(view(["clean", "am"]));
  expect(document.activeElement).toBe(container.querySelector("#rearCalBtn"));
  const outside = screen.getByRole("button", { name: "Outside receiver" });
  outside.focus();
  rerender(view([]));
  expect(document.activeElement).toBe(outside);
});

it("leaves an unsupported transport disconnected and restores the selected radio jack", () => {
  const select = vi.fn();
  const props = { isFlipped: true, onFlip: () => {}, lang: "en", lamp: "warm", onSelectLamp: select } as const;
  const { container, rerender } = render(<RearPanel {...props} availableLamps={[]} />);
  for (const jack of screen.getAllByRole("radio")) {
    expect(jack).toHaveAttribute("aria-disabled", "true");
    expect(jack).toHaveAttribute("aria-checked", "false");
    expect(jack).toHaveAttribute("tabindex", "-1");
    fireEvent.click(jack);
    fireEvent.keyDown(jack, { key: "ArrowRight" });
  }
  expect(select).not.toHaveBeenCalled();
  expect(container.querySelector(".rear-cord-body")).toBeNull();
  rerender(<RearPanel {...props} availableLamps={["clean", "am"]} />);
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  expect(screen.getAllByRole("radio")[0]).toHaveAttribute("tabindex", "0");
  rerender(<RearPanel {...props} />);
  const warm = screen.getAllByRole("radio")[1];
  expect(warm).toHaveAttribute("aria-checked", "true");
  expect(warm).toHaveAttribute("tabindex", "0");
  expect(container.querySelector(".rear-cord-body")).toBeInTheDocument();
});
