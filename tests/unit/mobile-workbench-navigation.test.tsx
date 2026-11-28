// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("allotment", () => ({
  Allotment: Object.assign(
    ({ children, className }: { children: React.ReactNode; className?: string }) => (
      <div data-testid="desktop-workbench" className={className}>{children}</div>
    ),
    {
      Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    },
  ),
}));

vi.mock("@/features/conversations/components/conversation-sidebar", () => ({
  ConversationSidebar: () => <div data-testid="conversation-sidebar">Conversation panel</div>,
}));

vi.mock("@/features/projects/components/navbar", () => ({
  Navbar: () => <div data-testid="project-navbar">Project navbar</div>,
}));

import { ProjectIdLayout } from "@/features/projects/components/project-id-layout";
import type { Id } from "@/../convex/_generated/dataModel";

type MobileSurface = "explorer" | "editor" | "preview" | "terminal" | "chat";
const projectId = "project_mobile_test" as Id<"projects">;

const TestWorkbench = ({
  mobileSurface,
}: {
  projectId: Id<"projects">;
  mobileSurface?: MobileSurface;
}) => (
  <div data-testid="workbench-child" data-mobile-surface={mobileSurface ?? "desktop"}>
    Project workbench
  </div>
);

function mockViewport(initiallyMobile: boolean) {
  let isMobile = initiallyMobile;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const matchMediaDescriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");
  const innerWidthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
  const mediaQuery = {
    get matches() {
      return isMobile;
    },
    media: "(max-width: 1023px)",
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    },
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: () => mediaQuery,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: initiallyMobile ? 320 : 1280,
  });

  return {
    resize(nextMobile: boolean) {
      isMobile = nextMobile;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: nextMobile ? 320 : 1280,
      });
      listeners.forEach((listener) => listener(mediaQuery));
    },
    restore() {
      if (matchMediaDescriptor) {
        Object.defineProperty(window, "matchMedia", matchMediaDescriptor);
      } else {
        delete (window as unknown as { matchMedia?: (query: string) => MediaQueryList }).matchMedia;
      }
      if (innerWidthDescriptor) {
        Object.defineProperty(window, "innerWidth", innerWidthDescriptor);
      }
    },
  };
}

let restoreViewport: (() => void) | undefined;

function renderLayout() {
  return render(
    <ProjectIdLayout projectId={projectId}>
      <TestWorkbench projectId={projectId} />
    </ProjectIdLayout>,
  );
}

afterEach(() => {
  cleanup();
  restoreViewport?.();
  restoreViewport = undefined;
});

describe("mobile workbench navigation (Issue #164)", () => {
  it("supports all five mobile surfaces with a selected state at 320px", () => {
    const viewport = mockViewport(true);
    restoreViewport = viewport.restore;
    renderLayout();

    const navigation = screen.getByRole("navigation", {
      name: "Mobile workbench navigation",
    });
    expect(window.innerWidth).toBe(320);
    expect(navigation).toHaveClass("grid-cols-5");
    expect(navigation.querySelectorAll("button")).toHaveLength(5);

    const editorButton = screen.getByRole("button", { name: "Editor" });
    expect(editorButton).toHaveAttribute("aria-pressed", "true");

    for (const surface of ["Explorer", "Editor", "Preview", "Terminal", "Chat"]) {
      const button = screen.getByRole("button", { name: surface });
      expect(button).toHaveClass("min-w-0");
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-pressed", "true");
    }

    expect(screen.getByTestId("workbench-child")).toHaveAttribute(
      "data-mobile-surface",
      "chat",
    );
    expect(screen.getByTestId("conversation-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("conversation-sidebar").parentElement).not.toHaveAttribute(
      "hidden",
    );
    expect(screen.getByTestId("project-navbar").parentElement).toHaveClass("overflow-hidden");
  });

  it("keeps the selected mobile surface when switching to desktop and back", async () => {
    const viewport = mockViewport(true);
    restoreViewport = viewport.restore;
    renderLayout();

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    viewport.resize(false);

    await waitFor(() => {
      expect(screen.queryByRole("navigation", {
        name: "Mobile workbench navigation",
      })).not.toBeInTheDocument();
      expect(screen.getByTestId("workbench-child")).toHaveAttribute(
        "data-mobile-surface",
        "desktop",
      );
    });

    viewport.resize(true);
    await waitFor(() => {
      expect(screen.getByTestId("workbench-child")).toHaveAttribute(
        "data-mobile-surface",
        "preview",
      );
    });
  });

  it("keeps the desktop split layout and conversation panel unchanged", () => {
    const viewport = mockViewport(false);
    restoreViewport = viewport.restore;
    renderLayout();

    expect(screen.queryByRole("navigation", {
      name: "Mobile workbench navigation",
    })).not.toBeInTheDocument();
    expect(screen.getByTestId("desktop-workbench")).toBeInTheDocument();
    expect(screen.getByTestId("conversation-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("workbench-child")).toHaveAttribute(
      "data-mobile-surface",
      "desktop",
    );
  });
});
