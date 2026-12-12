import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentReport } from "../api";

const getContentReports = vi.fn();
const updateContentReportStatus = vi.fn();

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    api: {
      getContentReports: (...args: unknown[]) => getContentReports(...args),
      updateContentReportStatus: (...args: unknown[]) => updateContentReportStatus(...args)
    }
  };
});

import { ContentReportsPanel } from "../components/ContentReportsPanel";

function report(overrides: Partial<ContentReport> = {}): ContentReport {
  return {
    language: "spanish",
    itemId: "es-fo-a2-51",
    status: "open",
    reports: 2,
    reasons: { hint: 2 },
    comments: [{ text: "'tiempo' shows as weather", reason: "hint", createdAt: "2026-12-12T09:00:00.000Z" }],
    lastReportedAt: "2026-12-12T09:00:00.000Z",
    resolvedAt: null,
    category: "food_cooking",
    level: "a2",
    exerciseType: "cloze_sentence",
    prompt: "We ate at home",
    correctAnswer: "Comimos",
    acceptedAnswers: [],
    translation: "",
    missing: false,
    ...overrides
  };
}

describe("ContentReportsPanel", () => {
  beforeEach(() => {
    getContentReports.mockReset();
    updateContentReportStatus.mockReset();
  });

  it("lists open reports with their reasons and comments", async () => {
    getContentReports.mockResolvedValue({ reports: [report()] });
    render(<ContentReportsPanel openReportCount={1} onOpenReportCountChange={() => {}} />);

    expect(await screen.findByText("es-fo-a2-51")).toBeInTheDocument();
    expect(getContentReports).toHaveBeenCalledWith("open");
    expect(screen.getByText("Comimos")).toBeInTheDocument();
    expect(screen.getByText(/A translation or word hint is wrong/)).toBeInTheDocument();
    expect(screen.getByText(/'tiempo' shows as weather/)).toBeInTheDocument();
    expect(screen.getByText(/2 learners/)).toBeInTheDocument();
  });

  it("filters by status", async () => {
    const user = userEvent.setup();
    getContentReports.mockImplementation(async (status: string) => ({
      reports: status === "in_progress" ? [report({ itemId: "es-fo-a1-39", status: "in_progress" })] : []
    }));
    render(<ContentReportsPanel openReportCount={0} onOpenReportCountChange={() => {}} />);

    expect(await screen.findByText("No open reports.")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "In progress" }));

    expect(await screen.findByText("es-fo-a1-39")).toBeInTheDocument();
    expect(getContentReports).toHaveBeenLastCalledWith("in_progress");
    // A card offers every status but its own.
    expect(screen.queryByRole("button", { name: "Mark in progress" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reopen" })).toBeInTheDocument();
  });

  it("moves a report to another status and updates the open count", async () => {
    const user = userEvent.setup();
    const onCount = vi.fn();
    getContentReports.mockResolvedValue({ reports: [report()] });
    updateContentReportStatus.mockResolvedValue({ ok: true, updated: 1, openCount: 0 });
    render(<ContentReportsPanel openReportCount={1} onOpenReportCountChange={onCount} />);

    await user.click(await screen.findByRole("button", { name: "Mark resolved" }));

    expect(updateContentReportStatus).toHaveBeenCalledWith({
      language: "spanish",
      itemId: "es-fo-a2-51",
      status: "resolved"
    });
    await waitFor(() => expect(onCount).toHaveBeenCalledWith(0));
    expect(screen.queryByText("Comimos")).not.toBeInTheDocument();
    expect(screen.getByText("es-fo-a2-51 moved to resolved.")).toBeInTheDocument();
  });
});
