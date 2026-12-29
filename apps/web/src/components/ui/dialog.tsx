"use client"

import * as React from "react"
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { useBackToClose } from "@/hooks/use-back-to-close"
import { findDialogOpener, restoreDialogFocus, type DialogOpener } from "@/lib/dialog-focus"
import { useRoomForToasts } from "@/hooks/use-room-for-toasts"
import { backSteps } from "@/lib/back-step"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

/**
 * On top of Radix: the phone's Back closes the topmost open dialog or sheet and stays on the page, as
 * Escape does (#1042, `lib/back-step.ts`). `onBack` is for one that may have to stay open, e.g. while it
 * saves: return false then.
 */
function Dialog({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  onBack,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & {
  onBack?: () => boolean
}) {
  const [ownOpen, setOwnOpen] = React.useState(defaultOpen)
  const open = openProp ?? ownOpen
  function change(next: boolean) {
    if (openProp === undefined) setOwnOpen(next)
    onOpenChange?.(next)
  }
  useBackToClose(open, () => {
    if (onBack) return onBack()
    change(false)
    return true
  })
  return <DialogPrimitive.Root data-slot="dialog" {...props} open={open} onOpenChange={change} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  )
}

/** True when the click leads this tab to another page of ours, by a link in the dialog. */
function followsLink(event: React.MouseEvent): boolean {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null
  if (!link || link.target || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  return link.origin === window.location.origin && link.href !== window.location.href
}

/** Looks for the opener while it renders: a field with `autoFocus` has the focus before any effect runs. */
function RememberOpener({ openerRef }: { openerRef: React.RefObject<DialogOpener | null> }) {
  const [found] = React.useState(findDialogOpener)
  React.useLayoutEffect(() => {
    openerRef.current = found
  }, [found, openerRef])
  return null
}

/** Inside the content, which is on the page only while the dialog is open. */
function KeepClearOfToasts({ contentRef }: { contentRef: React.RefObject<HTMLElement | null> }) {
  useRoomForToasts(contentRef)
  return null
}

/**
 * On top of Radix: focus goes back to whatever opened the dialog, also without a `DialogTrigger`
 * (`lib/dialog-focus.ts`), a toast can be used while the dialog is open without closing it, with the keyboard too, and the dialog
 * makes room for one that would lie over it (`lib/toast-room.ts`).
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  onCloseAutoFocus,
  onInteractOutside,
  onBlur,
  onClickCapture,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  const openerRef = React.useRef<DialogOpener | null>(null)
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const setContent = React.useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node
      if (typeof ref === "function") return ref(node)
      if (ref) ref.current = node
    },
    [ref]
  )
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={setContent}
        data-slot="dialog-content"
        className={cn(
          "bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[calc(50%+(var(--toasts-above,0px)-var(--toasts-below,0px))/2)] left-[50%] z-50 grid grid-cols-1 max-h-[calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom)-var(--toasts-above,0px)-var(--toasts-below,0px))] w-full max-w-[calc(100%-2rem)] overflow-y-auto translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-float duration-200 outline-none sm:max-w-lg",
          className
        )}
        onClickCapture={(event) => {
          if (followsLink(event)) backSteps.linkFollowed()
          onClickCapture?.(event)
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (event.defaultPrevented) return
          event.preventDefault()
          restoreDialogFocus(openerRef.current)
        }}
        onInteractOutside={(event) => {
          if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault()
          onInteractOutside?.(event)
        }}
        onBlur={(event) => {
          onBlur?.(event)
          // The focus trap would take it back before it arrives (`components/ui/sonner.tsx`).
          if (event.relatedTarget?.closest("[data-sonner-toaster]")) event.nativeEvent.stopImmediatePropagation()
        }}
        {...props}
      >
        <RememberOpener openerRef={openerRef} />
        <KeepClearOfToasts contentRef={contentRef} />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-2 right-2 rounded-md p-2 pointer-coarse:p-3.5 pointer-coarse:top-0 pointer-coarse:right-0 opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("heading-card", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
