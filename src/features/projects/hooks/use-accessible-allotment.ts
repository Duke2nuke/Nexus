"use client";

import { useCallback, useEffect, useRef } from "react";
import type { AllotmentHandle } from "allotment";

interface UseAccessibleAllotmentOptions {
  label: string;
  minSizes: [number, number];
  defaultSizes: [number, number];
  stepSize?: number;
}

export const useAccessibleAllotment = ({
  label,
  minSizes,
  defaultSizes,
  stepSize = 24,
}: UseAccessibleAllotmentOptions) => {
  const minimumFirstPaneSize = minSizes[0];
  const minimumSecondPaneSize = minSizes[1];
  const defaultFirstPaneSize = defaultSizes[0];
  const defaultSecondPaneSize = defaultSizes[1];
  const allotmentRef = useRef<AllotmentHandle>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sizesRef = useRef<number[]>(defaultSizes);
  const hasMeasuredLayoutRef = useRef(false);

  const getSizing = useCallback(() => {
    const container = containerRef.current;
    const fallbackTotal = sizesRef.current.reduce((total, size) => total + size, 0);
    const measuredTotal = container?.clientWidth ?? 0;
    const sash = container?.querySelector<HTMLElement>(".sash");
    const sashSize = sash
      ? sash.offsetWidth || sash.getBoundingClientRect().width || 8
      : 8;
    // The container can change size without an Allotment onChange event.
    // Always prefer its current measurement so keyboard resizing and ARIA
    // bounds do not keep using the width from before a viewport resize.
    const total = measuredTotal
      ? Math.max(0, measuredTotal - sashSize)
      : fallbackTotal;
    const currentFirstSize = hasMeasuredLayoutRef.current
      ? sizesRef.current[0]
      : total * (defaultFirstPaneSize / (defaultFirstPaneSize + defaultSecondPaneSize));
    const minimumFirstSize = Math.min(minimumFirstPaneSize, Math.max(0, total - minimumSecondPaneSize));
    const maximumFirstSize = Math.max(minimumFirstSize, total - minimumSecondPaneSize);

    return {
      total,
      currentFirstSize: Math.min(maximumFirstSize, Math.max(minimumFirstSize, currentFirstSize)),
      minimumFirstSize,
      maximumFirstSize,
    };
  }, [defaultFirstPaneSize, defaultSecondPaneSize, minimumFirstPaneSize, minimumSecondPaneSize]);

  const updateSeparatorAttributes = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    const { currentFirstSize, maximumFirstSize } = getSizing();
    container.querySelectorAll<HTMLElement>(".sash").forEach((separator) => {
      separator.setAttribute("role", "separator");
      separator.setAttribute("tabindex", "0");
      separator.setAttribute("aria-label", label);
      separator.setAttribute("aria-orientation", "vertical");
      // The sidebar panes intentionally support Allotment's snap-to-collapse behavior.
      separator.setAttribute("aria-valuemin", "0");
      separator.setAttribute("aria-valuemax", String(Math.round(maximumFirstSize)));
      separator.setAttribute("aria-valuenow", String(Math.round(currentFirstSize)));
      separator.setAttribute(
        "aria-valuetext",
        currentFirstSize < 1 ? "Collapsed" : `${Math.round(currentFirstSize)} pixels`,
      );
    });
  }, [getSizing, label]);

  const handleChange = useCallback((sizes: number[]) => {
    sizesRef.current = sizes;
    hasMeasuredLayoutRef.current = true;
    updateSeparatorAttributes();
  }, [updateSeparatorAttributes]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const isDecrease = event.key === "ArrowLeft";
      const isIncrease = event.key === "ArrowRight";
      const isHome = event.key === "Home";
      const isEnd = event.key === "End";

      if (!isDecrease && !isIncrease && !isHome && !isEnd) return;

      event.preventDefault();

      const { total, currentFirstSize, minimumFirstSize, maximumFirstSize } = getSizing();
      if (!total) return;

      const step = event.shiftKey ? stepSize * 4 : stepSize;
      const requestedSize = isHome
        ? minimumFirstSize
        : isEnd
          ? maximumFirstSize
          : currentFirstSize + (isIncrease ? step : -step);
      const nextFirstSize = Math.min(
        maximumFirstSize,
        Math.max(minimumFirstSize, requestedSize),
      );
      const nextSizes = [nextFirstSize, total - nextFirstSize];

      sizesRef.current = nextSizes;
      hasMeasuredLayoutRef.current = true;
      allotmentRef.current?.resize(nextSizes);
      updateSeparatorAttributes();
    };

    const decorateSeparators = () => {
      container.querySelectorAll<HTMLElement>(".sash").forEach((separator) => {
        separator.addEventListener("keydown", handleKeyDown);
      });
      updateSeparatorAttributes();
    };

    const mutationObserver = new MutationObserver(decorateSeparators);
    mutationObserver.observe(container, { childList: true, subtree: true });

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(decorateSeparators);
    resizeObserver?.observe(container);

    // ResizeObserver tracks element-level changes. Keep a window fallback too
    // so viewport changes refresh the separator bounds in environments that
    // do not provide ResizeObserver (including the DOM test environment).
    const handleWindowResize = () => updateSeparatorAttributes();
    window.addEventListener("resize", handleWindowResize);

    decorateSeparators();

    return () => {
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", handleWindowResize);
      container.querySelectorAll<HTMLElement>(".sash").forEach((separator) => {
        separator.removeEventListener("keydown", handleKeyDown);
      });
    };
  }, [getSizing, stepSize, updateSeparatorAttributes]);

  return { allotmentRef, containerRef, onChange: handleChange };
};
