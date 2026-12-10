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
  fireEvent.keyDown(clean, { key: "ArrowRight" });
  expect(select).toHaveBeenLastCalledWith("am");
  expect(am).toHaveFocus();

  rerender(<RearPanel isFlipped onFlip={() => {}} lang="en" lamp="clean"
    availableLamps={["clean", "am"]} airplayActive amReason="AM requires local audio" onSelectLamp={select} />);
  expect(am).toHaveAttribute("aria-disabled", "true");
  expect(am).toHaveAttribute("title", "AM requires local audio");
  expect(warm).not.toHaveAttribute("title");
  fireEvent.keyDown(clean, { key: "ArrowLeft" });
  expect(select).toHaveBeenLastCalledWith("clean");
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
