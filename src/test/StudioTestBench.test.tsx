import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StudioTestBench } from "../components/StudioTestBench";
import * as signals from "../lib/studioTestSignal";

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it("identifies PF using international Morse spacing and keeps every signal short", () => {
  const dots = signals.TEST_SIGNALS.call.pulses;
  expect(dots.map((p) => Math.round(p.length / 0.16))).toEqual([1, 3, 3, 1, 1, 1, 3, 1]);
  expect(dots[4].at - dots[3].at - dots[3].length).toBeCloseTo(3 * 0.16);
  expect(signals.TEST_SIGNALS.cue.pulses.map((p) => p.at)).toEqual([0, 0.4, 0.8]);
  for (const key of ["line", "cue", "call"] as const) {
    expect(signals.signalLength(key)).toBeLessThan(4);
    const vibration = signals.vibrationPattern(key);
    expect(vibration.every((value) => value > 0)).toBe(true);
    expect(vibration.filter((_, index) => index % 2 === 0).every((duration) => duration <= 40)).toBe(true);
  }
});

it("runs a silent visual sequence, supports replay and resets the local controls", () => {
  vi.useFakeTimers();
  const audio = vi.spyOn(signals, "openTestAudio");
  render(<StudioTestBench lang="en" />);
  fireEvent.click(screen.getByRole("button", { name: /Studio test bench/ }));
  expect(screen.getByRole("button", { name: "Test sound" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("button", { name: /Call sign PF/ }));
  expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Call sign PF · Testing");
  fireEvent.click(screen.getByRole("button", { name: /Cue pips/ }));
  act(() => vi.advanceTimersByTime(1100));
  expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Cue pips · Complete");
  expect(screen.getByTestId("bench-peak")).toHaveTextContent("—");
  expect(audio).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Ready");
});

it.each(["drawer close", "navigation"])("cancels a pending audio start on %s", async (action) => {
  let resume!: () => void;
  const ready = new Promise<void>((resolve) => { resume = resolve; });
  const stop = vi.fn();
  vi.spyOn(signals, "openTestAudio").mockReturnValue({
    ready, stop, context: {} as AudioContext, output: {} as GainNode, rmsDbfs: () => -24,
  });
  render(<StudioTestBench lang="en" />);
  const drawer = screen.getByRole("button", { name: /Studio test bench/ });
  fireEvent.click(drawer);
  fireEvent.click(screen.getByRole("button", { name: "Test sound" }));
  fireEvent.click(screen.getByRole("button", { name: /Line tone/ }));
  expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Starting");
  const originalUrl = location.href;
  try {
    if (action === "navigation") history.replaceState(null, "", "/shelf");
    else fireEvent.click(drawer);
    await act(async () => { resume(); await ready; });
  } finally {
    history.replaceState(null, "", originalUrl);
  }
  expect(stop).toHaveBeenCalledOnce();
  if (action === "navigation") {
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Stopped");
    return;
  }
  fireEvent.click(drawer);
  expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Ready");
  expect(screen.getByRole("button", { name: "Test sound" })).toHaveAttribute("aria-pressed", "false");
});

it("keeps the Russian visual pattern usable when Web Audio is unavailable", () => {
  vi.useFakeTimers();
  vi.spyOn(signals, "openTestAudio").mockImplementation(() => { throw new Error("unavailable"); });
  render(<StudioTestBench lang="ru" />);
  fireEvent.click(screen.getByRole("button", { name: /Испытательный стенд/ }));
  expect(screen.queryByRole("button", { name: "Виброотклик" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Звук стенда" }));
  fireEvent.click(screen.getByRole("button", { name: /Три сигнала/ }));
  expect(screen.getByText(/Звук недоступен/)).toBeVisible();
  act(() => vi.advanceTimersByTime(1100));
  expect(screen.getByText("Три сигнала · Готово")).toBeVisible();
  expect(screen.getByTestId("bench-peak")).toHaveTextContent("—");
});
