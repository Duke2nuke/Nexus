"use client";

import { Component, type ReactNode } from "react";
import { AlertTriangleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

interface ProjectsListErrorBoundaryProps {
  children: ReactNode;
}

interface ProjectsListErrorBoundaryState {
  hasError: boolean;
  retryKey: number;
}

/**
 * Catches failures from the projects query (Convex `useQuery` throws the
 * query error during render, so a class boundary is the only mechanism that
 * can catch it — React offers no hook equivalent) so a failed load degrades
 * to a retryable inline state instead of the app-wide error page. Retry
 * remounts the list, which re-subscribes to the query — no full page reload.
 *
 * Scoped to the project list only: it must not catch errors from anywhere
 * else on the page.
 */
export class ProjectsListErrorBoundary extends Component<
  ProjectsListErrorBoundaryProps,
  ProjectsListErrorBoundaryState
> {
  state: ProjectsListErrorBoundaryState = { hasError: false, retryKey: 0 };

  static getDerivedStateFromError(): Partial<ProjectsListErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    // Error boundaries keep errors away from the global handler, so log
    // here instead of failing silently.
    console.error("Failed to load projects", error);
  }

  private handleRetry = (): void => {
    this.setState((state) => ({
      hasError: false,
      retryKey: state.retryKey + 1,
    }));
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <Empty className="border-destructive/50 bg-destructive/10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <AlertTriangleIcon />
            </EmptyMedia>
            <EmptyTitle>Couldn&apos;t load your projects</EmptyTitle>
            <EmptyDescription>
              Something went wrong while loading your projects. Your projects
              are still there — try loading them again.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={this.handleRetry}>Try again</Button>
          </EmptyContent>
        </Empty>
      );
    }

    return <div key={this.state.retryKey}>{this.props.children}</div>;
  }
}
