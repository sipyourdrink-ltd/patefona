import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { YouTubeFrame } from "../components/YouTubeFrame";

afterEach(() => { cleanup(); delete window.YT; });

it("updates the translated video label and error without restarting the embedded player", async () => {
  const destroy = vi.fn();
  let onError: ((event: { data: number }) => void) | undefined;
  const Player = vi.fn().mockImplementation(function (_frame, options) {
    onError = options.events.onError;
    return { destroy };
  });
  window.YT = { Player: Player as NonNullable<typeof window.YT>["Player"] };
  const { rerender, unmount } = render(<YouTubeFrame videoId="abcdefghijk" title="YouTube 视频播放器" errorLabel="暂时无法播放电视节目，请重试。" />);
  await waitFor(() => expect(document.querySelector("iframe")).toHaveAttribute("title", "YouTube 视频播放器"));
  const frame = document.querySelector("iframe");
  rerender(<YouTubeFrame videoId="abcdefghijk" title="YouTube वीडियो प्लेयर" errorLabel="टीवी प्रसारण अभी नहीं चल सका। फिर से कोशिश करें।" />);
  expect(document.querySelector("iframe")).toBe(frame);
  expect(frame).toHaveAttribute("title", "YouTube वीडियो प्लेयर");
  expect(Player).toHaveBeenCalledTimes(1);
  act(() => onError?.({ data: 100 }));
  expect(screen.getByRole("alert")).toHaveTextContent("टीवी प्रसारण अभी नहीं चल सका। फिर से कोशिश करें।");
  unmount();
  expect(destroy).toHaveBeenCalledTimes(1);
});
