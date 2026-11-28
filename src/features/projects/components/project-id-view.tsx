"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Allotment } from "allotment";
import { FileIcon } from "@react-symbols/icons/utils";
import { FileTextIcon, SearchIcon } from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { EditorView } from "@/features/editor/components/editor-view";
import { useEditor } from "@/features/editor/hooks/use-editor";
import { useFiles } from "@/features/projects/hooks/use-files";
import { useProject } from "@/features/projects/hooks/use-projects";
import { useSelectedProjectStore } from "../store/use-selected-project-store";
import { getFilePath } from "@/features/preview/utils/file-tree";
import { usePreviewRestartStore } from "@/features/preview/store/use-preview-restart-store";

import {
  searchFilesByContent,
} from "../utils/content-search";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";

import { FileExplorer } from "./file-explorer";
import { PreviewView } from "./preview-view";
import { Doc, Id } from "../../../../convex/_generated/dataModel";
import { ExportPopover } from "./export-popover";
import type { SelectedCodeContext } from "@/features/editor/extensions/selection-tooltip";
import { useAccessibleAllotment } from "@/features/projects/hooks/use-accessible-allotment";

const MIN_SIDEBAR_WIDTH = 112;
const MIN_EDITOR_WIDTH = 240;
const MAX_SIDEBAR_WIDTH = 800;
const DEFAULT_SIDEBAR_WIDTH = 350;
const DEFAULT_MAIN_SIZE = 1000;

const Tab = ({
  label,
  isActive,
  onClick,
  onKeyDown,
  tabRef,
}: {
  label: string;
  isActive: boolean;
  onClick: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  tabRef?: (el: HTMLDivElement | null) => void;
}) => {
  return (
    <div
      ref={tabRef}
      role="tab"
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={cn(
        "flex items-center gap-2 h-full px-3 cursor-pointer text-muted-foreground border-r hover:bg-accent/30 outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
        isActive && "bg-background text-foreground",
      )}
    >
      <span className="text-sm">{label}</span>
    </div>
  );
};

