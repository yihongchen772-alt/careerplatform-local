"use client"

import { useSyncExternalStore } from "react"
import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"
import { cn } from "@/lib/utils"

// A page can move every toast out of a region it can't draw over — the
// 网申浏览器's web page is a native layer above the App, so while it's on
// screen toasts go where the page can't cover them (see pickBrowserToastSlot).
export type ToasterPlacement = {
  position: NonNullable<ToasterProps["position"]>
  offset?: ToasterProps["offset"]
  /** Toast width in px, to fit a narrow free column. */
  width?: number
  /** Over the browser's own controls: one at a time, slim, clicks pass through to what's under it. */
  compact?: boolean
}
let placementOverride: ToasterPlacement | null = null
const positionListeners = new Set<() => void>()
function setToasterPosition(next: ToasterPlacement | ToasterProps["position"] | null) {
  placementOverride = next == null ? null : typeof next === "string" ? { position: next } : next
  positionListeners.forEach((listener) => listener())
}
function subscribePosition(listener: () => void) {
  positionListeners.add(listener)
  return () => { positionListeners.delete(listener) }
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()
  const override = useSyncExternalStore(subscribePosition, () => placementOverride, () => null)

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
      className={cn("toaster group", override?.compact && "cp-toaster-compact", props.className)}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          ...(override?.width ? { "--width": `${override.width}px` } : {}),
          ...props.style,
        } as React.CSSProperties
      }
      position={override?.position ?? props.position}
      offset={override?.offset ?? props.offset}
      mobileOffset={override?.offset ?? props.mobileOffset}
      visibleToasts={override?.compact ? 1 : props.visibleToasts}
    />
  )
}

export { Toaster, setToasterPosition }
