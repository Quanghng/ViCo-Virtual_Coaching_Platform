import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { ExampleClip } from "@/app/_components/ExampleClip";
import { figureAt } from "@/app/_components/pose";

it("moves the example clip to the selected note and marks it", () => {
  render(<ExampleClip />);
  const slider = screen.getByRole<HTMLInputElement>("slider", { name: "Position in the example clip" });
  const note = screen.getByRole("button", { name: /0:05\.8/ });
  fireEvent.click(note);
  expect(slider.value).toBe("5.8");
  expect(note.getAttribute("aria-current")).toBe("true");
  fireEvent.change(slider, { target: { value: "3.9" } });
  expect(screen.getByRole("button", { name: /0:03\.8/ }).getAttribute("aria-current")).toBe("true");
});

it("draws a complete figure from the first to the last moment", () => {
  for (let time = 0; time <= 8; time += 0.1) expect(JSON.stringify(figureAt(time, 0))).not.toMatch(/NaN|undefined/);
  expect(figureAt(8, 0).body).not.toMatch(/NaN|undefined/);
});
