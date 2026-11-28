"use client";

import { Allotment } from "allotment";
import { cloneElement, isValidElement, useCallback, useState } from "react";

import { useAccessibleAllotment } from "@/features/projects/hooks/use-accessible-allotment";

import { ConversationSidebar } from "@/features/conversations/components/conversation-sidebar";

import { Navbar } from "./navbar";
import { Id } from "../../../../convex/_generated/dataModel";
import type { SelectedCodeContext } from "@/features/editor/extensions/selection-tooltip";

const MIN_SIDEBAR_WIDTH = 112;
const MIN_MAIN_CONTENT_WIDTH = 240;
const MAX_SIDEBAR_WIDTH = 800;
const DEFAULT_CONVERSATION_SIDEBAR_WIDTH = 400;
const DEFAULT_MAIN_SIZE = 1000;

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
  }>(children)
    ? cloneElement(children, {
        projectId,
        conversationId: activeConversationId ?? undefined,
        onSelectedCode: handleSelectedCode,
        onResetWorkbenchLayout: handleResetWorkbenchLayout,
      })
    : children;

  return (
    <div className="w-full h-screen flex flex-col">
      <Navbar projectId={projectId} />
      <div ref={workbenchLayout.containerRef} className="flex-1 flex overflow-hidden min-w-0">
        <Allotment
          ref={workbenchLayout.allotmentRef}
          onChange={workbenchLayout.onChange}
          className="flex-1 min-w-0"
          defaultSizes={[
            DEFAULT_CONVERSATION_SIDEBAR_WIDTH,
            DEFAULT_MAIN_SIZE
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
    </div>
  );
};