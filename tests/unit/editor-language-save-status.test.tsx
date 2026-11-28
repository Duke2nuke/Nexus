// @vitest-environment jsdom
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { files, mockUpdateFile } = vi.hoisted(() => ({
  files: {
    file_typescript: {
      _id: "file_typescript",
      name: "index.tsx",
      content: "const value = 1;",
      updatedAt: 100,
    },
    file_markdown: {
      _id: "file_markdown",
      name: "README.md",
      content: "# Notes",
      updatedAt: 100,
    },
    file_unknown: {
      _id: "file_unknown",
      name: "notes.unknown",
      content: "plain content",
      updatedAt: 100,
    },
  } as Record<
    string,
    {
      _id: string;
      name: string;
      content: string;
      updatedAt: number;
      storageId?: string;
    }
  >,
  mockUpdateFile: vi.fn(),
}));

vi.mock("@/features/editor/components/top-navigation", () => ({
  TopNavigation: () => <div data-testid="top-navigation" />,
}));

vi.mock("@/features/editor/components/file-breadcrumbs", () => ({
  FileBreadcrumbs: () => <div data-testid="file-breadcrumbs" />,
}));

vi.mock("@/features/editor/components/code-editor", () => ({
  CodeEditor: ({
    fileName,
    onChange,
    onSave,
  }: {
    fileName: string;
    onChange: (value: string) => void;
    onSave?: () => void;
  }) => (
    <div data-testid="mock-code-editor" data-filename={fileName}>
      <input
        aria-label="Editor content"
        onChange={(event) => onChange(event.target.value)}
      />
      <button type="button" onClick={() => onSave?.()}>
        Save from editor
      </button>
    </div>
  ),
}));

vi.mock("@/features/projects/hooks/use-files", () => ({
  useFile: (fileId: string | null) => (fileId ? files[fileId] : undefined),
  useUpdateFile: () => mockUpdateFile,
}));

import { EditorView } from "@/features/editor/components/editor-view";
import { useEditorStore } from "@/features/editor/store/use-editor-store";
import type { Id } from "@/../convex/_generated/dataModel";

describe("EditorView language and save status (issue #163)", () => {
  const projectId = "project_163" as Id<"projects">;
  const typescriptFile = "file_typescript" as Id<"files">;
  const markdownFile = "file_markdown" as Id<"files">;
  const unknownFile = "file_unknown" as Id<"files">;

  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateFile.mockResolvedValue({});
    useEditorStore.setState({ tabs: new Map() });

    const store = useEditorStore.getState();
    store.openFile(projectId, typescriptFile, {
      pinned: true,
      initialContent: files.file_typescript.content,
      updatedAt: 100,
    });
    store.openFile(projectId, markdownFile, {
      pinned: true,
      initialContent: files.file_markdown.content,
      updatedAt: 100,
    });
    store.openFile(projectId, unknownFile, {
      pinned: true,
      initialContent: files.file_unknown.content,
      updatedAt: 100,
    });
    store.setActiveTab(projectId, typescriptFile);
  });

  it("shows the resolved language and Saved state for the active file", () => {
    render(<EditorView projectId={projectId} />);

    expect(screen.getByRole("status").textContent).toContain("TypeScript");
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });

  it("uses Plain Text for an unknown extension", () => {
    act(() => {
      useEditorStore.getState().setActiveTab(projectId, unknownFile);
    });

    render(<EditorView projectId={projectId} />);

    expect(screen.getByRole("status").textContent).toContain("Plain Text");
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });

  it("updates the language and status when switching tabs", () => {
    const { rerender } = render(<EditorView projectId={projectId} />);

    expect(screen.getByRole("status").textContent).toContain("TypeScript");

    act(() => {
      useEditorStore.getState().setActiveTab(projectId, markdownFile);
    });
    rerender(<EditorView projectId={projectId} />);

    expect(screen.getByRole("status").textContent).toContain("Markdown");
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });

  it("transitions from Unsaved to Saved after a successful save", async () => {
    render(<EditorView projectId={projectId} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Editor content" }), {
      target: { value: "const value = 2;" },
    });

    expect(screen.getByRole("status").textContent).toContain("Unsaved");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save from editor" }));
    });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Saved");
    });
  });

  it("shows Conflict as text when a remote update conflicts with local edits", () => {
    render(<EditorView projectId={projectId} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Editor content" }), {
      target: { value: "const value = 2;" },
    });

    act(() => {
      useEditorStore.getState().handleRemoteUpdate(
        projectId,
        typescriptFile,
        "const value = 3;",
        200,
      );
    });

    expect(screen.getByRole("status").textContent).toContain("Conflict");
  });
});
