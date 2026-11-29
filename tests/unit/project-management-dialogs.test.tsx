// @vitest-environment jsdom
import React from "react";
import { HTTPError } from "ky";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { TooltipProvider } from "@/components/ui/tooltip";

const mockPost = vi.fn();
const mockPush = vi.fn();
const mockToast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const mockOpenUserProfile = vi.fn();
const mockRenameProject = vi.fn();
const mockDeleteProject = vi.fn();
let currentProjects: Array<{
  _id: string;
  name: string;
  importStatus: "completed" | "failed" | "importing" | "pending";
}> = [];

vi.mock("ky", () => ({
  default: { post: (...args: unknown[]) => mockPost(...args) },
  HTTPError: class HTTPError extends Error {
    response: Response;
    constructor(response: Response) {
      super("HTTPError");
      this.response = response;
    }
  },
}));
vi.mock("sonner", () => ({ toast: mockToast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));
vi.mock("@clerk/nextjs", () => ({
  useClerk: () => ({ openUserProfile: mockOpenUserProfile }),
  UserButton: () => null,
}));

vi.mock("next/font/google", () => ({
  Poppins: () => ({ className: "mock-poppins" }),
}));

let currentProject = { _id: "project_1", name: "Current project", updatedAt: 1 };
vi.mock("@/features/projects/hooks/use-projects", () => ({
  useProject: () => currentProject,
  useRenameProject: () => mockRenameProject,
  useProjects: () => currentProjects,
  useDeleteProject: () => mockDeleteProject,
}));

import { NewProjectDialog } from "@/features/projects/components/new-project-dialog";
import { ImportGithubDialog } from "@/features/projects/components/import-github-dialog";
import { Navbar } from "@/features/projects/components/navbar";
import { ProjectsCommandDialog } from "@/features/projects/components/projects-command-dialog";
import { ProjectSettingsDialog } from "@/features/projects/components/project-settings-dialog";

const settleKy = (value: unknown) => ({ json: vi.fn().mockResolvedValue(value) });

describe("project creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockReturnValue(settleKy({ projectId: "project_new" }));
  });

  it("submits the trimmed prompt with the correct payload and navigates", async () => {
    render(<NewProjectDialog open onOpenChange={vi.fn()} />);
    const input = screen.getByPlaceholderText("Ask Nexus to build...");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "  Build a dashboard  " } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      "/api/projects/create-with-prompt",
      { json: { prompt: "Build a dashboard" } },
    ));
    expect(mockPush).toHaveBeenCalledWith("/projects/project_new");
  });

  it("rejects an empty prompt without calling the backend", () => {
    render(<NewProjectDialog open onOpenChange={vi.fn()} />);
    const input = screen.getByPlaceholderText("Ask Nexus to build...");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("disables the prompt while submission is pending", () => {
    mockPost.mockReturnValue({ json: () => new Promise(() => {}) });
    render(<NewProjectDialog open onOpenChange={vi.fn()} />);
    const input = screen.getByPlaceholderText("Ask Nexus to build...");
    fireEvent.change(input, { target: { value: "Build it" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(input).toBeDisabled());
  });

  it("reports a mutation failure", async () => {
    mockPost.mockRejectedValueOnce(new Error("create failed"));
    render(<NewProjectDialog open onOpenChange={vi.fn()} />);
    const input = screen.getByPlaceholderText("Ask Nexus to build...");
    fireEvent.change(input, { target: { value: "Build it" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith("Unable to create project"));
  });
});

describe("GitHub import dialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockReturnValue(settleKy({ projectId: "project_imported" }));
  });

  it.each(["https://github.com/owner/repo", "https://github.com/owner/repo.git"])(
    "previews and confirms a valid repository URL: %s",
    async (url) => {
      const preview = {
        success: true,
        owner: "owner",
        repo: "repo",
        defaultBranch: "main",
        fileCount: 1,
        sampleFiles: ["README.md"],
      };
      const onOpenChange = vi.fn();
      mockPost
        .mockReturnValueOnce(settleKy(preview))
        .mockReturnValueOnce(settleKy({
          success: true,
          projectId: "project_imported",
          eventId: "event_1",
        }));

      render(<ImportGithubDialog open onOpenChange={onOpenChange} />);
      const input = screen.getByLabelText("Repository URL");
      expect(input).toHaveFocus();
      fireEvent.change(input, { target: { value: url } });
      fireEvent.submit(input.closest("form")!);

      await waitFor(() => expect(mockPost).toHaveBeenNthCalledWith(
        1,
        "/api/github/preview",
        { json: { url } },
      ));
      fireEvent.click(await screen.findByRole("button", { name: "Confirm Import" }));
      await waitFor(() => expect(mockPost).toHaveBeenNthCalledWith(
        2,
        "/api/github/import",
        { json: { url } },
      ));
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/projects/project_imported"));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    },
  );

  it.each(["", "not-a-url"])(
    "rejects an invalid or empty repository URL: %s",
    async (url) => {
      render(<ImportGithubDialog open onOpenChange={vi.fn()} />);
      const input = screen.getByLabelText("Repository URL");
      fireEvent.change(input, { target: { value: url } });
      fireEvent.submit(input.closest("form")!);
      await waitFor(() => expect(screen.getByText("Please enter a valid URL")).toBeInTheDocument());
      expect(mockPost).not.toHaveBeenCalled();
    },
  );

  it("shows pending state and does not submit twice after preview", async () => {
    const preview = {
      success: true,
      owner: "owner",
      repo: "repo",
      defaultBranch: "main",
      fileCount: 1,
      sampleFiles: ["README.md"],
    };
    mockPost
      .mockReturnValueOnce(settleKy(preview))
      .mockReturnValueOnce({ json: () => new Promise(() => {}) });

    render(<ImportGithubDialog open onOpenChange={vi.fn()} />);
    const input = screen.getByLabelText("Repository URL");
    fireEvent.change(input, { target: { value: "https://github.com/owner/repo" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    fireEvent.click(await screen.findByRole("button", { name: "Confirm Import" }));
    const importingButton = await screen.findByRole("button", { name: "Importing..." });
    expect(importingButton).toBeDisabled();
    fireEvent.click(importingButton);
    expect(mockPost).toHaveBeenCalledTimes(2);
  });

  it("cancels without triggering the mutation", () => {
    const onOpenChange = vi.fn();
    render(<ImportGithubDialog open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockPost).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps the dialog open, shows an accessible error, and preserves the URL after failure", async () => {
    const onOpenChange = vi.fn();
    mockPost.mockReturnValueOnce({
      json: vi.fn().mockRejectedValue(new Error("import failed")),
    });
    render(<ImportGithubDialog open onOpenChange={onOpenChange} />);

    const input = screen.getByLabelText("Repository URL");
    const url = "https://github.com/owner/repo";
    fireEvent.change(input, { target: { value: url } });
    fireEvent.submit(input.closest("form")!);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unable to import repository");
    expect(alert).toHaveAttribute("id", "github-import-request-error");
    expect(input).toHaveAttribute("aria-describedby", "github-import-request-error");
    expect(input).toHaveValue(url);
    await waitFor(() => expect(input).toBeEnabled());
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("clears the preview error on retry and confirms the successful import", async () => {
    const onOpenChange = vi.fn();
    let resolveImport: ((value: unknown) => void) | undefined;
    const preview = {
      success: true,
      owner: "owner",
      repo: "repo",
      defaultBranch: "main",
      fileCount: 1,
      sampleFiles: ["README.md"],
    };
    mockPost
      .mockReturnValueOnce({
        json: vi.fn().mockRejectedValue(new Error("first preview failed")),
      })
      .mockReturnValueOnce(settleKy(preview))
      .mockReturnValueOnce({
        json: () => new Promise((resolve) => {
          resolveImport = resolve;
        }),
      });

    render(<ImportGithubDialog open onOpenChange={onOpenChange} />);
    const input = screen.getByLabelText("Repository URL");
    const url = "https://github.com/owner/repo";
    fireEvent.change(input, { target: { value: url } });
    fireEvent.submit(input.closest("form")!);

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to import repository");
    expect(input).toHaveValue(url);
    await waitFor(() => expect(input).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm Import" }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    resolveImport?.({
      success: true,
      projectId: "project_imported",
      eventId: "event_1",
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/projects/project_imported"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps GitHub connection failures inside the dialog with a connect action", async () => {
    const onOpenChange = vi.fn();
    const response = {
      json: vi.fn().mockResolvedValue({ error: "GitHub not connected" }),
    } as unknown as Response;
    mockPost.mockReturnValueOnce({
      json: vi.fn().mockRejectedValue(new HTTPError(response)),
    });

    render(<ImportGithubDialog open onOpenChange={onOpenChange} />);
    const input = screen.getByLabelText("Repository URL");
    fireEvent.change(input, { target: { value: "https://github.com/owner/repo" } });
    fireEvent.submit(input.closest("form")!);

    expect(await screen.findByRole("alert")).toHaveTextContent("Your GitHub account is not connected");
    const connectButton = screen.getByRole("button", { name: "Connect GitHub" });
    expect(connectButton).toBeInTheDocument();
    fireEvent.click(connectButton);
    expect(mockOpenUserProfile).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(input).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("allows cancellation after a failed import", async () => {
    const onOpenChange = vi.fn();
    mockPost.mockReturnValueOnce({
      json: vi.fn().mockRejectedValue(new Error("import failed")),
    });
    render(<ImportGithubDialog open onOpenChange={onOpenChange} />);

    const input = screen.getByLabelText("Repository URL");
    fireEvent.change(input, { target: { value: "https://github.com/owner/repo" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("project rename", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentProject = { _id: "project_1", name: "Current project", updatedAt: 1 };
    mockRenameProject.mockResolvedValue(undefined);
  });

  const startRename = () => {
    render(
      <TooltipProvider>
        <Navbar projectId={"project_1" as never} />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByText("Current project"));
    return screen.getByDisplayValue("Current project");
  };

  it("renames an existing project with the trimmed name", async () => {
    const input = startRename();
    fireEvent.change(input, { target: { value: "  Renamed project " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mockRenameProject).toHaveBeenCalledWith({ id: "project_1", name: "Renamed project" }));
  });

  it("does not submit an empty or unchanged name", () => {
    const input = startRename();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockRenameProject).not.toHaveBeenCalled();
  });

  it("preserves the current name and reports a failed rename", async () => {
    mockRenameProject.mockRejectedValueOnce(new Error("rename failed"));
    const input = startRename();
    fireEvent.change(input, { target: { value: "Failed rename" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith("rename failed"));
    expect(screen.getByDisplayValue("Current project")).toBeInTheDocument();
  });

  it("prevents duplicate submissions while rename is pending", () => {
    mockRenameProject.mockReturnValue(new Promise(() => {}));
    const input = startRename();
    fireEvent.change(input, { target: { value: "Renamed project" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockRenameProject).toHaveBeenCalledTimes(1);
    expect(input).toBeDisabled();
  });
});

describe("project dialog initial focus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentProject = { _id: "project_1", name: "Current project", updatedAt: 1 };
    currentProjects = [];
  });

  it("focuses the project command search input", async () => {
    render(<ProjectsCommandDialog open onOpenChange={vi.fn()} />);
    const search = await screen.findByRole("combobox");
    expect(search).toHaveAttribute("placeholder", "Search projects...");
    expect(search).toHaveFocus();
  });

  it("focuses the project settings heading", async () => {
    render(
      <ProjectSettingsDialog
        projectId={"project_1" as never}
        open
        onOpenChange={vi.fn()}
      />
    );
    const heading = await screen.findByRole("heading", {
      name: "Project Settings",
    });
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(heading).toHaveFocus();
  });
});
