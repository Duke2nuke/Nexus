"use client";

import { Allotment } from "allotment";
import {
  Code2Icon,
  EyeIcon,
  FolderIcon,
  MessageSquareIcon,
  TerminalSquareIcon,
} from "lucide-react";
import { cloneElement, isValidElement, useCallback, useEffect, useState } from "react";

import { useAccessibleAllotment } from "@/features/projects/hooks/use-accessible-allotment";

import { ConversationSidebar } from "@/features/conversations/components/conversation-sidebar";

import { Navbar } from "./navbar";
import { Id } from "../../../../convex/_generated/dataModel";
import type { SelectedCodeContext } from "@/features/editor/extensions/selection-tooltip";

const MIN_SIDEBAR_WIDTH = 112;
const MIN_MAIN_CONTENT_WIDTH = 360;
const MAX_SIDEBAR_WIDTH = 800;
const DEFAULT_CONVERSATION_SIDEBAR_WIDTH = 400;
const DEFAULT_MAIN_SIZE = 1000;

type MobileWorkbenchSurface =
  | "explorer"
  | "editor"
  | "preview"
  | "terminal"
  | "chat";

const MOBILE_SURFACES = [
  { id: "explorer", label: "Explorer", Icon: FolderIcon },
  { id: "editor", label: "Editor", Icon: Code2Icon },
  { id: "preview", label: "Preview", Icon: EyeIcon },
  { id: "terminal", label: "Terminal", Icon: TerminalSquareIcon },
  { id: "chat", label: "Chat", Icon: MessageSquareIcon },
] as const;

export const ProjectIdLayout = ({
  children,
  projectId,
}: {
  children: React.ReactNode;
  projectId: Id<"projects">;
}) => {
  const [activeConversationId, setActiveConversationId] =
    useState<Id<"conversations"> | null>(null);
  const [selectedCodeContext, setSelectedCodeContext] =
    useState<SelectedCodeContext | null>(null);

  const workbenchLayout = useAccessibleAllotment({
    label: "Resize conversation sidebar",
    minSizes: [MIN_SIDEBAR_WIDTH, MIN_MAIN_CONTENT_WIDTH],
    defaultSizes: [DEFAULT_CONVERSATION_SIDEBAR_WIDTH, DEFAULT_MAIN_SIZE],
  });

  const handleResetWorkbenchLayout = useCallback(() => {
    workbenchLayout.allotmentRef.current?.reset();
  }, [workbenchLayout.allotmentRef]);

  const handleSelectedCode = useCallback((context: SelectedCodeContext) => {
    if (context.projectId !== projectId) return;
    setSelectedCodeContext({
      ...context,
      conversationId:
        context.conversationId ?? activeConversationId ?? undefined,
    });
  }, [projectId, activeConversationId]);

  const childWithChatBridge = isValidElement<{
    projectId: Id<"projects">;
    conversationId?: Id<"conversations">;
    onSelectedCode?: (context: SelectedCodeContext) => void;
    onResetWorkbenchLayout?: () => void;
    mobileSurface?: MobileWorkbenchSurface;
  }>(children)
    ? cloneElement(children, {
        projectId,
        conversationId: activeConversationId ?? undefined,
        onSelectedCode: handleSelectedCode,
        onResetWorkbenchLayout: handleResetWorkbenchLayout,
        mobileSurface: isMobileLayout ? activeMobileSurface : undefined,
      })
    : children;
  const [activeMobileSurface, setActiveMobileSurface] =
    useState<MobileWorkbenchSurface>("editor");
  const [isMobileLayout, setIsMobileLayout] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 1023px)");
    const syncLayout = () => setIsMobileLayout(mediaQuery.matches);

    syncLayout();
    mediaQuery.addEventListener("change", syncLayout);
    return () => mediaQuery.removeEventListener("change", syncLayout);
  }, []);

  return (
    <div className="w-full h-screen min-w-0 flex flex-col overflow-hidden">
      <Navbar projectId={projectId} />
      {isMobileLayout && (
        <nav
          aria-label="Mobile workbench navigation"
          className="grid grid-cols-5 gap-1 border-b bg-sidebar px-1 py-1.5 sm:px-2 shrink-0"
        >
          {MOBILE_SURFACES.map(({ id, label, Icon }) => {
            const isActive = activeMobileSurface === id;
            return (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-pressed={isActive}
                onClick={() => setActiveMobileSurface(id)}
                className={`flex min-w-0 min-h-11 flex-col items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[10px] leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
                  isActive
                    ? "bg-accent text-accent-foreground font-semibold"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                }`}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                <span className="max-w-full truncate">{label}</span>
              </button>
            );
          })}
        </nav>
      )}
      <div ref={workbenchLayout.containerRef} className="flex-1 min-h-0 min-w-0 overflow-hidden">
        {isMobileLayout ? (
          <div className="relative h-full min-h-0 min-w-0 overflow-hidden">
            <div
              hidden={activeMobileSurface === "chat"}
              className="h-full min-w-0 overflow-hidden"
            >
              {childWithChatBridge}
            </div>
            <div
              hidden={activeMobileSurface !== "chat"}
              className="h-full min-w-0 overflow-hidden"
            >
              <ConversationSidebar
                projectId={projectId}
                selectedCodeContext={selectedCodeContext}
                onSelectedCodeConsumed={() => setSelectedCodeContext(null)}
                onActiveConversationChange={setActiveConversationId}
              />
            </div>
          </div>
        ) : (
          <div className="h-full min-h-0 min-w-0 flex overflow-hidden">
            <Allotment
              ref={workbenchLayout.allotmentRef}
              onChange={workbenchLayout.onChange}
              className="flex-1 min-w-0"
              defaultSizes={[
                DEFAULT_CONVERSATION_SIDEBAR_WIDTH,
                DEFAULT_MAIN_SIZE,
              ]}
            >
              <Allotment.Pane
                snap
                minSize={MIN_SIDEBAR_WIDTH}
                maxSize={MAX_SIDEBAR_WIDTH}
                preferredSize={DEFAULT_CONVERSATION_SIDEBAR_WIDTH}
              >
                <ConversationSidebar
                  projectId={projectId}
                  selectedCodeContext={selectedCodeContext}
                  onSelectedCodeConsumed={() => setSelectedCodeContext(null)}
                  onActiveConversationChange={setActiveConversationId}
                />
              </Allotment.Pane>
              <Allotment.Pane minSize={MIN_MAIN_CONTENT_WIDTH}>
                {childWithChatBridge}
              </Allotment.Pane>
            </Allotment>
          </div>
        )}
      </div>
    </div>
  );
};