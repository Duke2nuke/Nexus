// @vitest-environment jsdom
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const { mockReset, mockResize } = vi.hoisted(() => ({
  mockReset: vi.fn(),
  mockResize: vi.fn(),
}));

vi.mock("allotment", async () => {
  const React = await import("react");
  const AllotmentComponent = React.forwardRef<
    { reset: () => void; resize: (sizes: number[]) => void },
    { children: React.ReactNode; className?: string }
  >(({ children, className }, ref) => {
    React.useImperativeHandle(ref, () => ({
      reset: mockReset,
      resize: mockResize,
    }), []);
    return (
      <div className={className} data-testid="allotment">
        {children}
        <div className="sash" />
      </div>
    );
  });
  const Pane = ({ children, minSize }: { children: React.ReactNode; minSize?: number }) => (
    <div data-testid="allotment-pane" data-min-size={minSize}>{children}</div>
  );
  return { Allotment: Object.assign(AllotmentComponent, { Pane }) };
});

vi.mock("@/features/conversations/components/conversation-sidebar", () => ({
  ConversationSidebar: () => <div data-testid="conversation-sidebar" />,
}));
vi.mock("@/features/projects/components/navbar", () => ({
  Navbar: () => <div data-testid="navbar" />,
}));

import { ProjectIdLayout } from "@/features/projects/components/project-id-layout";
import type { Id } from "@/../convex/_generated/dataModel";

const projectId = "project_workbench" as Id<"projects">;

const ResetControl = ({
  onResetWorkbenchLayout,
}: {
  onResetWorkbenchLayout?: () => void;
}) => (
  <button type="button" onClick={onResetWorkbenchLayout}>
    Reset outer layout
  </button>
);

describe("workbench panel sizing (Issue #165)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps both visible panels above their usable minimum at a narrow viewport", () => {
    render(
      <ProjectIdLayout projectId={projectId}>
        <ResetControl />
      </ProjectIdLayout>,
    );

    const container = screen.getByTestId("allotment").parentElement as HTMLDivElement;
    Object.defineProperty(container, "clientWidth", {
      configurable: true,
      value: 480,
    });
    // Simulate the browser notifying the layout hook after the viewport size
    // changes. The hook also observes element-level changes with ResizeObserver.
    fireEvent(window, new Event("resize"));

    const minimums = screen
      .getAllByTestId("allotment-pane")
      .map((pane) => Number(pane.getAttribute("data-min-size")));
    expect(minimums).toEqual([112, 360]);
    expect(minimums.reduce((total, size) => total + size, 0) + 8).toBeLessThanOrEqual(
      container.clientWidth,
    );

    const separator = awaitSeparator();
    expect(separator).toHaveAttribute("aria-label", "Resize conversation sidebar");
    expect(separator).toHaveAttribute("aria-valuemin", "0");
    expect(separator).toHaveAttribute("aria-valuemax", "112");
    expect(separator).toHaveAttribute("tabindex", "0");

    fireEvent.keyDown(separator, { key: "End" });
    expect(mockResize).toHaveBeenCalledWith([112, 360]);
  });

  it("resets the outer split through the existing Allotment ref", () => {
    render(
      <ProjectIdLayout projectId={projectId}>
        <ResetControl />
      </ProjectIdLayout>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Reset outer layout" }));
    expect(mockReset).toHaveBeenCalledTimes(1);
  });
});

function awaitSeparator() {
  return screen.getByRole("separator", { name: "Resize conversation sidebar" });
}