export const ProjectIdView = ({
  projectId,
  conversationId,
  onSelectedCode,
  onResetWorkbenchLayout,
  mobileSurface,
}: {
  projectId: Id<"projects">;
  conversationId?: Id<"conversations">;
  onSelectedCode?: (context: SelectedCodeContext) => void;
  onResetWorkbenchLayout?: () => void;
  mobileSurface?: "explorer" | "editor" | "preview" | "terminal" | "chat";
}) => {
  const [activeView, setActiveView] = useState<"editor" | "preview">("editor");
  const [quickOpen, setQuickOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMode, setSearchMode] = useState<"path" | "content">("path");
  const [prevProjectId, setPrevProjectId] = useState(projectId);
  const [isPending, startTransition] = useTransition();

  const editorLayout = useAccessibleAllotment({
    label: "Resize file explorer",
    minSizes: [MIN_SIDEBAR_WIDTH, MIN_EDITOR_WIDTH],
    defaultSizes: [DEFAULT_SIDEBAR_WIDTH, DEFAULT_MAIN_SIZE],
  });
  const previewLayoutResetRef = useRef<(() => void) | null>(null);
  const handlePreviewLayoutResetRegistration = useCallback((reset: (() => void) | null) => {
    previewLayoutResetRef.current = reset;
  }, []);
  const handleResetWorkbenchLayout = useCallback(() => {
    onResetWorkbenchLayout?.();
    editorLayout.allotmentRef.current?.reset();
    previewLayoutResetRef.current?.();
  }, [editorLayout.allotmentRef, onResetWorkbenchLayout]);

  const editorTabRef = useRef<HTMLDivElement | null>(null);
  const previewTabRef = useRef<HTMLDivElement | null>(null);

  const { openFile } = useEditor(projectId);
  const files = useFiles(projectId);
  const project = useProject(projectId);
  const setSelectedProjectId = useSelectedProjectStore((state) => state.setSelectedProjectId);
  const clearSelectedProjectId = useSelectedProjectStore((state) => state.clearSelectedProjectId);

  useEffect(() => {
    if (project === undefined) return;

    if (project === null) {
      clearSelectedProjectId(projectId);
      return;
    }

    setSelectedProjectId(projectId);
  }, [project, projectId, setSelectedProjectId, clearSelectedProjectId]);

  // Close and reset quick open when projectId changes during render (recommended by React docs over useEffect)
  if (projectId !== prevProjectId) {
    setPrevProjectId(projectId);
    setQuickOpen(false);
    setSearchQuery("");
    setSearchMode("path");
  }

  // Keyboard shortcut: Ctrl+P / Cmd+P to toggle quick open
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        // Do not open quick search behind an already active modal dialog.
        if (
          document.querySelector(
            '[data-slot="dialog-content"][data-state="open"], [data-slot="alert-dialog-content"][data-state="open"]'
          )
        ) {
          return;
        }

        // Protect input fields, textareas, contenteditable elements, and CodeMirror editors
        const target = e.target;
        if (target && target instanceof Element) {
          const tagName = target.tagName;
          if (
            tagName === "INPUT" ||
            tagName === "TEXTAREA" ||
            tagName === "SELECT" ||
            (target as HTMLElement).isContentEditable ||
            target.closest(".cm-editor") !== null ||
            target.closest(".cm-content") !== null ||
            target.closest("[contenteditable='true']") !== null
          ) {
            return;
          }
        }

        // Prevent browser print dialog
        e.preventDefault();
        setQuickOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // Compute file paths for search and display
  const fileItems = useMemo(() => {
    if (!files) return null;

    const filesMap = new Map<Id<"files">, Doc<"files">>(
      files.map((f) => [f._id, f])
    );

    return files
      .filter((item) => item.type === "file")
      .map((item) => {
        const path = getFilePath(item, filesMap);
        return {
          id: item._id,
          name: item.name,
          path,
          searchValue: `${path} ${item.name}`,
        };
      })
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [files]);

  // Determine active search mode based on explicit toggle or query prefix (@ or text:)
  const isPrefixContentSearch =
    searchQuery.startsWith("@") ||
    searchQuery.toLowerCase().startsWith("text:") ||
    searchQuery.startsWith("?");
  const activeSearchMode: "path" | "content" =
    searchMode === "content" || isPrefixContentSearch ? "content" : "path";

  // Normalized content query string (strips syntax prefix if present)
  const normalizedContentQuery = useMemo(() => {
    if (searchQuery.startsWith("@") || searchQuery.startsWith("?")) {
      return searchQuery.slice(1);
    }
    if (searchQuery.toLowerCase().startsWith("text:")) {
      return searchQuery.slice(5);
    }
    return searchQuery;
  }, [searchQuery]);

  // Compute content search results when in content mode
  const contentSearchResults = useMemo(() => {
    if (activeSearchMode !== "content") return null;
    return searchFilesByContent(files, normalizedContentQuery);
  }, [activeSearchMode, files, normalizedContentQuery]);

  const handleSelectFile = (fileId: Id<"files">) => {
    openFile(fileId, { pinned: false });
    setQuickOpen(false);
    setSearchQuery("");
  };

  const previewRestartState = usePreviewRestartStore();
  const isCurrentProjectPreview = previewRestartState.projectId === projectId;
  const isPreviewRestarting =
    isCurrentProjectPreview &&
    (previewRestartState.status === "booting" || previewRestartState.status === "installing");
  const isPreviewRestartAvailable =
    isCurrentProjectPreview && typeof previewRestartState.restart === "function";

  const handleRestartPreview = () => {
    if (isPreviewRestarting || !isPreviewRestartAvailable) {
      return;
    }
    setQuickOpen(false);
    setSearchQuery("");
    previewRestartState.restart?.();
    toast.success("Restarting preview...");
  };

  const views: Array<"editor" | "preview"> = ["editor", "preview"];

  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    currentView: "editor" | "preview"
  ) => {
    const currentIndex = views.indexOf(currentView);
    let targetIndex = -1;

    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        e.preventDefault();
        targetIndex = (currentIndex + 1) % views.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        e.preventDefault();
        targetIndex = (currentIndex - 1 + views.length) % views.length;
        break;
      case "Home":
        e.preventDefault();
        targetIndex = 0;
        break;
      case "End":
        e.preventDefault();
        targetIndex = views.length - 1;
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        setActiveView(currentView);
        return;
      default:
        return;
    }

    if (targetIndex >= 0 && targetIndex < views.length) {
      const targetView = views[targetIndex];
      const targetEl = targetView === "editor" ? editorTabRef.current : previewTabRef.current;
      if (targetEl) {
        targetEl.focus();
      }
    }
  };

  return (
    <div ref={editorLayout.containerRef} className="h-full min-w-0 flex flex-col overflow-hidden">
      {mobileSurface !== undefined ? (
        <div
          data-testid="mobile-workbench-surfaces"
          className="relative flex-1 min-h-0 min-w-0 overflow-hidden"
        >
          <section
            aria-label="Explorer"
            hidden={mobileSurface !== "explorer"}
            className="absolute inset-0 min-w-0 overflow-hidden"
          >
            <FileExplorer projectId={projectId} />
          </section>
          <section
            aria-label="Editor"
            hidden={mobileSurface !== "editor"}
            className="absolute inset-0 min-w-0 overflow-hidden"
          >
            <EditorView
              projectId={projectId}
              conversationId={conversationId}
              onSelectedCode={onSelectedCode}
            />
          </section>
          <section
            aria-label="Preview and terminal"
            hidden={mobileSurface !== "preview" && mobileSurface !== "terminal"}
            className="absolute inset-0 min-w-0 overflow-hidden"
          >
            <PreviewView
              projectId={projectId}
              mobileSurface={
                mobileSurface === "preview" || mobileSurface === "terminal"
                  ? mobileSurface
                  : null
              }
            />
          </section>
        </div>
      ) : (
        <>
                <nav role="tablist" aria-label="Project views" className="h-8.75 flex items-center bg-sidebar border-b">
                  <Tab
                    label="Code"
                    isActive={activeView === "editor"}
                    onClick={() => setActiveView("editor")}
                    tabRef={(el) => {
                      editorTabRef.current = el;
                    }}
                    onKeyDown={(e) => handleKeyDown(e, "editor")}
                  />
                  <Tab
                    label="Preview"
                    isActive={activeView === "preview"}
                    onClick={() => setActiveView("preview")}
                    tabRef={(el) => {
                      previewTabRef.current = el;
                    }}
                    onKeyDown={(e) => handleKeyDown(e, "preview")}
                  />
                  <div className="flex-1 flex justify-end h-full">
                    <ExportPopover projectId={projectId} />
                  </div>
                </nav>
                <div className="flex-1 relative">
                  <div
                    className={cn(
                      "absolute inset-0 min-w-0",
                      activeView === "editor" ? "visible" : "invisible",
                    )}
                  >
                    <Allotment
                      ref={editorLayout.allotmentRef}
                      onChange={editorLayout.onChange}
                      className="h-full w-full min-w-0"
                      defaultSizes={[DEFAULT_SIDEBAR_WIDTH, DEFAULT_MAIN_SIZE]}
                    >
                      <Allotment.Pane
                        snap
                        minSize={MIN_SIDEBAR_WIDTH}
                        maxSize={MAX_SIDEBAR_WIDTH}
                        preferredSize={DEFAULT_SIDEBAR_WIDTH}
                      >
                        <FileExplorer projectId={projectId} />
                      </Allotment.Pane>
                      <Allotment.Pane minSize={MIN_EDITOR_WIDTH}>
                        <EditorView
                          projectId={projectId}
                          conversationId={conversationId}
                          onSelectedCode={onSelectedCode}
                        />
                      </Allotment.Pane>
                    </Allotment>
                  </div>
                  <div
                    className={cn(
                      "absolute inset-0",
                      activeView === "preview" ? "visible" : "invisible",
                    )}
                  >
                    <PreviewView
                      projectId={projectId}
                      onRegisterReset={handlePreviewLayoutResetRegistration}
                      onResetLayout={handleResetWorkbenchLayout}
                    />
                  </div>
                </div>
        </>
      )}

      <CommandDialog
        open={quickOpen}
        onOpenChange={(open) => {
          setQuickOpen(open);
          if (!open) {
            setSearchQuery("");
            setSearchMode("path");
          }
        }}
        title="Quick Open"
        description={
          activeSearchMode === "content"
            ? "Search file contents across the project"
            : "Search files by name or path"
        }
        commandProps={{
          filter: activeSearchMode === "content" ? () => 1 : undefined,
        }}
      >
        <div className="flex items-center justify-between px-3 pt-2 pb-1 border-b border-muted/40 bg-muted/20 text-xs">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                startTransition(() => {
                  setSearchMode("path");
                  if (searchQuery.startsWith("@") || searchQuery.startsWith("?")) {
                    setSearchQuery(searchQuery.slice(1));
                  } else if (searchQuery.toLowerCase().startsWith("text:")) {
                    setSearchQuery(searchQuery.slice(5));
                  }
                });
              }}
              className={cn(
                "px-2 py-0.5 rounded font-medium transition-colors flex items-center gap-1",
                activeSearchMode === "path"
                  ? "bg-accent text-accent-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <FileTextIcon className="size-3" />
              <span>Files</span>
            </button>
            <button
              type="button"
              onClick={() => {
                startTransition(() => {
                  setSearchMode("content");
                });
              }}
              className={cn(
                "px-2 py-0.5 rounded font-medium transition-colors flex items-center gap-1",
                activeSearchMode === "content"
                  ? "bg-accent text-accent-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <SearchIcon className="size-3" />
              <span>Content</span>
            </button>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {activeSearchMode === "content" ? "Searching file content" : "Tip: prefix with @ or text: to search content"}
          </span>
        </div>

        <CommandInput
          placeholder={
            activeSearchMode === "content"
              ? "Search file contents..."
              : "Search files by name or path..."
          }
          value={searchQuery}
          onValueChange={(val) => {
            startTransition(() => {
              setSearchQuery(val);
            });
          }}
        />
        <CommandList>
          <CommandGroup heading="Actions">
            <CommandItem
              value="restart preview reload webcontainer"
              disabled={isPreviewRestarting || !isPreviewRestartAvailable}
              onSelect={handleRestartPreview}
            >
              {isPreviewRestarting
                ? "Restarting Preview..."
                : isPreviewRestartAvailable
                  ? "Restart Preview"
                  : "Restart Preview (Unavailable)"}
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          {isPending ? (
            <div className="p-4 text-center text-sm text-muted-foreground">
              Searching...
            </div>
          ) : fileItems === null ? (
            <div className="p-4 text-center text-sm text-muted-foreground">
              Loading files...
            </div>
          ) : fileItems.length === 0 ? (
            <div role="status" className="p-4 text-center text-sm text-muted-foreground">No files in project.</div>
          ) : activeSearchMode === "content" ? (
            !normalizedContentQuery.trim() ? (
              <div className="p-4 text-center text-sm text-muted-foreground">
                Type text or symbols to search file contents...
              </div>
            ) : contentSearchResults && contentSearchResults.length === 0 ? (
              <div role="status" className="p-4 text-center text-sm text-muted-foreground">No matching content found.</div>
            ) : (
              <>
                <CommandEmpty>No matching content found.</CommandEmpty>
                <CommandGroup heading={`Matching Content (${contentSearchResults?.length || 0})`}>
                  {contentSearchResults?.map((res) => (
                    <CommandItem
                      key={`${res.id}-${res.lineNumber}-${res.lineContent}`}
                      value={res.searchValue}
                      onSelect={() => handleSelectFile(res.id)}
                      className="flex flex-col items-start gap-1 py-2"
                    >
                      <div className="flex items-center gap-2 w-full overflow-hidden">
                        <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="font-medium text-sm truncate">{res.name}</span>
                        <span className="text-xs text-muted-foreground truncate">
                          {res.path}:{res.lineNumber}
                        </span>
                      </div>
                      <div className="pl-6 w-full text-xs font-mono text-muted-foreground truncate">
                        <span className="text-foreground/80">{res.preview}</span>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )
          ) : (
            <>
              <CommandEmpty>No matching files found.</CommandEmpty>
              <CommandGroup heading="Files">
                {fileItems.map((file) => (
                  <CommandItem
                    key={file.id}
                    value={file.searchValue}
                    onSelect={() => handleSelectFile(file.id)}
                    className="flex items-center gap-2"
                  >
                    <FileIcon fileName={file.name} autoAssign className="size-4 shrink-0" />
                    <div className="flex items-baseline gap-2 overflow-hidden truncate">
                      <span className="font-medium text-sm truncate">{file.name}</span>
                      <span className="text-xs text-muted-foreground truncate">{file.path}</span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
        </CommandList>
      </CommandDialog>
    </div>
  );
};
