// @vitest-environment jsdom
import { expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FamilyCalendar } from "./family-calendar";
import type { DashboardProfile } from "@/lib/domain";
import { progress } from "@/lib/family-progress";

it("opens the family goals, shows leap day and navigates to prior years", () => {
  const profile = { name:"Test", progress:progress(new Map([["2024-02-29",60]]),"2024-02-29",150,300) } as DashboardProfile;
  const view = render(<FamilyCalendar profile={profile} profiles={[profile]}/>);
  fireEvent.click(screen.getByText(/Serie/));
  fireEvent.click(screen.getByTitle("29.02.2024 · 60 Min."));
  expect(screen.getByText(/2024 · 29.02.2024/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Vorjahr"));
  expect(screen.getByText(/2023 · Tag/)).toBeTruthy();
  fireEvent.click(screen.getByText("Schließen"));
  expect(screen.queryByRole("dialog")).toBeNull();
  view.unmount();
});
