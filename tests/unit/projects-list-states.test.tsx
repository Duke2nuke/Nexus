// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const mockProjectAlpha = {
  _id: "project_alpha",
  name: "Alpha workspace",
  updatedAt: 1_700_000_000_000,
};
const mockProjectBeta = {
  _id: "project_beta",
  name: "Beta workspace",
  updatedAt: 1_700_000_100_000,
};
let mockProjects:
  | typeof mockProjectAlpha[]
  | undefined = [mockProjectAlpha, mockProjectBeta];
let mockShouldThrow = false;
const mockDeleteProject = vi.fn();
const mockOnNewProject = vi.fn();

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock("next/font/google", () => ({
  Poppins: () => ({ className: "mock-poppins" }),
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({
    asChild,
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    asChild?: boolean;
    children: React.ReactNode;
  }) => {
    if (asChild && React.isValidElement(children)) {
      return React.cloneElement(children as React.ReactElement, props as never);
    }
    return <button {...props}>{children}</button>;
  },
}));

vi.mock("@/components/ui/kbd", () => ({
  Kbd: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

vi.mock("@/components/ui/spinner", () => ({
  Spinner: () => <div role="status">Loading</div>,
}));

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: () => null,
  DropdownMenuItem: () => null,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/features/projects/components/delete-project-dialog", () => ({
  DeleteProjectDialog: () => null,
}));

vi.mock("@/features/projects/hooks/use-projects", () => ({
  useProject: (projectId: string | null) => {
    if (!projectId) return undefined;
    return mockProjects?.find((project) => project._id === projectId) ?? null;
  },
  useProjectsPartial: () => {
    if (mockShouldThrow) throw new Error("Convex query failed");
    return mockProjects;
  },
  useDeleteProject: () => mockDeleteProject,
  useCreateProject: () => vi.fn(),
}));

import { ProjectsList } from "@/features/projects/components/projects-list";
import { useSelectedProjectStore } from "@/features/projects/store/use-selected-project-store";

describe("project list loading, empty and error states (Issue #130)", () => {
  beforeEach(() => {
    mockProjects = [mockProjectAlpha, mockProjectBeta];
    mockShouldThrow = false;
    vi.clearAllMocks();
    sessionStorage.clear();
    useSelectedProjectStore.setState({ selectedProjectId: null });
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    useSelectedProjectStore.setState({ selectedProjectId: null });
    vi.restoreAllMocks();
  });

  it("shows skeleton rows while the query is pending, and nothing else", () => {
    mockProjects = undefined;

    render(<ProjectsList onViewAll={vi.fn()} onNewProject={mockOnNewProject} />);

    expect(
      screen.getByRole("status", { name: "Loading projects" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load your projects"),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows an empty state with a CTA that opens the new-project flow", () => {
    mockProjects = [];

    render(<ProjectsList onViewAll={vi.fn()} onNewProject={mockOnNewProject} />);

    expect(screen.getByText("No projects yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Loading projects" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load your projects"),
    ).not.toBeInTheDocument();

    const cta = screen.getByRole("button", { name: "Create a project" });
    fireEvent.click(cta);
    expect(mockOnNewProject).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state without a CTA when no new-project handler is wired", () => {
    mockProjects = [];

    render(<ProjectsList onViewAll={vi.fn()} />);

    expect(screen.getByText("No projects yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create a project" }),
    ).not.toBeInTheDocument();
  });

  it("shows a retryable error state when the query fails, and retry reloads the list", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockShouldThrow = true;

    render(<ProjectsList onViewAll={vi.fn()} onNewProject={mockOnNewProject} />);

    expect(screen.getByText("Couldn't load your projects")).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Loading projects" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    // The query recovers: retry remounts the list and re-subscribes.
    mockShouldThrow = false;
    mockProjects = [mockProjectAlpha];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      screen.queryByText("Couldn't load your projects"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Last updated")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Alpha workspace/ }),
    ).toHaveAttribute("href", "/projects/project_alpha");
  });

  it("shows the error state again when retry also fails", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockShouldThrow = true;

    render(<ProjectsList onViewAll={vi.fn()} onNewProject={mockOnNewProject} />);

    expect(screen.getByText("Couldn't load your projects")).toBeInTheDocument();

    // Retry while the query is still failing: the boundary catches again.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.getByText("Couldn't load your projects")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("keeps the existing cards when projects load normally", () => {
    render(<ProjectsList onViewAll={vi.fn()} onNewProject={mockOnNewProject} />);

    expect(screen.getByText("Last updated")).toBeInTheDocument();
    expect(screen.getByText("Recent projects")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Alpha workspace/ }),
    ).toHaveAttribute("href", "/projects/project_alpha");
    expect(
      screen.getByRole("link", { name: /Beta workspace/ }),
    ).toHaveAttribute("href", "/projects/project_beta");
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load your projects"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Loading projects" }),
    ).not.toBeInTheDocument();
  });
});
