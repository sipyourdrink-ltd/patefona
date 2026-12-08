import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { App } from "../App";

function renderApp() {
  return render(
    <BrowserRouter>
      <App />
    </BrowserRouter>
  );
}

describe("App", () => {
  it("renders top bar with nav links", () => {
    renderApp();
    expect(screen.getByRole("link", { name: /patefona/i })).toBeInTheDocument();
  });

  it("renders main landmark", () => {
    renderApp();
    expect(screen.getByRole("main")).toBeInTheDocument();
  });

  it("renders footer", () => {
    renderApp();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });
});
